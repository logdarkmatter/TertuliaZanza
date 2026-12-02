begin;

alter table public.groups
  add column presidential_term_started_at timestamptz,
  add column presidential_term_holder_id uuid;
alter table tz_private.group_elections add column regular_mandate_started_at timestamptz;

-- Apply the schedule to pending proposals without changing votes already open.
update tz_private.group_elections e
set regular_mandate_started_at = coalesce(g.leadership_started_at, g.created_at)
from public.groups g
where g.id = e.group_id and g.model = 'presidential' and e.purpose = 'leadership'
  and e.from_model = 'presidential' and e.status = 'pending' and e.origin_motion_id is null
  and tz_private.group_leader_id(g.model, g.roles) is not null;

create function tz_private.presidential_term_start(p_group public.groups)
returns timestamptz language sql stable set search_path = ''
as $$
  select greatest(coalesce(p_group.presidential_term_started_at, p_group.leadership_started_at, p_group.created_at), max(m.closed_at))
  from tz_private.group_motions m
  where m.group_id = p_group.id and m.effect = 'renewed' and tz_private.motion_office_is_current(p_group, m)
  having p_group.model = 'presidential' and tz_private.group_leader_id(p_group.model, p_group.roles) is not null;
$$;

create function tz_private.presidential_term_end(p_started_at timestamptz)
returns timestamptz language sql immutable strict set search_path = ''
as $$
  select ((p_started_at at time zone 'Europe/Lisbon') + interval '12 months') at time zone 'Europe/Lisbon';
$$;

create function tz_private.last_president_for_election(p_group public.groups)
returns uuid language sql stable set search_path = ''
as $$
  select coalesce(tz_private.group_leader_id(p_group.model, p_group.roles), (
    select tz_private.group_leader_id('presidential', h.snapshot -> 'roles')
    from tz_private.group_handovers h
    where h.group_id = p_group.id and h.snapshot ->> 'model' = 'presidential'
      and tz_private.group_leader_id('presidential', h.snapshot -> 'roles') is not null
    order by h.ended_at desc, h.id desc limit 1
  ));
$$;

-- Rebuild the presidential ballot from current membership before opening it.
create function tz_private.prepare_presidential_options(p_group public.groups, p_election_id uuid)
returns void language plpgsql set search_path = ''
as $$
declare last_president uuid := tz_private.last_president_for_election(p_group);
begin
  delete from tz_private.election_options where election_id = p_election_id;
  insert into tz_private.election_options (election_id, id, label, candidate_id, position)
  select p_election_id, gen_random_uuid()::text, p.display_name, p.id, row_number() over (order by p.display_name, p.id)
  from public.group_members m join public.profiles p on p.id = m.user_id
  where m.group_id = p_group.id and m.user_id is distinct from last_president
    and m.user_id is distinct from p_group.presidential_term_holder_id;

  insert into tz_private.election_options (election_id, id, label, position)
  values (p_election_id, 'none', 'Nenhum dos candidatos', 2147483647);
end;
$$;

create function tz_private.record_presidential_term_renewal()
returns trigger language plpgsql set search_path = ''
as $$
begin
  update public.groups g set presidential_term_started_at = new.closed_at, presidential_term_holder_id = new.subject_id
  where g.id = new.group_id;
  return null;
end;
$$;

create trigger record_presidential_term_renewal after update of effect on tz_private.group_motions
for each row when (new.effect = 'renewed' and old.effect is distinct from new.effect)
execute function tz_private.record_presidential_term_renewal();

create function tz_private.initial_council_nominee_count(p_group public.groups)
returns integer language sql stable set search_path = ''
as $$
  select least(4,
    (select count(*)::integer from jsonb_array_elements(p_group.roles) role
      where role ->> 'kind' = 'minister' and not tz_private.council_term_is_current(p_group, role)),
    (select count(*)::integer from public.group_members m where m.group_id = p_group.id
      and m.user_id is distinct from tz_private.group_leader_id(p_group.model, p_group.roles)))
  where p_group.model = 'presidential' and exists (
    select 1 from tz_private.group_elections e where e.group_id = p_group.id and e.purpose = 'leadership'
      and e.status = 'applied' and e.from_model = 'presidential' and e.closed_at = p_group.leadership_started_at
  ) and not exists (
    select 1 from tz_private.council_elections e where e.group_id = p_group.id and e.mandate_started_at = p_group.leadership_started_at
  );
