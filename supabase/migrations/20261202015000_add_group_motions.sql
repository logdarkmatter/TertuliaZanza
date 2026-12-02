begin;

create table tz_private.group_motions (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  kind text not null check (kind in ('confidence', 'censure')),
  office_id uuid not null,
  office_kind text not null check (office_kind in ('president', 'minister')),
  office_title text not null,
  subject_id uuid not null,
  subject_name text not null,
  proposer_id uuid not null,
  mandate_started_at timestamptz not null,
  reason text not null default '',
  support_ids uuid[] not null default '{}',
  status text not null default 'pending'
    check (status in ('pending', 'open', 'approved', 'rejected', 'inconclusive', 'cancelled')),
  present_count integer,
  required_presence integer,
  yes_count integer not null default 0,
  no_count integer not null default 0,
  closes_at timestamptz,
  closed_at timestamptz,
  effect text check (effect in ('renewed', 'dismissed-president', 'dismissed-council')),
  next_election_year integer,
  created_at timestamptz not null default clock_timestamp()
);
create unique index group_motions_one_active_office on tz_private.group_motions(group_id, office_id)
  where status in ('pending', 'open');
create index group_motions_history_idx on tz_private.group_motions(group_id, created_at desc);
create index group_motions_deadline_idx on tz_private.group_motions(closes_at) where status = 'open';

create table tz_private.group_motion_voters (
  motion_id uuid not null references tz_private.group_motions(id) on delete cascade,
  user_id uuid not null,
  present boolean not null,
  has_voted boolean not null default false,
  primary key (motion_id, user_id)
);

alter table tz_private.group_motions enable row level security;
alter table tz_private.group_motion_voters enable row level security;
revoke all on tz_private.group_motions, tz_private.group_motion_voters from public, anon, authenticated, service_role;

alter table tz_private.group_elections add column origin_motion_id uuid references tz_private.group_motions(id) on delete set null;

create function tz_private.motion_support_count(p_group_id uuid, p_support_ids uuid[])
returns integer language sql stable set search_path = ''
as $$
  select count(*)::integer from public.group_members m
  where m.group_id = p_group_id and m.user_id = any(p_support_ids);
$$;

create function tz_private.motion_office_is_current(p_group public.groups, p_motion tz_private.group_motions)
returns boolean language sql stable set search_path = ''
as $$
  select p_group.model = 'presidential' and exists (
    select 1 from jsonb_array_elements(p_group.roles) as role
    where role ->> 'id' = p_motion.office_id::text and role ->> 'personId' = p_motion.subject_id::text
      and role ->> 'kind' = p_motion.office_kind
  ) and (p_motion.office_kind <> 'president' or p_motion.mandate_started_at = coalesce(p_group.leadership_started_at, p_group.created_at));
$$;

create function tz_private.start_motion_succession(p_group_id uuid, p_motion tz_private.group_motions)
returns void language plpgsql set search_path = ''
as $$
declare next_election uuid;
begin
  -- An election already in progress can fill the vacancy without replacing its ballots.
  if exists (select 1 from tz_private.group_elections e where e.group_id = p_group_id
    and (e.status in ('pending', 'open') or e.origin_motion_id = p_motion.id))
    or not exists (select 1 from public.group_members m where m.group_id = p_group_id and m.user_id <> p_motion.subject_id) then return; end if;

  insert into tz_private.group_elections (group_id, creator_id, purpose, from_model, duration_minutes, origin_motion_id)
  values (p_group_id, p_motion.proposer_id, 'leadership', 'presidential', 1440, p_motion.id)
  returning id into next_election;
  insert into tz_private.election_options (election_id, id, label, candidate_id, position)
  select next_election, gen_random_uuid()::text, p.display_name, p.id, row_number() over (order by p.display_name, p.id)
  from public.group_members m join public.profiles p on p.id = m.user_id
  where m.group_id = p_group_id and p.id <> p_motion.subject_id;
  insert into tz_private.election_options (election_id, id, label, position)
  values (next_election, 'none', 'Nenhum dos candidatos', 2147483647);
