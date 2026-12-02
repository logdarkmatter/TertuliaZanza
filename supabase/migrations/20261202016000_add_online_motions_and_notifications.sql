begin;

alter table tz_private.group_motions
  add column opened_at timestamptz,
  add column required_votes integer check (required_votes > 0),
  drop constraint group_motions_status_check,
  add constraint group_motions_status_check
    check (status in ('pending', 'open', 'approved', 'rejected', 'inconclusive', 'no-quorum', 'cancelled'));

-- Legacy ballots retain the physical quorum recorded under their original rules.

create or replace function tz_private.advance_group_motions(p_group_id uuid)
returns void language plpgsql set search_path = ''
as $$
declare
  motion tz_private.group_motions;
  target public.groups;
  decided_at timestamptz;
  decision text;
  decision_effect text;
  next_year integer;
  next_roles jsonb;
begin
  for motion in select m.* from tz_private.group_motions m where m.group_id = p_group_id and m.status in ('pending', 'open')
    order by m.closes_at nulls last, m.created_at, m.id
  loop
    select * into target from public.groups g where g.id = p_group_id and not g.archived;
    if not found then return; end if;
    if not tz_private.motion_office_is_current(target, motion) or
      (motion.status = 'pending' and not tz_private.is_group_member(p_group_id, motion.proposer_id)) then
      update tz_private.group_motions set status = 'cancelled', closed_at = clock_timestamp() where id = motion.id;
      continue;
    end if;
    decided_at := clock_timestamp();
    if motion.status <> 'open' or motion.closes_at > decided_at then continue; end if;

    decision := case
      when motion.required_votes is not null and motion.yes_count + motion.no_count < motion.required_votes then 'no-quorum'
      when motion.yes_count > motion.no_count then 'approved'
      when motion.no_count > motion.yes_count then 'rejected'
      else 'inconclusive'
    end;
    decision_effect := null;
    next_year := null;

    if motion.kind = 'confidence' and decision = 'approved' then
      decision_effect := 'renewed';
      next_year := (extract(year from decided_at at time zone 'Europe/Lisbon'))::integer + 1;
    elsif (motion.kind = 'confidence' and decision = 'rejected') or (motion.kind = 'censure' and decision = 'approved') then
      decision_effect := case motion.office_kind when 'president' then 'dismissed-president' else 'dismissed-council' end;
      if motion.office_kind = 'president' then
        insert into tz_private.group_handovers (group_id, snapshot, ended_at)
        values (p_group_id, jsonb_build_object(
          'model', target.model, 'roles', target.roles, 'delegateId', target.delegate_id,
          'startedAt', coalesce(target.leadership_started_at, target.created_at), 'endedAt', decided_at,
          'change', case motion.kind when 'confidence' then 'confidence-removal' else 'censure-removal' end,
          'memberNames', (select jsonb_object_agg(p.id::text, p.display_name)
            from public.group_members m join public.profiles p on p.id = m.user_id where m.group_id = p_group_id)
        ), decided_at);
      else
        delete from tz_private.council_terms t where t.group_id = p_group_id and t.role_id = motion.office_id;
      end if;
      select jsonb_agg(case when role ->> 'id' = motion.office_id::text then role - 'personId' else role end order by position)
      into next_roles from jsonb_array_elements(target.roles) with ordinality as offices(role, position);
      update public.groups g set roles = next_roles,
        delegate_id = case when motion.office_kind = 'president' then null else g.delegate_id end,
        leadership_started_at = case when motion.office_kind = 'president' then decided_at else g.leadership_started_at end,
        executive_revision = g.executive_revision + 1 where g.id = p_group_id;
      if motion.office_kind = 'president' then perform tz_private.start_motion_succession(p_group_id, motion); end if;
    end if;

    update tz_private.group_motions set status = decision, closed_at = decided_at, effect = decision_effect,
      next_election_year = next_year where id = motion.id;
  end loop;
end;
$$;