$$;

revoke all on function tz_private.presidential_term_start(public.groups), tz_private.presidential_term_end(timestamptz),
  tz_private.last_president_for_election(public.groups), tz_private.prepare_presidential_options(public.groups, uuid),
  tz_private.initial_council_nominee_count(public.groups), tz_private.record_presidential_term_renewal()
from public, anon, authenticated, service_role;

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
  term_start timestamptz;
begin
  select * into election from tz_private.group_elections e
  where e.group_id = p_group.id and e.status in ('pending', 'open');
  if not found or p_group.archived then return; end if;

  if election.regular_mandate_started_at is not null and exists (
    select 1 from tz_private.group_motions m where m.group_id = p_group.id and m.office_kind = 'president'
      and m.status = 'open' and m.closes_at <= least(clock_timestamp(), election.closes_at)
  ) then
    perform tz_private.advance_group_motions(p_group.id);
    select * into p_group from public.groups g where g.id = election.group_id;
  end if;

  if election.status = 'pending' then
    if (election.origin_motion_id is null and not tz_private.is_group_member(p_group.id, election.creator_id))
      or (election.proposed_leader_id is not null
        and not tz_private.is_group_member(p_group.id, election.proposed_leader_id)) then
      delete from tz_private.group_elections where id = election.id;
      perform tz_private.resume_motion_succession(p_group);
      return;
    end if;
    opened := clock_timestamp();
    if election.purpose = 'leadership' then
      if p_group.model = 'presidential' then
        term_start := tz_private.presidential_term_start(p_group);
        if election.origin_motion_id is null and tz_private.presidential_term_end(term_start) > opened then return; end if;
        if term_start is null and election.regular_mandate_started_at is not null then
          update tz_private.group_elections
          set regular_mandate_started_at = null, origin_motion_id = (
            select m.id from tz_private.group_motions m where m.group_id = p_group.id and m.effect = 'dismissed-president'
              and m.closed_at = p_group.leadership_started_at
          )
          where id = election.id;
        end if;
      else
        delete from tz_private.election_options o where o.election_id = election.id and o.candidate_id is not null
          and not tz_private.is_group_member(p_group.id, o.candidate_id);
        if not exists (select 1 from tz_private.election_options o where o.election_id = election.id and o.candidate_id is not null) then
          delete from tz_private.group_elections where id = election.id;
          return;
        end if;
      end if;
    end if;

    select counts.member_count, counts.support_count into members, support
    from tz_private.election_support(p_group.id, election.id) counts;
    if members = 0 or support::bigint * 4 < members::bigint * 3 then return; end if;

    if election.purpose = 'leadership' and p_group.model = 'presidential' then
      if not exists (select 1 from public.group_members m where m.group_id = p_group.id
        and m.user_id is distinct from tz_private.last_president_for_election(p_group)
        and m.user_id is distinct from p_group.presidential_term_holder_id) then return; end if;
      perform tz_private.prepare_presidential_options(p_group, election.id);
    end if;
    insert into tz_private.election_voters (election_id, user_id)
    select election.id, m.user_id from public.group_members m where m.group_id = p_group.id;
    update tz_private.group_elections set status = 'open', opened_at = opened,
      closes_at = opened + make_interval(mins => election.duration_minutes), support_count = support,
      regular_mandate_started_at = case when term_start is not null then coalesce(p_group.leadership_started_at, p_group.created_at) end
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
    (next_model = 'assembly' or tz_private.is_group_member(p_group.id, next_leader)) and
    (election.regular_mandate_started_at is null or
      (election.regular_mandate_started_at = coalesce(p_group.leadership_started_at, p_group.created_at) and
        tz_private.presidential_term_end(tz_private.presidential_term_start(p_group)) <= election.opened_at)), false);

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
    leadership_started_at = settled_at,
    presidential_term_started_at = case when next_model = 'presidential' then settled_at end,
    presidential_term_holder_id = case when next_model = 'presidential' then next_leader end,
    executive_revision = executive_revision + 1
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
  regular_mandate_start timestamptz;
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
    if target.model = 'presidential' then
      if tz_private.group_leader_id(target.model, target.roles) is not null then
        regular_mandate_start := coalesce(target.leadership_started_at, target.created_at);
      end if;
      if not exists (select 1 from public.group_members m where m.group_id = p_group_id
        and m.user_id is distinct from tz_private.last_president_for_election(target)
        and m.user_id is distinct from target.presidential_term_holder_id) then
        raise exception 'É preciso pelo menos outro membro elegível para a presidência.' using errcode = '22023';
      end if;
    else
      if target.model = 'assembly' or jsonb_typeof(p_draft -> 'candidateIds') is distinct from 'array' then
        raise exception 'Escolhe os candidatos à eleição.' using errcode = '22023';
      end if;
      select array_agg(distinct value::uuid) into candidates from jsonb_array_elements_text(p_draft -> 'candidateIds') as candidate(value);
      if candidates is null or exists (select 1 from unnest(candidates) as candidate(id)
        where not tz_private.is_group_member(p_group_id, candidate.id)) then
        raise exception 'Escolhe pelo menos um candidato entre os membros do grupo.' using errcode = '22023';
      end if;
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

  insert into tz_private.group_elections (group_id, creator_id, purpose, from_model, proposed_model, proposed_leader_id,
    duration_minutes, regular_mandate_started_at)
  values (p_group_id, actor_id, purpose, target.model, proposed_model, proposed_leader, duration, regular_mandate_start)
  returning id into election_id;
  if purpose = 'leadership' and target.model = 'presidential' then
    perform tz_private.prepare_presidential_options(target, election_id);
  elsif purpose = 'leadership' then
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
      'regularPresidential', case when e.regular_mandate_started_at is not null then true end,
      'options', (select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', o.id, 'label', o.label, 'personId', o.candidate_id)) order by o.position)
        from tz_private.election_options o where o.election_id = e.id)
    )) as question
    from tz_private.group_elections e where e.group_id = p_group_id
  )
  select jsonb_strip_nulls(jsonb_build_object(
    'executiveRevision', g.executive_revision,
    'presidentialRoster', g.model = 'presidential',
    'presidentialTermStartedAt', term.started_at,
    'presidentialElectionAt', tz_private.presidential_term_end(term.started_at),
    'initialCouncilRequired', case when tz_private.group_leader_id(g.model, g.roles) = actor_id
      then tz_private.initial_council_nominee_count(g) end,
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
  from public.groups g
  cross join lateral (select tz_private.presidential_term_start(g) as started_at) term
  where g.id = p_group_id and not g.archived and tz_private.is_group_member(g.id, actor_id);
  if result is null then raise exception 'As eleições estão reservadas aos membros do grupo.' using errcode = '42501'; end if;
  return result;
end;
$$;

create or replace function tz_private.advance_due_elections()
returns void language plpgsql set search_path = ''
as $$
declare target public.groups;
begin
  for target in
    select g.* from tz_private.group_elections e join public.groups g on g.id = e.group_id and not g.archived
    where (e.status = 'open' and e.closes_at <= statement_timestamp()) or (
      e.status = 'pending' and e.purpose = 'leadership' and e.from_model = 'presidential' and
      (tz_private.group_leader_id(g.model, g.roles) is null or
        tz_private.presidential_term_end(tz_private.presidential_term_start(g)) <= statement_timestamp()) and
      exists (select 1 from tz_private.election_support(g.id, e.id) counts
        where counts.member_count > 0 and counts.support_count::bigint * 4 >= counts.member_count::bigint * 3) and
      exists (select 1 from public.group_members m where m.group_id = g.id
        and m.user_id is distinct from tz_private.last_president_for_election(g)
        and m.user_id is distinct from g.presidential_term_holder_id)
    )
    order by e.closes_at nulls last, e.id limit 100 for update of g skip locked
  loop
    perform tz_private.advance_group_election(target);
  end loop;
end;
$$;

create or replace function public.tz_handover_group(p_group_id uuid, p_successor_id uuid, p_expected_revision integer)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  target public.groups;
  changed_at timestamptz := statement_timestamp();
  next_roles jsonb;
begin
  select * into target from public.groups g where g.id = p_group_id and not g.archived for update;
  if not found or target.model = 'assembly' or not tz_private.is_group_member(p_group_id, actor_id)
    or tz_private.group_leader_id(target.model, target.roles) is distinct from actor_id then
    raise exception 'Só o titular em funções pode passar o cargo.' using errcode = '42501';
  end if;
  if p_expected_revision is distinct from target.executive_revision then
    raise exception 'O executivo foi alterado. Atualiza antes de voltares a tentar.' using errcode = '40001';
  end if;
  if p_successor_id is null or p_successor_id = actor_id or not tz_private.is_group_member(p_group_id, p_successor_id) then
    raise exception 'Escolhe outro membro do grupo.' using errcode = '22023';
  end if;

  insert into tz_private.group_handovers (group_id, snapshot, ended_at)
  values (target.id, jsonb_build_object(
    'model', target.model, 'roles', target.roles, 'delegateId', target.delegate_id,
    'startedAt', coalesce(target.leadership_started_at, target.created_at), 'endedAt', changed_at, 'change', 'handover',
    'memberNames', (select jsonb_object_agg(p.id::text, p.display_name)
      from public.group_members m join public.profiles p on p.id = m.user_id where m.group_id = target.id)
  ), changed_at);

  select jsonb_agg(case
    when role ->> 'kind' = (case when target.model = 'presidential' then 'president' else 'king' end)
      then jsonb_set(role, '{personId}', to_jsonb(p_successor_id))
    when role ->> 'personId' = p_successor_id::text then role - 'personId'
    else role end order by position)
  into next_roles from jsonb_array_elements(target.roles) with ordinality as former(role, position);

  update public.groups g set roles = next_roles, delegate_id = null, leadership_started_at = changed_at,
    presidential_term_started_at = tz_private.presidential_term_start(target),
    presidential_term_holder_id = case when target.model = 'presidential'
      then coalesce(target.presidential_term_holder_id, actor_id) end,
    executive_revision = g.executive_revision + 1 where g.id = target.id;
end;
$$;

create or replace function public.tz_nominate_zanza_council(p_group_id uuid, p_nominees jsonb, p_duration_minutes integer)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  target public.groups;
  ballot_id uuid;
  nomination record;
  office jsonb;
  nominee_count integer;
  initial_required integer;
begin
  target := tz_private.lock_election_group(p_group_id, actor_id);
  perform tz_private.advance_zanza_council(target);
  select * into target from public.groups g where g.id = p_group_id;
  if target.model <> 'presidential' or tz_private.group_leader_id(target.model, target.roles) is distinct from actor_id then
    raise exception 'Só o presidente titular pode propor os nomes do Conselho Zanza.' using errcode = '42501';
  end if;
  if (select count(*) from jsonb_array_elements(target.roles) r where r ->> 'kind' = 'minister') > 4 then
    raise exception 'Reduz o executivo a quatro ministérios antes de abrir a votação.' using errcode = '22023';
  end if;
  if jsonb_typeof(p_nominees) is distinct from 'object' or p_duration_minutes is null or p_duration_minutes <= 0 then
    raise exception 'Revê as nomeações e a duração da votação.' using errcode = '22023';
  end if;
  select count(*) into nominee_count from jsonb_each(p_nominees);
  if nominee_count not between 1 and 4 or (
    select count(distinct value::uuid) from jsonb_each_text(p_nominees)
  ) <> nominee_count then
    raise exception 'Escolhe entre um e quatro membros diferentes, um por ministério.' using errcode = '22023';
  end if;
  initial_required := tz_private.initial_council_nominee_count(target);
  if initial_required is not null and nominee_count <> initial_required then
    raise exception 'Na primeira proposta deste mandato, indica % titulares para o Conselho Zanza.', initial_required using errcode = '22023';
  end if;
  if exists (select 1 from tz_private.council_elections e where e.group_id = p_group_id and e.closed_at is null) then
    raise exception 'Já há uma votação do Conselho Zanza em curso.' using errcode = '22023';
  end if;

  insert into tz_private.council_elections (group_id, president_id, mandate_started_at, closes_at)
  values (p_group_id, actor_id, coalesce(target.leadership_started_at, target.created_at),
    clock_timestamp() + make_interval(mins => p_duration_minutes))
  returning id into ballot_id;

  for nomination in select key::uuid as role_id, value::uuid as member_id from jsonb_each_text(p_nominees) loop
    select role into office from jsonb_array_elements(target.roles) role
    where role ->> 'id' = nomination.role_id::text and role ->> 'kind' = 'minister';
    if not found or tz_private.council_term_is_current(target, office) then
      raise exception 'Escolhe um ministério disponível para votação.' using errcode = '22023';
    end if;
    if nomination.member_id = actor_id or not tz_private.is_group_member(p_group_id, nomination.member_id)
      or exists (select 1 from jsonb_array_elements(target.roles) r where r ->> 'kind' = 'minister'
        and r ->> 'id' <> nomination.role_id::text and r ->> 'personId' = nomination.member_id::text) then
      raise exception 'Escolhe outro membro que possa ocupar esse ministério.' using errcode = '22023';
    end if;
    insert into tz_private.council_nominees (election_id, role_id, office_title, member_id, member_name)
    select ballot_id, nomination.role_id, office ->> 'title', p.id, p.display_name
    from public.profiles p where p.id = nomination.member_id;
  end loop;
  insert into tz_private.council_voters (election_id, user_id)
  select ballot_id, m.user_id from public.group_members m where m.group_id = p_group_id;
exception
  when invalid_text_representation or unique_violation then
    raise exception 'Revê os nomes e os ministérios da proposta.' using errcode = '22023';
end;
$$;

create or replace function public.tz_group_zanza_council(p_group_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  target public.groups;
  result jsonb;
begin
  select * into target from public.groups g where g.id = p_group_id and not g.archived;
  if not found or not tz_private.is_group_member(p_group_id, actor_id) then
    raise exception 'O Conselho Zanza está reservado aos membros do grupo.' using errcode = '42501';
  end if;
  if exists (select 1 from tz_private.council_elections e where e.group_id = p_group_id
    and e.closed_at is null and e.closes_at <= clock_timestamp())
    or exists (select 1 from tz_private.council_terms t where t.group_id = p_group_id and t.ends_at <= clock_timestamp()) then
    target := tz_private.lock_election_group(p_group_id, actor_id);
    perform tz_private.advance_zanza_council(target);
  end if;

  select jsonb_build_object(
    'executiveRevision', g.executive_revision,
    'canNominate', g.model = 'presidential' and coalesce(tz_private.group_leader_id(g.model, g.roles) = actor_id, false),
    'initialRequiredCount', tz_private.initial_council_nominee_count(g),
    'seats', coalesce((
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'id', role ->> 'id', 'title', role ->> 'title', 'holderId', role ->> 'personId',
        'available', not tz_private.council_term_is_current(g, role), 'endsAt', t.ends_at
      )) order by position)
      from jsonb_array_elements(g.roles) with ordinality as offices(role, position)
      left join tz_private.council_terms t on t.group_id = g.id and t.role_id::text = role ->> 'id'
        and t.member_id::text = role ->> 'personId'
      where role ->> 'kind' = 'minister'), '[]'::jsonb),
    'elections', coalesce((
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'id', e.id, 'closesAt', e.closes_at, 'closedAt', e.closed_at, 'eligible', v.user_id is not null,
        'nominees', (select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
          'id', n.id, 'title', n.office_title, 'name', n.member_name, 'hasVoted', n.id = any(v.voted_in),
          'outcome', n.outcome, 'yes', case when e.closed_at is not null then n.yes_count end,
          'no', case when e.closed_at is not null then n.no_count end
        )) order by n.office_title, n.id) from tz_private.council_nominees n where n.election_id = e.id)
      )) order by e.closes_at desc, e.id)
      from tz_private.council_elections e
      left join tz_private.council_voters v on v.election_id = e.id and v.user_id = actor_id
      where e.group_id = p_group_id), '[]'::jsonb)
  ) into result from public.groups g where g.id = p_group_id and not g.archived and tz_private.is_group_member(g.id, actor_id);
  if result is null then raise exception 'O Conselho Zanza está reservado aos membros do grupo.' using errcode = '42501'; end if;
  return result;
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
    'nextElectionAt', case when tz_private.current_presidential_election_year(g) is not null
      then tz_private.presidential_term_end(tz_private.presidential_term_start(g)) end,
    'nextElectionYear', tz_private.current_presidential_election_year(g),
    'requiredPresence', quorum.votes,
    'requiredVotes', quorum.votes,
    'motions', coalesce((
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'id', m.id, 'kind', m.kind, 'officeId', m.office_id, 'officeTitle', m.office_title, 'subjectName', m.subject_name,
        'reason', m.reason, 'status', m.status, 'closesAt', m.closes_at, 'closedAt', m.closed_at, 'effect', m.effect,
        'nextElectionYear', m.next_election_year,
        'nextElectionAt', case when m.effect = 'renewed' then tz_private.presidential_term_end(m.closed_at) end,
        'presentCount', m.present_count, 'requiredPresence', m.required_presence,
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

notify pgrst, 'reload schema';
commit;