end;
$$;

create function tz_private.resume_motion_succession(p_group public.groups)
returns void language plpgsql set search_path = ''
as $$
declare dismissal tz_private.group_motions;
begin
  if p_group.model <> 'presidential' or tz_private.group_leader_id(p_group.model, p_group.roles) is not null then return; end if;
  select * into dismissal from tz_private.group_motions m where m.group_id = p_group.id
    and m.effect = 'dismissed-president' and m.closed_at = p_group.leadership_started_at;
  if found then perform tz_private.start_motion_succession(p_group.id, dismissal); end if;
end;
$$;

-- Call while holding the group lock also used by elections, role changes and membership writes.
create function tz_private.advance_group_motions(p_group_id uuid)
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

    decision := case when motion.yes_count > motion.no_count then 'approved'
      when motion.no_count > motion.yes_count then 'rejected' else 'inconclusive' end;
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

create function public.tz_propose_group_motion(p_group_id uuid, p_kind text, p_office_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  target public.groups;
  office jsonb;
  subject_id uuid;
  subject_name text;
  rationale text := coalesce(btrim(p_reason), '');
begin
  target := tz_private.lock_election_group(p_group_id, actor_id);
  if target.model <> 'presidential' or p_kind is null or p_kind not in ('confidence', 'censure') then
    raise exception 'As moções do artigo 8.º estão disponíveis nos grupos presidenciais.' using errcode = '22023';
  end if;
  perform tz_private.advance_group_motions(p_group_id);
  select * into target from public.groups g where g.id = p_group_id;
  select role into office from jsonb_array_elements(target.roles) role
  where role ->> 'id' = p_office_id::text and role ->> 'kind' in ('president', 'minister');
  subject_id := (office ->> 'personId')::uuid;
  if subject_id is null or not tz_private.is_group_member(p_group_id, subject_id) then
    raise exception 'Escolhe um cargo ocupado do executivo.' using errcode = '22023';
  end if;
  if p_kind = 'confidence' and (office ->> 'kind' <> 'president' or subject_id <> actor_id) then
    raise exception 'Só o presidente titular pode propor uma moção de confiança.' using errcode = '42501';
  end if;
  if p_kind = 'censure' and (rationale !~ '[^[:space:]]' or length(rationale) > 3000) then
    raise exception 'Fundamenta a moção em até 3 000 caracteres.' using errcode = '22023';
  end if;
  select p.display_name into subject_name from public.profiles p where p.id = subject_id;
  insert into tz_private.group_motions (group_id, kind, office_id, office_kind, office_title, subject_id,
    subject_name, proposer_id, mandate_started_at, reason)
  values (p_group_id, p_kind, p_office_id, office ->> 'kind', office ->> 'title', subject_id, subject_name, actor_id,
    coalesce(target.leadership_started_at, target.created_at), case when p_kind = 'censure' then rationale else '' end);
exception when unique_violation then
  raise exception 'Já há uma moção em curso para esse cargo.' using errcode = '22023';
end;
$$;

create function public.tz_support_group_motion(p_group_id uuid, p_motion_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare actor_id uuid := tz_private.require_actor();
begin
  perform tz_private.lock_election_group(p_group_id, actor_id);
  update tz_private.group_motions m
  set support_ids = case when actor_id = any(m.support_ids) then m.support_ids else array_append(m.support_ids, actor_id) end
  where m.id = p_motion_id and m.group_id = p_group_id and m.kind = 'censure' and m.status = 'pending' and m.proposer_id <> actor_id;
  if not found then raise exception 'Esta moção já não aceita apoios deste perfil.' using errcode = '22023'; end if;
end;
$$;

create function public.tz_cancel_group_motion(p_group_id uuid, p_motion_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare actor_id uuid := tz_private.require_actor();
begin
  perform tz_private.lock_election_group(p_group_id, actor_id);
  update tz_private.group_motions set status = 'cancelled', closed_at = clock_timestamp()
  where id = p_motion_id and group_id = p_group_id and status = 'pending' and proposer_id = actor_id;
  if not found then raise exception 'Só podes retirar uma moção tua antes da votação.' using errcode = '42501'; end if;
end;
$$;

create function public.tz_open_group_motion(p_group_id uuid, p_motion_id uuid, p_present_ids uuid[], p_duration_minutes integer)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  target public.groups;
  motion tz_private.group_motions;
  participants uuid[];
  quorum integer;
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
  select count(*)::integer / 2 + 1 into quorum from public.group_members m where m.group_id = p_group_id;
  if cardinality(participants) < quorum or exists (
    select 1 from unnest(participants) as presence(id) where not tz_private.is_group_member(p_group_id, presence.id)
  ) then
    raise exception 'Confirma a presença de mais de metade dos membros no plenário.' using errcode = '22023';
  end if;
  if p_duration_minutes is null or p_duration_minutes <= 0 then
    raise exception 'Escolhe uma duração válida para a votação.' using errcode = '22023';
  end if;
  -- Physical attendance establishes quorum. Article 8 also permits remote voting on motions.
  insert into tz_private.group_motion_voters (motion_id, user_id, present)
  select motion.id, m.user_id, m.user_id = any(participants) from public.group_members m where m.group_id = p_group_id;
  update tz_private.group_motions set status = 'open', present_count = cardinality(participants), required_presence = quorum,
    closes_at = clock_timestamp() + make_interval(mins => p_duration_minutes) where id = motion.id;
end;
$$;

create function public.tz_vote_group_motion(p_group_id uuid, p_motion_id uuid, p_approved boolean)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  target public.groups;
  motion tz_private.group_motions;
begin
  target := tz_private.lock_election_group(p_group_id, actor_id);
  select * into motion from tz_private.group_motions m where m.id = p_motion_id and m.group_id = p_group_id and m.status = 'open';
  if not found or motion.closes_at <= clock_timestamp() or p_approved is null or not tz_private.motion_office_is_current(target, motion) then
    raise exception 'A votação terminou ou a opção é inválida.' using errcode = '22023';
  end if;
  update tz_private.group_motion_voters v set has_voted = true
  where v.motion_id = p_motion_id and v.user_id = actor_id and not v.has_voted;
  if not found then
    if exists (select 1 from tz_private.group_motion_voters v where v.motion_id = p_motion_id and v.user_id = actor_id) then
      raise exception 'O teu voto já foi registado.' using errcode = '22023';
    end if;
    raise exception 'O teu perfil não pertence ao eleitorado desta votação.' using errcode = '42501';
  end if;
  update tz_private.group_motions m set yes_count = m.yes_count + p_approved::integer,
    no_count = m.no_count + (not p_approved)::integer where m.id = p_motion_id;
end;
$$;

create function tz_private.current_presidential_election_year(p_group public.groups)
returns integer language sql stable set search_path = ''
as $$
  select m.next_election_year from tz_private.group_motions m
  where m.group_id = p_group.id and m.effect = 'renewed' and tz_private.motion_office_is_current(p_group, m)
  order by m.closed_at desc, m.id desc limit 1;
$$;

create function public.tz_group_motions(p_group_id uuid)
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
    'requiredPresence', (select count(*)::integer / 2 + 1 from public.group_members m where m.group_id = g.id),
    'motions', coalesce((
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'id', m.id, 'kind', m.kind, 'officeId', m.office_id, 'officeTitle', m.office_title, 'subjectName', m.subject_name,
        'reason', m.reason, 'status', m.status, 'closesAt', m.closes_at, 'closedAt', m.closed_at, 'effect', m.effect,
        'nextElectionYear', m.next_election_year, 'presentCount', m.present_count, 'requiredPresence', m.required_presence,
        'supportCount', case when m.status = 'pending' and m.kind = 'censure' then tz_private.motion_support_count(g.id, m.support_ids) end,
        'isProposer', m.proposer_id = actor_id, 'hasSupported', actor_id = any(m.support_ids),
        'canVote', m.status = 'open' and v.user_id is not null, 'hasVoted', v.has_voted,
        'yes', case when m.status in ('approved','rejected','inconclusive') then m.yes_count end,
        'no', case when m.status in ('approved','rejected','inconclusive') then m.no_count end
      )) order by m.created_at desc, m.id desc)
      from tz_private.group_motions m
      left join tz_private.group_motion_voters v on v.motion_id = m.id and v.user_id = actor_id
      where m.group_id = g.id), '[]'::jsonb)
  )) into result from public.groups g where g.id = p_group_id and not g.archived and tz_private.is_group_member(g.id, actor_id);
  if result is null then raise exception 'As moções estão reservadas aos membros do grupo.' using errcode = '42501'; end if;
  return result;
