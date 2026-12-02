begin;

create table tz_private.zanza_award_rounds (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  award_year integer not null,
  round_number integer not null check (round_number > 0),
  creator_id uuid not null,
  duration_minutes integer not null check (duration_minutes > 0),
  status text not null default 'pending' check (status in ('pending', 'open', 'closed')),
  supporters uuid[] not null default '{}',
  candidates jsonb not null default '[]'::jsonb,
  tally jsonb not null default '{}'::jsonb,
  opened_at timestamptz,
  closes_at timestamptz,
  closed_at timestamptz,
  outcome text check (outcome in ('won', 'tie', 'no-votes', 'winner-left')),
  winner_id uuid,
  unique (group_id, award_year, round_number),
  check ((status = 'pending') = (opened_at is null and closes_at is null)),
  check ((status = 'closed') = (closed_at is not null and outcome is not null)),
  check ((outcome is not distinct from 'won') = (winner_id is not null))
);
create unique index zanza_award_one_active_idx
  on tz_private.zanza_award_rounds(group_id) where status in ('pending', 'open');
create unique index zanza_award_one_winner_idx
  on tz_private.zanza_award_rounds(group_id, award_year) where winner_id is not null;
create index zanza_award_due_idx on tz_private.zanza_award_rounds(closes_at) where status = 'open';

-- Store eligibility and receipt separately from the aggregate, without a member-to-choice record.
create table tz_private.zanza_award_voters (
  round_id uuid not null references tz_private.zanza_award_rounds(id) on delete cascade,
  user_id uuid not null,
  has_voted boolean not null default false,
  primary key (round_id, user_id)
);
alter table tz_private.zanza_award_rounds enable row level security;
alter table tz_private.zanza_award_voters enable row level security;
revoke all on tz_private.zanza_award_rounds, tz_private.zanza_award_voters
from public, anon, authenticated, service_role;

create function tz_private.current_zanza_award_year()
returns integer language sql stable set search_path = ''
as $$ select extract(year from now() at time zone 'Europe/Lisbon')::integer - 1; $$;

create function tz_private.zanza_award_candidates(p_group_id uuid, p_year integer)
returns jsonb language sql stable set search_path = ''
as $$
  with previous as (
    select r.tally, r.outcome from tz_private.zanza_award_rounds r
    where r.group_id = p_group_id and r.award_year = p_year and r.status = 'closed'
    order by r.round_number desc limit 1
  ), tied as (
    select vote.key::uuid as candidate_id
    from previous r cross join lateral jsonb_each_text(r.tally) as vote
    where r.outcome = 'tie' and vote.value::integer = (
      select max(item.value::integer) from jsonb_each_text(r.tally) as item
    ) and tz_private.is_group_member(p_group_id, vote.key::uuid)
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'label', p.display_name) order by p.display_name, p.id), '[]'::jsonb)
  from public.group_members m join public.profiles p on p.id = m.user_id
  where m.group_id = p_group_id and (not exists (select 1 from tied) or p.id in (select candidate_id from tied));
$$;

-- Call while holding the group lock also used by membership writes.
create function tz_private.advance_zanza_award(p_group public.groups)
returns void language plpgsql set search_path = ''
as $$
declare
  ballot tz_private.zanza_award_rounds;
  members integer;
  supporters integer;
  opened timestamptz;
  closed timestamptz;
  highest integer;
  leaders uuid[];
  winner uuid;
  closing_reason text;
begin
  select * into ballot from tz_private.zanza_award_rounds r
  where r.group_id = p_group.id and r.status in ('pending', 'open');
  if not found or p_group.archived then return; end if;

  if ballot.status = 'pending' then
    if p_group.model <> 'assembly' or ballot.award_year <> tz_private.current_zanza_award_year() then
      delete from tz_private.zanza_award_rounds where id = ballot.id;
      return;
    end if;
    select count(*)::integer, count(*) filter (where m.user_id = any(ballot.supporters))::integer
    into members, supporters
    from public.group_members m where m.group_id = p_group.id;
    if members = 0 or supporters::bigint * 100 < members::bigint * 51 then return; end if;

    opened := clock_timestamp();
    insert into tz_private.zanza_award_voters (round_id, user_id)
    select ballot.id, m.user_id from public.group_members m where m.group_id = p_group.id;
    update tz_private.zanza_award_rounds
    set status = 'open', candidates = tz_private.zanza_award_candidates(p_group.id, ballot.award_year),
      opened_at = opened, closes_at = opened + make_interval(mins => ballot.duration_minutes)
    where id = ballot.id;
    return;
  end if;

  closed := clock_timestamp();
  if ballot.closes_at > closed then return; end if;
  select max(value::integer) into highest from jsonb_each_text(ballot.tally);
  if highest is null or highest = 0 then
    closing_reason := 'no-votes';
  else
    select array_agg(key::uuid) into leaders from jsonb_each_text(ballot.tally) where value::integer = highest;
    if cardinality(leaders) > 1 then
      closing_reason := 'tie';
    elsif not tz_private.is_group_member(p_group.id, leaders[1]) then
      closing_reason := 'winner-left';
    else
      closing_reason := 'won';
      winner := leaders[1];
    end if;
  end if;
  update tz_private.zanza_award_rounds set status = 'closed', closed_at = closed, outcome = closing_reason, winner_id = winner
  where id = ballot.id;
