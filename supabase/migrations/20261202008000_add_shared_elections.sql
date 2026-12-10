begin;

create table tz_private.group_elections (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  creator_id uuid not null,
  purpose text not null check (purpose in ('leadership', 'model')),
  from_model text not null check (from_model in ('assembly', 'presidential', 'monarchy')),
  proposed_model text check (proposed_model in ('assembly', 'presidential', 'monarchy')),
  proposed_leader_id uuid,
  duration_minutes integer not null check (duration_minutes > 0),
  status text not null default 'pending' check (status in ('pending', 'open', 'applied', 'rejected')),
  opened_at timestamptz,
  closes_at timestamptz,
  closed_at timestamptz,
  support_count integer,
  winner_id text,
  check ((purpose = 'model') = (proposed_model is not null)),
  check ((status = 'pending') = (opened_at is null and closes_at is null)),
  check ((status in ('applied', 'rejected')) = (closed_at is not null))
);
create unique index group_elections_one_active_idx
  on tz_private.group_elections(group_id) where status in ('pending', 'open');
create index group_elections_group_idx on tz_private.group_elections(group_id, opened_at desc);
create index group_elections_due_idx on tz_private.group_elections(closes_at) where status = 'open';

create table tz_private.election_endorsements (
  election_id uuid not null references tz_private.group_elections(id) on delete cascade,
  user_id uuid not null,
  supported_at timestamptz not null default clock_timestamp(),
  primary key (election_id, user_id)
);

-- A receipt records participation only. The choice increments an aggregate counter.
create table tz_private.election_voters (
  election_id uuid not null references tz_private.group_elections(id) on delete cascade,
  user_id uuid not null,
  has_voted boolean not null default false,
  primary key (election_id, user_id)
);

create table tz_private.election_options (
  election_id uuid not null references tz_private.group_elections(id) on delete cascade,
  id text not null,
  label text not null,
  candidate_id uuid,
  position integer not null,
  vote_count integer not null default 0 check (vote_count >= 0),
  primary key (election_id, id)
);

alter table tz_private.group_elections enable row level security;
alter table tz_private.election_endorsements enable row level security;
alter table tz_private.election_voters enable row level security;
alter table tz_private.election_options enable row level security;
revoke all on tz_private.group_elections, tz_private.election_endorsements,
  tz_private.election_voters, tz_private.election_options from public, anon, authenticated, service_role;

create function tz_private.lock_election_group(p_group_id uuid, p_actor uuid)
returns public.groups language plpgsql set search_path = ''
as $$
declare target public.groups;
begin
  select * into target from public.groups g where g.id = p_group_id and not g.archived for update;
  if not found or not tz_private.is_group_member(p_group_id, p_actor) then
    raise exception 'As eleições estão reservadas aos membros do grupo.' using errcode = '42501';
  end if;
  return target;
end;
$$;

create function tz_private.election_support(p_group_id uuid, p_election_id uuid)
returns table(member_count integer, support_count integer)
language sql stable set search_path = ''
as $$
  select count(*)::integer, count(s.user_id)::integer
  from public.group_members m
  left join tz_private.election_endorsements s on s.election_id = p_election_id
    and s.user_id = m.user_id and s.supported_at >= m.joined_at
  where m.group_id = p_group_id;
$$;

-- All state transitions hold the group row lock, shared with membership and executive writes.
create function tz_private.advance_group_election(p_group public.groups)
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
    if not tz_private.is_group_member(p_group.id, election.creator_id)
      or (election.proposed_leader_id is not null
        and not tz_private.is_group_member(p_group.id, election.proposed_leader_id)) then
      delete from tz_private.group_elections where id = election.id;
      return;
    end if;
    if election.purpose = 'leadership' then
      delete from tz_private.election_options o where o.election_id = election.id and o.candidate_id is not null
        and not tz_private.is_group_member(p_group.id, o.candidate_id);
      if not exists (select 1 from tz_private.election_options o where o.election_id = election.id and o.candidate_id is not null) then
        delete from tz_private.group_elections where id = election.id;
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
  if not approved then return; end if;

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

create function public.tz_propose_election(p_group_id uuid, p_draft jsonb)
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