end;
$$;

create function tz_private.advance_due_group_motions()
returns void language plpgsql set search_path = ''
as $$
declare target_id uuid;
begin
  for target_id in select g.id from public.groups g where not g.archived and exists (
    select 1 from tz_private.group_motions m where m.group_id = g.id and m.status = 'open' and m.closes_at <= clock_timestamp()
  ) order by g.id limit 100 for update of g skip locked loop
    perform tz_private.advance_group_motions(target_id);
  end loop;
end;
$$;

revoke all on function tz_private.motion_support_count(uuid, uuid[]), tz_private.motion_office_is_current(public.groups, tz_private.group_motions),
  tz_private.start_motion_succession(uuid, tz_private.group_motions), tz_private.resume_motion_succession(public.groups),
  tz_private.advance_group_motions(uuid),
  tz_private.current_presidential_election_year(public.groups), tz_private.advance_due_group_motions()
from public, anon, authenticated, service_role;

revoke all on function public.tz_propose_group_motion(uuid, text, uuid, text), public.tz_support_group_motion(uuid, uuid),
  public.tz_cancel_group_motion(uuid, uuid), public.tz_open_group_motion(uuid, uuid, uuid[], integer),
  public.tz_vote_group_motion(uuid, uuid, boolean), public.tz_group_motions(uuid)