end;
$$;

create function public.tz_start_zanza_award(p_group_id uuid, p_year integer, p_duration_minutes integer)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  target public.groups;
  next_round integer;
  ballot_id uuid;
  opened timestamptz;
begin
  target := tz_private.lock_election_group(p_group_id, actor_id);
  perform tz_private.advance_zanza_award(target);
  if target.model <> 'assembly' and tz_private.group_leader_id(target.model, target.roles) is distinct from actor_id then
    raise exception 'Só o titular em funções pode abrir a votação do Zanza de Ouro.' using errcode = '42501';
  end if;
  if p_year is distinct from tz_private.current_zanza_award_year() or
    p_duration_minutes is null or p_duration_minutes <= 0 then
    raise exception 'Revê o ano e a duração da votação.' using errcode = '22023';
  end if;
  if exists (select 1 from tz_private.zanza_award_rounds r where r.group_id = p_group_id
    and (r.status in ('pending', 'open') or (r.award_year = p_year and r.winner_id is not null))) then
    raise exception 'Já há uma votação em curso ou um vencedor para esse ano.' using errcode = '22023';
  end if;
  select coalesce(max(r.round_number), 0) + 1 into next_round from tz_private.zanza_award_rounds r
  where r.group_id = p_group_id and r.award_year = p_year;

  if target.model = 'assembly' then
    insert into tz_private.zanza_award_rounds (group_id, award_year, round_number, creator_id, duration_minutes, supporters)
    values (p_group_id, p_year, next_round, actor_id, p_duration_minutes, array[actor_id]);
    perform tz_private.advance_zanza_award(target);
  else
    opened := clock_timestamp();
    insert into tz_private.zanza_award_rounds (group_id, award_year, round_number, creator_id, duration_minutes, status, candidates, opened_at, closes_at)
    values (p_group_id, p_year, next_round, actor_id, p_duration_minutes, 'open',
      tz_private.zanza_award_candidates(p_group_id, p_year), opened, opened + make_interval(mins => p_duration_minutes))
    returning id into ballot_id;
    insert into tz_private.zanza_award_voters (round_id, user_id)
    select ballot_id, m.user_id from public.group_members m where m.group_id = p_group_id;
  end if;
end;
$$;

