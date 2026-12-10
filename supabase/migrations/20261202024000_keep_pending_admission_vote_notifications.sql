begin;

create or replace function public.tz_official_notifications_with_admissions()
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  target public.groups;
begin
  -- Publish due constitution results even if the group page is closed.
  for target in
    select g.* from public.group_members member
    join public.groups g on g.id = member.group_id and not g.archived
    where member.user_id = actor_id and exists (
      select 1 from tz_private.constitution_ballots ballot
      where ballot.group_id = g.id and ballot.status = 'open' and ballot.closes_at <= statement_timestamp()
    )
    order by g.id limit 100 for update of g skip locked
  loop
    perform tz_private.close_constitution_ballot(target);
  end loop;

  return coalesce((
    with members as (
      select g.id, g.name, g.visibility, g.model, member.joined_at,
        tz_private.group_leader_id(g.model, g.roles) as leader_id
      from public.group_members member
      join public.groups g on g.id = member.group_id and not g.archived
      where member.user_id = actor_id
    ), constitution_notices as (
      select member.id as group_id, member.name as group_name, ballot.id, null::uuid as target_id,
        case when ballot.status = 'open' then 'constitution-open' else 'constitution-result' end as kind,
        'Versão ' || (ballot.base_version + 1) || case ballot.status
          when 'approved' then ' · Aprovada'
          when 'rejected' then ' · Rejeitada'
          when 'superseded' then ' · Versão de base alterada'
          else ''
        end as title,
        coalesce(ballot.closed_at, ballot.opened_at) as published_at
      from members member
      join tz_private.constitution_ballots ballot on ballot.group_id = member.id
      where (ballot.status = 'open' and ballot.closes_at > statement_timestamp() and exists (
        select 1 from tz_private.constitution_voters voter where voter.ballot_id = ballot.id and voter.user_id = actor_id
      )) or ballot.closed_at >= member.joined_at
    ), pending_admissions as (
      select member.id, member.name, request.id, null::uuid,
        case
          when counts.yes_count >= counts.required_count and member.leader_id = actor_id then
            case when member.model = 'monarchy' then 'admission-king' else 'admission-president' end
          else 'admission-vote'
        end,
        applicant.display_name,
        greatest(request.requested_at, member.joined_at)
      from members member
      join public.group_admission_requests request on request.group_id = member.id and request.status = 'pending'
      join public.profiles applicant on applicant.id = request.applicant_id
      cross join lateral tz_private.admission_vote_counts(member.id, request.id) counts
      where member.visibility = 'private' and member.model <> 'assembly' and request.applicant_id <> actor_id
        -- Members can still vote while the request is pending, including after it reaches the threshold.
        and ((counts.yes_count >= counts.required_count and member.leader_id = actor_id)
          or not exists (
            select 1 from public.group_admission_votes voter
            where voter.request_id = request.id and voter.voter_id = actor_id
          ))
    ), admission_results as (
      select g.id, g.name, request.id, null::uuid,
        case when request.status = 'approved' then 'admission-approved' else 'admission-rejected' end,
        applicant.display_name, request.resolved_at
      from public.group_admission_requests request
      join public.groups g on g.id = request.group_id and not g.archived
      join public.profiles applicant on applicant.id = request.applicant_id
      left join members member on member.id = g.id
      where request.status in ('approved', 'rejected') and (
        (member.id is not null and (request.applicant_id = actor_id or request.resolved_at >= member.joined_at))
        or (request.applicant_id = actor_id and request.status = 'rejected' and (
          select latest.status from public.group_admission_requests latest
          where latest.group_id = g.id and latest.applicant_id = actor_id
          order by latest.requested_at desc, latest.id desc limit 1
        ) in ('pending', 'rejected'))
      )
    ), direct_admissions as (
      select member.id, member.name, notice.id, notice.member_id, 'member-joined'::text,
        profile.display_name, notice.joined_at
      from members member
      join tz_private.group_direct_admission_notices notice on notice.group_id = member.id and notice.joined_at >= member.joined_at
      join public.profiles profile on profile.id = notice.member_id
      where notice.member_id <> actor_id
    ), group_notices as (
      select * from constitution_notices
      union all select * from pending_admissions
      union all select * from admission_results
      union all select * from direct_admissions
    ), notices as (
      select existing.notice, (existing.notice ->> 'publishedAt')::timestamptz as published_at,
        existing.notice ->> 'contentId' as content_id
      from jsonb_array_elements(public.tz_official_notifications_with_motions()) existing(notice)
      union all
      select jsonb_strip_nulls(jsonb_build_object(
        'groupId', group_id, 'groupName', group_name, 'kind', kind, 'contentId', id,
        'targetId', target_id, 'title', title, 'publishedAt', published_at
      )), published_at, id::text
      from group_notices
    )
    select jsonb_agg(notice order by published_at desc, content_id, notice ->> 'kind')
    from (select * from notices order by published_at desc, content_id, notice ->> 'kind' limit 100) recent
  ), '[]'::jsonb);
end;
$$;

commit;