from public, anon, authenticated, service_role;
grant execute on function public.tz_propose_group_motion(uuid, text, uuid, text), public.tz_support_group_motion(uuid, uuid),
  public.tz_cancel_group_motion(uuid, uuid), public.tz_open_group_motion(uuid, uuid, uuid[], integer),
  public.tz_vote_group_motion(uuid, uuid, boolean), public.tz_group_motions(uuid)
to authenticated;

do $$
begin
  if to_regprocedure('cron.schedule(text,text,text)') is not null then
    perform cron.schedule('tz-close-group-motions', '* * * * *', 'select tz_private.advance_due_group_motions()');
  end if;
end;
$$;

create or replace function tz_private.advance_group_election(p_group public.groups)
returns void language plpgsql set search_path = ''
as $$
declare
  election tz_private.group_elections;
  winner tz_private.election_options;
  members integer;
  support integer;
  opened timestamptz;
  settled_at timestamptz;
  total bigint;
  approved boolean;
  next_model text;
  next_leader uuid;
  next_roles jsonb := '[]'::jsonb;
begin
  select * into election from tz_private.group_elections e
  where e.group_id = p_group.id and e.status in ('pending', 'open');
  if not found or p_group.archived then return; end if;

  if election.status = 'pending' then
    if (election.origin_motion_id is null and not tz_private.is_group_member(p_group.id, election.creator_id))
      or (election.proposed_leader_id is not null
        and not tz_private.is_group_member(p_group.id, election.proposed_leader_id)) then
      delete from tz_private.group_elections where id = election.id;
      perform tz_private.resume_motion_succession(p_group);
      return;
    end if;
    if election.purpose = 'leadership' then
      if election.origin_motion_id is null and p_group.model = 'presidential' and
        tz_private.current_presidential_election_year(p_group) > extract(year from clock_timestamp() at time zone 'Europe/Lisbon') then
        return;
      end if;
      delete from tz_private.election_options o where o.election_id = election.id and o.candidate_id is not null
        and not tz_private.is_group_member(p_group.id, o.candidate_id);
      if not exists (select 1 from tz_private.election_options o where o.election_id = election.id and o.candidate_id is not null) then
        delete from tz_private.group_elections where id = election.id;
        if election.origin_motion_id is null then perform tz_private.resume_motion_succession(p_group); end if;
        return;
      end if;
    end if;

    select counts.member_count, counts.support_count into members, support
    from tz_private.election_support(p_group.id, election.id) counts;
    if members = 0 or support::bigint * 4 < members::bigint * 3 then return; end if;

    opened := clock_timestamp();
    insert into tz_private.election_voters (election_id, user_id)
    select election.id, m.user_id from public.group_members m where m.group_id = p_group.id;
    update tz_private.group_elections set status = 'open', opened_at = opened,
      closes_at = opened + make_interval(mins => election.duration_minutes), support_count = support
    where id = election.id;
    return;
  end if;

  settled_at := clock_timestamp();
  if election.closes_at > settled_at then return; end if;
  select coalesce(sum(o.vote_count), 0) into total from tz_private.election_options o where o.election_id = election.id;
  select * into winner from tz_private.election_options o
  where o.election_id = election.id and o.vote_count::bigint * 2 > total;

  next_model := coalesce(election.proposed_model, p_group.model);
  next_leader := case when election.purpose = 'model' then election.proposed_leader_id else winner.candidate_id end;
  approved := coalesce(p_group.model = election.from_model and
    (case when election.purpose = 'model' then winner.id = 'approve' else next_leader is not null end) and
    (next_model = 'assembly' or tz_private.is_group_member(p_group.id, next_leader)), false);

  update tz_private.group_elections set status = case when approved then 'applied' else 'rejected' end,
    closed_at = settled_at, winner_id = winner.id where id = election.id;
  if not approved then
    perform tz_private.resume_motion_succession(p_group);
    return;
  end if;

  insert into tz_private.group_handovers (group_id, snapshot, ended_at)
  values (p_group.id, jsonb_build_object(
    'model', p_group.model, 'roles', p_group.roles, 'delegateId', p_group.delegate_id,
    'startedAt', coalesce(p_group.leadership_started_at, p_group.created_at), 'endedAt', settled_at,
    'change', case when election.purpose = 'leadership' then 'leadership-election' else 'model-election' end,
    'memberNames', (select jsonb_object_agg(p.id::text, p.display_name)
      from public.group_members m join public.profiles p on p.id = m.user_id where m.group_id = p_group.id)
  ), settled_at);

  if next_model <> 'assembly' then
    next_roles := jsonb_build_array(jsonb_build_object(
      'id', gen_random_uuid(), 'personId', next_leader,
      'kind', case when next_model = 'presidential' then 'president' else 'king' end,
      'title', case when next_model = 'presidential' then 'Presidente' else 'Rei' end
    ));
  end if;
  if election.purpose = 'leadership' then
    next_roles := next_roles || coalesce((
      select jsonb_agg(case when role ->> 'personId' = next_leader::text then role - 'personId' else role end order by position)
      from jsonb_array_elements(p_group.roles) with ordinality as former(role, position)
      where role ->> 'kind' not in ('president', 'king')
    ), '[]'::jsonb);
  end if;

  update public.groups set model = next_model, roles = next_roles, delegate_id = null,
    leadership_started_at = settled_at, executive_revision = executive_revision + 1
  where id = p_group.id;

  -- Existing applicants already presented a valid invitation. Assembly admission is direct.
  if next_model = 'assembly' and p_group.visibility = 'private' then
    with admitted as (
      update public.group_admission_requests
      set status = 'approved', resolved_at = clock_timestamp(), resolved_by_id = null
      where group_id = p_group.id and status = 'pending'
      returning applicant_id
    )
    insert into public.group_members (group_id, user_id)
    select p_group.id, applicant_id from admitted on conflict do nothing;
  end if;