create function public.tz_support_zanza_award(p_group_id uuid, p_round_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  target public.groups;
begin
  target := tz_private.lock_election_group(p_group_id, actor_id);
  if target.model <> 'assembly' then
    raise exception 'Esta modalidade de apoio aplica-se à Anarquia.' using errcode = '42501';
  end if;
  update tz_private.zanza_award_rounds r
  set supporters = case when actor_id = any(r.supporters) then r.supporters else array_append(r.supporters, actor_id) end
  where r.id = p_round_id and r.group_id = p_group_id and r.status = 'pending'
    and r.award_year = tz_private.current_zanza_award_year();
  if not found then
    raise exception 'A proposta já não está aberta a apoios.' using errcode = '22023';
  end if;
  perform tz_private.advance_zanza_award(target);
end;
$$;

create function public.tz_withdraw_zanza_award(p_group_id uuid, p_round_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare actor_id uuid := tz_private.require_actor();
begin
  perform tz_private.lock_election_group(p_group_id, actor_id);
  delete from tz_private.zanza_award_rounds
  where id = p_round_id and group_id = p_group_id and status = 'pending' and creator_id = actor_id;
  if not found then
    raise exception 'A proposta já não pode ser retirada por este perfil.' using errcode = '42501';
  end if;
end;
$$;

create function public.tz_vote_zanza_award(p_group_id uuid, p_round_id uuid, p_candidate_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  ballot tz_private.zanza_award_rounds;
begin
  perform tz_private.lock_election_group(p_group_id, actor_id);
  select * into ballot from tz_private.zanza_award_rounds r
  where r.id = p_round_id and r.group_id = p_group_id and r.status = 'open';
  if not found or ballot.closes_at <= clock_timestamp() then
    raise exception 'A votação ainda não abriu ou o prazo já terminou.' using errcode = '22023';
  end if;
  if not exists (select 1 from jsonb_array_elements(ballot.candidates) c
    where c ->> 'id' = p_candidate_id::text) then
    raise exception 'Escolhe um membro que esteja no boletim.' using errcode = '22023';
  end if;
  update tz_private.zanza_award_voters v set has_voted = true
  where v.round_id = p_round_id and v.user_id = actor_id and not v.has_voted;
  if not found then
    if exists (select 1 from tz_private.zanza_award_voters v where v.round_id = p_round_id and v.user_id = actor_id) then
      raise exception 'O teu voto já foi registado.' using errcode = '22023';
    end if;
    raise exception 'O teu perfil não pertence ao eleitorado desta votação.' using errcode = '42501';
  end if;
  update tz_private.zanza_award_rounds
  set tally = jsonb_set(tally, array[p_candidate_id::text], to_jsonb(coalesce((tally ->> p_candidate_id::text)::integer, 0) + 1))
  where id = p_round_id;
end;
$$;

create function public.tz_group_zanza_awards(p_group_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  target public.groups;
  result jsonb;
begin
  select * into target from public.groups g where g.id = p_group_id and not g.archived;
  if not found or not tz_private.is_group_member(p_group_id, actor_id) then
    raise exception 'O Zanza de Ouro está reservado aos membros do grupo.' using errcode = '42501';
  end if;
  if exists (select 1 from tz_private.zanza_award_rounds r where r.group_id = p_group_id
    and (r.status = 'pending' or (r.status = 'open' and r.closes_at <= clock_timestamp()))) then
    target := tz_private.lock_election_group(p_group_id, actor_id);
    perform tz_private.advance_zanza_award(target);
  end if;
  select jsonb_build_object(
    'awardYear', tz_private.current_zanza_award_year(), 'model', g.model,
    'canStart', g.model = 'assembly' or coalesce(tz_private.group_leader_id(g.model, g.roles) = actor_id, false),
    'rounds', coalesce((
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'id', r.id, 'year', r.award_year, 'roundNumber', r.round_number, 'status', r.status,
        'durationMinutes', r.duration_minutes, 'closesAt', r.closes_at, 'closedAt', r.closed_at,
        'hasSupported', case when r.status = 'pending' then actor_id = any(r.supporters) end,
        'canWithdraw', case when r.status = 'pending' then r.creator_id = actor_id end,
        'supportCount', case when r.status = 'pending' then (
          select count(*) from public.group_members m where m.group_id = g.id and m.user_id = any(r.supporters)) end,
        'requiredSupport', case when r.status = 'pending' then (
          select ceil(count(*) * 0.51)::integer from public.group_members m where m.group_id = g.id) end,
        'eligible', case when r.status = 'open' then v.user_id is not null end,
        'hasVoted', v.has_voted, 'candidates', r.candidates,
        'tally', case when r.status = 'closed' then r.tally end,
        'outcome', r.outcome, 'winnerId', r.winner_id
      )) order by r.award_year desc, r.round_number desc)
      from tz_private.zanza_award_rounds r
      left join tz_private.zanza_award_voters v on v.round_id = r.id and v.user_id = actor_id
      where r.group_id = g.id
    ), '[]'::jsonb)
  ) into result
  from public.groups g where g.id = p_group_id and not g.archived and tz_private.is_group_member(p_group_id, actor_id);
  if result is null then raise exception 'O Zanza de Ouro está reservado aos membros do grupo.' using errcode = '42501'; end if;
  return result;
end;
$$;

create function tz_private.advance_due_zanza_awards()
returns void language plpgsql set search_path = ''
as $$
declare target public.groups;
begin
  for target in
    select g.* from tz_private.zanza_award_rounds r join public.groups g on g.id = r.group_id and not g.archived
    where r.status = 'open' and r.closes_at <= clock_timestamp()
    order by r.closes_at, r.id limit 100 for update of g skip locked
  loop
    perform tz_private.advance_zanza_award(target);
  end loop;
end;
$$;

revoke all on function tz_private.current_zanza_award_year(), tz_private.zanza_award_candidates(uuid, integer),
  tz_private.advance_zanza_award(public.groups), tz_private.advance_due_zanza_awards()
from public, anon, authenticated, service_role;
revoke all on function public.tz_group_zanza_awards(uuid), public.tz_start_zanza_award(uuid, integer, integer),
  public.tz_support_zanza_award(uuid, uuid), public.tz_withdraw_zanza_award(uuid, uuid), public.tz_vote_zanza_award(uuid, uuid, uuid)
from public, anon, authenticated, service_role;
grant execute on function public.tz_group_zanza_awards(uuid), public.tz_start_zanza_award(uuid, integer, integer),
  public.tz_support_zanza_award(uuid, uuid), public.tz_withdraw_zanza_award(uuid, uuid), public.tz_vote_zanza_award(uuid, uuid, uuid)
to authenticated;

do $$
begin
  if to_regprocedure('cron.schedule(text,text,text)') is not null then
    perform cron.schedule('tz-close-zanza-awards', '* * * * *', 'select tz_private.advance_due_zanza_awards()');
  end if;
end;
$$;

notify pgrst, 'reload schema';
commit;
