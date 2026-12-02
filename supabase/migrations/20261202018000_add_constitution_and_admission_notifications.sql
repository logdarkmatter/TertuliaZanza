begin;

-- Keep direct entries separate from admission decisions and founding memberships.
create table tz_private.group_direct_admission_notices (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  member_id uuid not null references public.profiles(id) on delete cascade,
  joined_at timestamptz not null
);
create index group_direct_admission_notices_recent on tz_private.group_direct_admission_notices(group_id, joined_at desc);
alter table tz_private.group_direct_admission_notices enable row level security;
revoke all on tz_private.group_direct_admission_notices from public, anon, authenticated, service_role;

create or replace function public.tz_join_group(p_group_id uuid default null, p_code text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  target_group public.groups%rowtype;
  new_joined_at timestamptz;
begin
  -- Join, voting and decisions lock the same group row before changing membership.
  if p_code is not null then
    select candidate.* into target_group
    from public.groups as candidate
    where candidate.code = upper(btrim(p_code))
      and (p_group_id is null or candidate.id = p_group_id)
      and not candidate.archived
    for update;

    if not found then
      raise exception 'Código de convite inválido ou grupo indisponível.' using errcode = '22023';
    end if;
  else
    select candidate.* into target_group
    from public.groups as candidate
    where candidate.id = p_group_id
      and candidate.visibility = 'public'
      and not candidate.archived
    for update;

    if not found then
      raise exception 'Grupo indisponível.' using errcode = '22023';
    end if;
  end if;

  if tz_private.is_group_member(target_group.id, actor_id) then
    return jsonb_build_object('groupId', target_group.id, 'status', 'joined');
  end if;

  if target_group.visibility = 'public' or target_group.model = 'assembly' then
    insert into public.group_members (group_id, user_id)
    values (target_group.id, actor_id)
    on conflict (group_id, user_id) do nothing
    returning joined_at into new_joined_at;

    update public.group_admission_requests
    set status = 'approved', resolved_at = statement_timestamp(), resolved_by_id = null
    where group_id = target_group.id and applicant_id = actor_id and status = 'pending';

    if not found and new_joined_at is not null then
      insert into tz_private.group_direct_admission_notices (group_id, member_id, joined_at)
      values (target_group.id, actor_id, new_joined_at);
    end if;

    return jsonb_build_object('groupId', target_group.id, 'status', 'joined');
  end if;

  insert into public.group_admission_requests (group_id, applicant_id, status)
  values (target_group.id, actor_id, 'pending')
  on conflict (group_id, applicant_id) where status = 'pending' do nothing;

  return jsonb_build_object('groupId', target_group.id, 'status', 'requested');
end;
$$;

create or replace function public.tz_group_workspace()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  admin boolean := tz_private.is_platform_admin(actor_id);
  workspace jsonb;
begin
  with visible_groups as (
    select g.*, own.user_id is not null as is_member, application.id as own_request_id
    from public.groups g
    left join public.group_members own on own.group_id = g.id and own.user_id = actor_id
    left join lateral (
      select r.id, r.status
      from public.group_admission_requests r
      where r.group_id = g.id and r.applicant_id = actor_id
      order by r.requested_at desc, r.id desc
      limit 1
    ) application on g.visibility = 'private' and not g.archived and application.status in ('pending', 'rejected')
    where admin or (not g.archived and (own.user_id is not null or g.visibility = 'public' or application.id is not null))
  )
  select jsonb_build_object(
    'isAdmin', admin,
    'people', (
      select jsonb_agg(tz_private.profile_identity(person.user_id) order by person.user_id)
      from (
        select actor_id as user_id
        union
        select m.user_id from visible_groups g
        join public.group_members m on m.group_id = g.id where g.is_member or admin
      ) person
    ),
    'groups', coalesce((
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'id', g.id,
        'name', g.name,
        'description', g.description,
        'visibility', g.visibility,
        'model', g.model,
        'cover', g.cover,
        'location', g.location,
        'createdAt', g.created_at,
        'archived', g.archived,
        'memberCount', (select count(*) from public.group_members m where m.group_id = g.id),
        'members', case when g.is_member or admin then coalesce((
          select jsonb_agg(tz_private.profile_identity(m.user_id) order by m.joined_at, m.user_id)
          from public.group_members m where m.group_id = g.id
        ), '[]'::jsonb) else '[]'::jsonb end,
        'roles', case when g.is_member or admin then g.roles else '[]'::jsonb end,
        'executiveRevision', case when g.is_member or admin then g.executive_revision end,
        'governance', case when g.is_member or admin then jsonb_build_object(
          'mandateId', g.id, 'executiveStartedAt', g.created_at, 'delegateId', g.delegate_id,
          'elections', '[]'::jsonb, 'history', '[]'::jsonb
        ) end,
        'code', case when g.is_member and not g.archived then g.code end,
        'photo', case when g.is_member and not g.archived then g.photo end,
        'flag', case when g.is_member and not g.archived then g.flag end,
        'anthem', case when g.is_member and not g.archived then g.anthem end,
        'rules', case when g.is_member and not g.archived then g.rules end,
        'admissionRequests', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', request.id,
            'applicant', tz_private.profile_identity(request.applicant_id),
            'requestedAt', request.requested_at,
            'status', request.status,
            'resolvedAt', request.resolved_at,
            'resolvedById', case when g.is_member then request.resolved_by_id end,
            'votes', case when g.is_member then coalesce((
              select jsonb_object_agg(vote.voter_id, vote.response)
              from public.group_admission_votes vote
              where vote.request_id = request.id
            ), '{}'::jsonb) else '{}'::jsonb end
          ) order by request.requested_at desc, request.id desc)
          from public.group_admission_requests request
          where request.group_id = g.id and ((g.is_member and not g.archived)
            or (g.own_request_id is not null and request.applicant_id = actor_id))
        ), '[]'::jsonb)
      )) order by g.created_at desc, g.id) from visible_groups g
    ), '[]'::jsonb)
  ) into workspace;
  return workspace;
end;
$$;

create function public.tz_official_notifications_with_admissions()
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
          when counts.yes_count < counts.required_count then 'admission-vote'
          when member.model = 'monarchy' then 'admission-king'
          else 'admission-president'
        end,
        applicant.display_name,
        greatest(request.requested_at, member.joined_at)
      from members member
      join public.group_admission_requests request on request.group_id = member.id and request.status = 'pending'
      join public.profiles applicant on applicant.id = request.applicant_id
      cross join lateral tz_private.admission_vote_counts(member.id, request.id) counts
      where member.visibility = 'private' and member.model <> 'assembly' and request.applicant_id <> actor_id
        and ((counts.yes_count >= counts.required_count and member.leader_id = actor_id)
          or (counts.yes_count < counts.required_count and not exists (
            select 1 from public.group_admission_votes voter
            where voter.request_id = request.id and voter.voter_id = actor_id
          )))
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

revoke all on function public.tz_official_notifications_with_admissions() from public, anon, authenticated, service_role;
grant execute on function public.tz_official_notifications_with_admissions() to authenticated;

notify pgrst, 'reload schema';
commit;