create function public.tz_support_election(p_group_id uuid, p_election_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  target public.groups;
begin
  target := tz_private.lock_election_group(p_group_id, actor_id);
  if not exists (select 1 from tz_private.group_elections
    where id = p_election_id and group_id = p_group_id and status = 'pending') then
    raise exception 'A proposta já não está aberta a apoios.' using errcode = '22023';
  end if;
  insert into tz_private.election_endorsements (election_id, user_id) values (p_election_id, actor_id)
  on conflict (election_id, user_id) do update set supported_at = excluded.supported_at;
  perform tz_private.advance_group_election(target);
end;
$$;

create function public.tz_withdraw_election(p_group_id uuid, p_election_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare actor_id uuid := tz_private.require_actor();
begin
  perform tz_private.lock_election_group(p_group_id, actor_id);
  delete from tz_private.group_elections
  where id = p_election_id and group_id = p_group_id and status = 'pending' and creator_id = actor_id;
  if not found then
    raise exception 'A proposta já não pode ser retirada por este perfil.' using errcode = '42501';
  end if;
end;
$$;

create function public.tz_vote_in_election(p_group_id uuid, p_election_id uuid, p_option_id text)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  deadline timestamptz;
begin
  perform tz_private.lock_election_group(p_group_id, actor_id);
  select e.closes_at into deadline from tz_private.group_elections e
  where e.id = p_election_id and e.group_id = p_group_id and e.status = 'open';
  if not found or clock_timestamp() >= deadline then
    raise exception 'O prazo desta votação terminou ou a votação ainda não abriu.' using errcode = '22023';
  end if;

  update tz_private.election_voters v set has_voted = true
  where v.election_id = p_election_id and v.user_id = actor_id and not v.has_voted;
  if not found then
    if exists (select 1 from tz_private.election_voters v where v.election_id = p_election_id and v.user_id = actor_id) then
      raise exception 'O teu voto já foi registado.' using errcode = '22023';
    end if;
    raise exception 'O teu perfil não pertence ao eleitorado desta votação.' using errcode = '42501';
  end if;
  update tz_private.election_options o set vote_count = o.vote_count + 1
  where o.election_id = p_election_id and o.id = p_option_id;
  if not found then
    raise exception 'Escolhe uma opção válida.' using errcode = '22023';
  end if;
end;
$$;

create function public.tz_group_elections(p_group_id uuid)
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
    'electionProposal', (select e.question || jsonb_build_object(
      'creatorId', e.creator_id, 'durationMinutes', e.duration_minutes, 'supportCount', counts.support_count, 'memberCount', counts.member_count,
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

create function tz_private.advance_due_elections()
returns void language plpgsql set search_path = ''
as $$
declare target public.groups;
begin
  for target in
    select g.* from tz_private.group_elections e join public.groups g on g.id = e.group_id and not g.archived
    where e.status = 'open' and e.closes_at <= clock_timestamp()
    order by e.closes_at, e.id limit 100 for update of g skip locked
  loop
    perform tz_private.advance_group_election(target);
  end loop;
end;
$$;

revoke all on function tz_private.lock_election_group(uuid, uuid), tz_private.election_support(uuid, uuid),
  tz_private.advance_group_election(public.groups), tz_private.advance_due_elections()
from public, anon, authenticated, service_role;

revoke all on function public.tz_group_elections(uuid), public.tz_propose_election(uuid, jsonb),
  public.tz_support_election(uuid, uuid), public.tz_withdraw_election(uuid, uuid), public.tz_vote_in_election(uuid, uuid, text)
from public, anon, authenticated, service_role;
grant execute on function public.tz_group_elections(uuid), public.tz_propose_election(uuid, jsonb),
  public.tz_support_election(uuid, uuid), public.tz_withdraw_election(uuid, uuid), public.tz_vote_in_election(uuid, uuid, text)
to authenticated;

-- Schedule on Supabase when the extension is available. The read RPC also settles overdue elections.
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron with schema pg_catalog;
    perform cron.schedule('tz-close-group-elections', '* * * * *', 'select tz_private.advance_due_elections()');
  end if;
end;
$$;

notify pgrst, 'reload schema';
commit;