end;
$$;

create or replace function public.tz_propose_election(p_group_id uuid, p_draft jsonb)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  target public.groups;
  election_id uuid;
  purpose text := p_draft ->> 'purpose';
  proposed_model text;
  proposed_leader uuid;
  duration integer;
  candidates uuid[];
begin
  target := tz_private.lock_election_group(p_group_id, actor_id);
  perform tz_private.advance_group_election(target);
  select * into target from public.groups g where g.id = p_group_id;
  if exists (select 1 from tz_private.group_elections e where e.group_id = p_group_id and e.status in ('pending', 'open')) then
    raise exception 'Já existe uma proposta ou votação em curso.' using errcode = '22023';
  end if;
  if jsonb_typeof(p_draft) is distinct from 'object' or purpose is null or purpose not in ('leadership', 'model')
    or coalesce(p_draft ->> 'durationMinutes', '') !~ '^[1-9][0-9]*$' then
    raise exception 'Revê o tipo e a duração da votação.' using errcode = '22023';
  end if;
  duration := (p_draft ->> 'durationMinutes')::integer;

  if purpose = 'leadership' then
    if target.model = 'presidential' and
      tz_private.current_presidential_election_year(target) > extract(year from clock_timestamp() at time zone 'Europe/Lisbon') then
      raise exception 'O mandato foi renovado. A próxima eleição presidencial regular está prevista para o ano seguinte.' using errcode = '22023';
    end if;
    if target.model = 'assembly' or jsonb_typeof(p_draft -> 'candidateIds') is distinct from 'array' then
      raise exception 'Escolhe os candidatos à eleição.' using errcode = '22023';
    end if;
    select array_agg(distinct value::uuid) into candidates from jsonb_array_elements_text(p_draft -> 'candidateIds') as candidate(value);
    if candidates is null or exists (select 1 from unnest(candidates) as candidate(id)
      where not tz_private.is_group_member(p_group_id, candidate.id)) then
      raise exception 'Escolhe pelo menos um candidato entre os membros do grupo.' using errcode = '22023';
    end if;
  else
    proposed_model := p_draft ->> 'model';
    if proposed_model is null or proposed_model not in ('assembly', 'presidential', 'monarchy') or proposed_model = target.model then
      raise exception 'Escolhe um modelo diferente do atual.' using errcode = '22023';
    end if;
    if proposed_model <> 'assembly' then
      proposed_leader := p_draft ->> 'leaderId';
      if not tz_private.is_group_member(p_group_id, proposed_leader) then
        raise exception 'Escolhe um membro para assumir o primeiro cargo.' using errcode = '22023';
      end if;
    end if;
  end if;

  insert into tz_private.group_elections (group_id, creator_id, purpose, from_model, proposed_model, proposed_leader_id, duration_minutes)
  values (p_group_id, actor_id, purpose, target.model, proposed_model, proposed_leader, duration)
  returning id into election_id;
  if purpose = 'leadership' then
    insert into tz_private.election_options (election_id, id, label, candidate_id, position)
    select election_id, gen_random_uuid()::text, p.display_name, p.id, row_number() over (order by p.display_name, p.id)
    from public.profiles p where p.id = any(candidates);
    insert into tz_private.election_options (election_id, id, label, position)
    values (election_id, 'none', 'Nenhum dos candidatos', cardinality(candidates) + 1);
  else
    insert into tz_private.election_options (election_id, id, label, position)
    values (election_id, 'approve', 'A favor', 1), (election_id, 'reject', 'Contra', 2);
  end if;
  insert into tz_private.election_endorsements (election_id, user_id) values (election_id, actor_id);
  perform tz_private.advance_group_election(target);
