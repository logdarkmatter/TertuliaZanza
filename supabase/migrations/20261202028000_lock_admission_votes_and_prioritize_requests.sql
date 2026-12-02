begin;

create or replace function public.tz_vote_on_admission(p_group_id uuid, p_request_id uuid, p_vote text)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  target public.groups;
  applicant_id uuid;
  recorded_vote text;
  required_count bigint;
  no_count bigint;
begin
  if p_vote is null or p_vote not in ('yes', 'no') then
    raise exception 'Escolhe um voto válido.' using errcode = '22023';
  end if;

  select g.* into target from public.groups g where g.id = p_group_id and not g.archived for update;
  if not found or not tz_private.is_group_member(p_group_id, actor_id) then
    raise exception 'Grupo indisponível.' using errcode = '42501';
  end if;
  if target.visibility <> 'private' or target.model = 'assembly' then
    raise exception 'A entrada neste grupo é direta.' using errcode = '22023';
  end if;

  select request.applicant_id into applicant_id from public.group_admission_requests request
  where request.id = p_request_id and request.group_id = p_group_id and request.status = 'pending';
  if not found then raise exception 'Este pedido já não está pendente.' using errcode = '22023'; end if;
  if applicant_id = actor_id then raise exception 'Não podes votar no teu próprio pedido.' using errcode = '42501'; end if;

  -- The group lock serializes votes with other votes, decisions, and membership changes.
  insert into public.group_admission_votes (request_id, voter_id, response)
  values (p_request_id, actor_id, p_vote) on conflict (request_id, voter_id) do nothing;
  if not found then
    select v.response into recorded_vote from public.group_admission_votes v
    where v.request_id = p_request_id and v.voter_id = actor_id;
    if recorded_vote = p_vote then return; end if;
    raise exception 'Já registaste o teu voto. O voto fica fechado após a confirmação.' using errcode = '22023';
  end if;

  select counts.required_count, counts.no_count into required_count, no_count
  from tz_private.admission_vote_counts(p_group_id, p_request_id) counts;
  if no_count >= required_count then
    update public.group_admission_requests set status = 'rejected', resolved_at = statement_timestamp(), resolved_by_id = null
    where id = p_request_id;
  end if;
end;
$$;

create function public.tz_official_notifications_with_admission_inbox()
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  existing_notices jsonb := public.tz_official_notifications_with_model_changes();
begin
  return coalesce((
    with admission_actions as (
      select g.id as group_id, g.name as group_name, request.id, applicant.display_name,
        greatest(request.requested_at, member.joined_at) as published_at, voter.voter_id is null as needs_vote,
        case when leader.id is not distinct from actor_id and counts.yes_count >= counts.required_count then
          case g.model when 'monarchy' then 'admission-king' else 'admission-president' end
        end as decision_kind
      from public.group_members member
      join public.groups g on g.id = member.group_id and g.visibility = 'private' and g.model <> 'assembly' and not g.archived
      join public.group_admission_requests request on request.group_id = g.id and request.status = 'pending' and request.applicant_id <> actor_id
      join public.profiles applicant on applicant.id = request.applicant_id
      left join public.group_admission_votes voter on voter.request_id = request.id and voter.voter_id = actor_id
      cross join lateral (select tz_private.group_leader_id(g.model, g.roles) as id) leader
      left join lateral tz_private.admission_vote_counts(g.id, request.id) counts on leader.id = actor_id
      where member.user_id = actor_id
    ), admission_results as (
      select g.id as group_id, g.name as group_name, request.id, applicant.display_name,
        request.resolved_at as published_at, request.applicant_id = actor_id as own_result,
        case request.status when 'approved' then 'admission-approved' else 'admission-rejected' end as kind
      from public.group_admission_requests request
      join public.groups g on g.id = request.group_id and not g.archived
      join public.profiles applicant on applicant.id = request.applicant_id
      left join public.group_members member on member.group_id = g.id and member.user_id = actor_id
      where request.status in ('approved', 'rejected') and (
        (member.user_id is not null and (request.applicant_id = actor_id or request.resolved_at >= member.joined_at))
        or (request.applicant_id = actor_id and request.status = 'rejected' and (
          select latest.status from public.group_admission_requests latest
          where latest.group_id = g.id and latest.applicant_id = actor_id
          order by latest.requested_at desc, latest.id desc limit 1
        ) in ('pending', 'rejected'))
      )
    ), notices as (
      select existing.notice, (existing.notice ->> 'publishedAt')::timestamptz as published_at,
        existing.notice ->> 'contentId' as content_id, 0 as priority
      from jsonb_array_elements(existing_notices) existing(notice)
      where existing.notice ->> 'kind' not in ('admission-vote', 'admission-president', 'admission-king',
        'admission-approved', 'admission-rejected')
      union all
      select jsonb_build_object('groupId', group_id, 'groupName', group_name, 'contentId', id,
        'kind', coalesce(decision_kind, 'admission-vote'), 'title', display_name, 'publishedAt', published_at,
        'needsAdmissionVote', needs_vote), published_at, id::text, 2
      from admission_actions where needs_vote or decision_kind is not null
      union all
      select jsonb_build_object('groupId', group_id, 'groupName', group_name, 'contentId', id, 'kind', kind,
        'title', display_name, 'publishedAt', published_at, 'ownAdmissionResult', own_result),
        published_at, id::text, case when own_result then 1 else 0 end
      from admission_results
    )
    select jsonb_agg(notice order by priority desc, published_at desc, content_id, notice ->> 'kind')
    from (select * from notices order by priority desc, published_at desc, content_id, notice ->> 'kind' limit 100) recent
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.tz_official_notifications_with_admission_inbox() from public, anon, authenticated, service_role;
grant execute on function public.tz_official_notifications_with_admission_inbox() to authenticated;

notify pgrst, 'reload schema';

commit;