create or replace function public.tz_open_group_motion(p_group_id uuid, p_motion_id uuid, p_present_ids uuid[], p_duration_minutes integer)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  target public.groups;
  motion tz_private.group_motions;
  participants uuid[];
  eligible_count integer;
  opening_time timestamptz;
begin
  target := tz_private.lock_election_group(p_group_id, actor_id);
  select * into motion from tz_private.group_motions m where m.id = p_motion_id and m.group_id = p_group_id and m.status = 'pending';
  if not found or motion.proposer_id <> actor_id or not tz_private.motion_office_is_current(target, motion) then
    raise exception 'Só o proponente pode abrir uma moção pendente sobre um cargo em funções.' using errcode = '42501';
  end if;
  if motion.kind = 'censure' and tz_private.motion_support_count(p_group_id, motion.support_ids) < 2 then
    raise exception 'A moção de censura precisa do apoio de pelo menos dois outros membros.' using errcode = '22023';
  end if;
  select coalesce(array_agg(distinct id), '{}'::uuid[]) into participants from unnest(p_present_ids) as presence(id);
  if exists (
    select 1 from unnest(participants) as presence(id) where not tz_private.is_group_member(p_group_id, presence.id)
  ) then
    raise exception 'Regista apenas presenças de membros do grupo.' using errcode = '22023';
  end if;
  if p_duration_minutes is null or p_duration_minutes <= 0 then
    raise exception 'Escolhe uma duração válida para a votação.' using errcode = '22023';
  end if;
  -- Attendance is optional. Only ballots from the electorate at opening count towards the online quorum.
  insert into tz_private.group_motion_voters (motion_id, user_id, present)
  select motion.id, m.user_id, m.user_id = any(participants) from public.group_members m where m.group_id = p_group_id;
  get diagnostics eligible_count = row_count;
  opening_time := clock_timestamp();
  update tz_private.group_motions set status = 'open', present_count = nullif(cardinality(participants), 0),
    required_votes = eligible_count / 2 + 1, opened_at = opening_time,
    closes_at = opening_time + make_interval(mins => p_duration_minutes) where id = motion.id;
end;
$$;

create or replace function public.tz_group_motions(p_group_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  target public.groups;
  result jsonb;
begin
  select * into target from public.groups g where g.id = p_group_id and not g.archived;
  if not found or not tz_private.is_group_member(p_group_id, actor_id) then
    raise exception 'As moções estão reservadas aos membros do grupo.' using errcode = '42501';
  end if;
  if exists (select 1 from tz_private.group_motions m where m.group_id = p_group_id and m.status in ('pending', 'open')) then
    perform tz_private.lock_election_group(p_group_id, actor_id);
    perform tz_private.advance_group_motions(p_group_id);
  end if;
  select jsonb_strip_nulls(jsonb_build_object(
    'executiveRevision', g.executive_revision,
    'canProposeConfidence', coalesce(g.model = 'presidential' and tz_private.group_leader_id(g.model, g.roles) = actor_id, false),
    'nextElectionYear', tz_private.current_presidential_election_year(g),
    'requiredPresence', quorum.votes,
    'requiredVotes', quorum.votes,
    'motions', coalesce((
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'id', m.id, 'kind', m.kind, 'officeId', m.office_id, 'officeTitle', m.office_title, 'subjectName', m.subject_name,
        'reason', m.reason, 'status', m.status, 'closesAt', m.closes_at, 'closedAt', m.closed_at, 'effect', m.effect,
        'nextElectionYear', m.next_election_year, 'presentCount', m.present_count, 'requiredPresence', m.required_presence,
        'requiredVotes', m.required_votes,
        'supportCount', case when m.status = 'pending' and m.kind = 'censure' then tz_private.motion_support_count(g.id, m.support_ids) end,
        'isProposer', m.proposer_id = actor_id, 'hasSupported', actor_id = any(m.support_ids),
        'canVote', m.status = 'open' and v.user_id is not null, 'hasVoted', v.has_voted,
        'yes', case when m.status in ('approved','rejected','inconclusive','no-quorum') then m.yes_count end,
        'no', case when m.status in ('approved','rejected','inconclusive','no-quorum') then m.no_count end
      )) order by m.created_at desc, m.id desc)
      from tz_private.group_motions m
      left join tz_private.group_motion_voters v on v.motion_id = m.id and v.user_id = actor_id
      where m.group_id = g.id), '[]'::jsonb)
  )) into result from public.groups g
  cross join lateral (select count(*)::integer / 2 + 1 as votes from public.group_members m where m.group_id = g.id) quorum
  where g.id = p_group_id and not g.archived and tz_private.is_group_member(g.id, actor_id);
  if result is null then raise exception 'As moções estão reservadas aos membros do grupo.' using errcode = '42501'; end if;
  return result;