exception
  when invalid_text_representation or numeric_value_out_of_range then
    raise exception 'Revê os dados da proposta de eleição.' using errcode = '22023';
end;
$$;

create or replace function public.tz_withdraw_election(p_group_id uuid, p_election_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  target public.groups;
begin
  target := tz_private.lock_election_group(p_group_id, actor_id);
  delete from tz_private.group_elections
  where id = p_election_id and group_id = p_group_id and status = 'pending' and creator_id = actor_id and origin_motion_id is null;
  if not found then
    raise exception 'A proposta já não pode ser retirada por este perfil.' using errcode = '42501';
  end if;
  perform tz_private.resume_motion_succession(target);
end;
$$;

create or replace function public.tz_group_elections(p_group_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  target public.groups;
  result jsonb;
begin
  select * into target from public.groups where id = p_group_id and not archived;
  if not found or not tz_private.is_group_member(p_group_id, actor_id) then
    raise exception 'As eleições estão reservadas aos membros do grupo.' using errcode = '42501';
  end if;
  if exists (select 1 from tz_private.group_elections
    where group_id = p_group_id and (status = 'pending' or (status = 'open' and closes_at <= clock_timestamp()))) then
    target := tz_private.lock_election_group(p_group_id, actor_id);
    perform tz_private.advance_group_election(target);
  end if;

  with details as (
    select e.*, jsonb_strip_nulls(jsonb_build_object(
      'id', e.id, 'purpose', e.purpose, 'fromModel', e.from_model, 'proposedModel', e.proposed_model,
      'proposedLeaderId', e.proposed_leader_id,
      'options', (select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', o.id, 'label', o.label, 'personId', o.candidate_id)) order by o.position)
        from tz_private.election_options o where o.election_id = e.id)
    )) as question
    from tz_private.group_elections e where e.group_id = p_group_id
  )
  select jsonb_strip_nulls(jsonb_build_object(
    'executiveRevision', g.executive_revision,
    'nextPresidentialElectionYear', tz_private.current_presidential_election_year(g),
    'electionProposal', (select e.question || jsonb_build_object(
      'creatorId', e.creator_id, 'automatic', e.origin_motion_id is not null,
      'durationMinutes', e.duration_minutes, 'supportCount', counts.support_count, 'memberCount', counts.member_count,
      'supporterIds', case when exists (
        select 1 from tz_private.election_endorsements s join public.group_members m
          on m.group_id = p_group_id and m.user_id = actor_id and s.supported_at >= m.joined_at
        where s.election_id = e.id and s.user_id = actor_id
      ) then jsonb_build_array(actor_id) else '[]'::jsonb end
    ) from details e cross join lateral tz_private.election_support(p_group_id, e.id) counts where e.status = 'pending'),
    'elections', coalesce((select jsonb_agg(e.question || jsonb_strip_nulls(jsonb_build_object(
      'status', e.status, 'openedAt', e.opened_at, 'closesAt', e.closes_at, 'closedAt', e.closed_at,
      'supportCount', e.support_count, 'eligibleCount', (select count(*) from tz_private.election_voters v where v.election_id = e.id),
      'eligibleVoterIds', case when v.user_id is not null then jsonb_build_array(actor_id) else '[]'::jsonb end,
      'participantIds', case when v.has_voted then jsonb_build_array(actor_id) else '[]'::jsonb end,
      'winnerId', case when e.status <> 'open' then e.winner_id end,
      'tally', case when e.status = 'open' then '{}'::jsonb else (
        select jsonb_object_agg(o.id, o.vote_count) from tz_private.election_options o where o.election_id = e.id
      ) end
    )) order by e.opened_at desc, e.id)
    from details e left join tz_private.election_voters v on v.election_id = e.id and v.user_id = actor_id
    where e.status <> 'pending'), '[]'::jsonb)
  )) into result
  from public.groups g where g.id = p_group_id and not g.archived and tz_private.is_group_member(p_group_id, actor_id);
  if result is null then raise exception 'As eleições estão reservadas aos membros do grupo.' using errcode = '42501'; end if;
  return result;
end;
$$;

notify pgrst, 'reload schema';
commit;