end;
$$;

create function public.tz_official_notifications_with_motions()
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  due_group_id uuid;
begin
  -- Refresh results on bell reads as well as through the scheduled job.
  for due_group_id in
    select g.id
    from public.group_members member
    join public.groups g on g.id = member.group_id and not g.archived
    where member.user_id = actor_id and exists (
      select 1 from tz_private.group_motions motion
      where motion.group_id = g.id and motion.status = 'open' and motion.closes_at <= statement_timestamp()
    )
    order by g.id limit 100 for update of g skip locked
  loop
    perform tz_private.advance_group_motions(due_group_id);
  end loop;

  return coalesce((
    with members as (
      select g as group_record, g.id, g.name, member.joined_at
      from public.group_members member
      join public.groups g on g.id = member.group_id and not g.archived
      where member.user_id = actor_id
    ), motion_notices as (
      select member.id as group_id, member.name, motion.id as content_id,
        case motion.status
          when 'pending' then 'motion-support'
          when 'open' then motion.kind || '-open'
          else motion.kind || '-result'
        end as kind,
        motion.subject_name || case motion.status
          when 'approved' then ' · Aprovada'
          when 'rejected' then ' · Rejeitada'
          when 'no-quorum' then ' · Sem quórum'
          when 'inconclusive' then ' · Sem decisão'
          when 'cancelled' then ' · Cancelada'
          else ''
        end as title,
        case motion.status
          when 'pending' then greatest(motion.created_at, member.joined_at)
          when 'open' then coalesce(motion.opened_at, greatest(motion.created_at, member.joined_at))
          else motion.closed_at
        end as published_at
      from members member
      join tz_private.group_motions motion on motion.group_id = member.id
      where case motion.status
        when 'pending' then motion.kind = 'censure' and motion.proposer_id <> actor_id
          and not (actor_id = any(motion.support_ids))
          and tz_private.is_group_member(member.id, motion.proposer_id)
          and tz_private.motion_support_count(member.id, motion.support_ids) < 2
          and tz_private.motion_office_is_current(member.group_record, motion)
        when 'open' then motion.closes_at > statement_timestamp()
          and tz_private.motion_office_is_current(member.group_record, motion)
          and exists (select 1 from tz_private.group_motion_voters voter
            where voter.motion_id = motion.id and voter.user_id = actor_id)
        else motion.closes_at is not null and motion.closed_at >= member.joined_at
      end
    ), notices as (
      select old.notice, (old.notice ->> 'publishedAt')::timestamptz as published_at, old.notice ->> 'contentId' as content_id
      from jsonb_array_elements(tz_private.official_notifications(true)) old(notice)
      union all
      select jsonb_build_object('groupId', group_id, 'groupName', name, 'kind', kind, 'contentId', content_id,
        'title', title, 'publishedAt', published_at), published_at, content_id::text
      from motion_notices
    )
    select jsonb_agg(notice order by published_at desc, content_id, notice ->> 'kind')
    from (select * from notices order by published_at desc, content_id, notice ->> 'kind' limit 100) recent
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.tz_official_notifications_with_motions() from public, anon, authenticated, service_role;
grant execute on function public.tz_official_notifications_with_motions() to authenticated;

notify pgrst, 'reload schema';
commit;
