begin;

alter table tz_private.zanza_award_rounds
  alter column creator_id drop not null,
  add column annual boolean not null default false,
  add column accredited_at timestamptz,
  add column accredited_by_id uuid,
  add column accredited_by_name text,
  add constraint zanza_award_accreditation_fields check (
    (accredited_at is null and accredited_by_id is null and accredited_by_name is null)
    or (annual and status = 'closed' and winner_id is not null
      and accredited_at is not null and accredited_by_id is not null and accredited_by_name is not null)
  );

-- A ballot already open under the old rules may finish alongside the new edition.
drop index tz_private.zanza_award_one_active_idx;
create unique index zanza_award_one_open_per_edition on tz_private.zanza_award_rounds(group_id, award_year) where status = 'open';
create unique index zanza_award_one_annual_round on tz_private.zanza_award_rounds(group_id, award_year) where annual;

create function tz_private.zanza_award_window(p_at timestamptz)
returns table(award_year integer, opens_at timestamptz, closes_at timestamptz)
language sql stable set search_path = ''
as $$
  select y, make_timestamptz(y, 12, 1, 0, 0, 0, 'Europe/Lisbon'), make_timestamptz(y, 12, 31, 23, 59, 0, 'Europe/Lisbon')
  from (select extract(year from p_at at time zone 'Europe/Lisbon')::integer as y) local_year;
$$;

create or replace function tz_private.current_zanza_award_year()
returns integer language sql stable set search_path = ''
as $$ select award_year from tz_private.zanza_award_window(statement_timestamp()); $$;

create function tz_private.zanza_award_everyone_voted(p_group_id uuid, p_round_id uuid)
returns boolean language sql stable set search_path = ''
as $$
  select exists (select 1 from public.group_members m where m.group_id = p_group_id)
    and not exists (
      select 1 from public.group_members m
      where m.group_id = p_group_id and not exists (
        select 1 from tz_private.zanza_award_voters v
        where v.round_id = p_round_id and v.user_id = m.user_id and v.has_voted
      )
    );
$$;

create function tz_private.zanza_award_can_open(p_group_id uuid, p_at timestamptz)
returns boolean language sql stable set search_path = ''
as $$
  select exists (
    select 1 from tz_private.zanza_award_window(p_at) season
    where p_at >= season.opens_at and p_at < season.closes_at
      and exists (select 1 from public.group_members m where m.group_id = p_group_id)
      and not exists (
        select 1 from tz_private.zanza_award_rounds r where r.group_id = p_group_id and r.award_year = season.award_year
          and (r.annual or r.status = 'open' or r.winner_id is not null)
      )
  );
$$;

create function tz_private.zanza_award_needs_advance(p_group_id uuid, p_at timestamptz)
returns boolean language sql stable set search_path = ''
as $$
  select tz_private.zanza_award_can_open(p_group_id, p_at)
    or exists (
      select 1 from tz_private.zanza_award_rounds r where r.group_id = p_group_id and r.status = 'open'
        and (r.closes_at <= p_at or (r.annual and tz_private.zanza_award_everyone_voted(p_group_id, r.id)))
    );
$$;

-- Call while holding the group lock also used by membership writes.
create or replace function tz_private.advance_zanza_award(p_group public.groups)
returns void language plpgsql set search_path = ''
as $$
declare
  at_time timestamptz := clock_timestamp();
  season record;
  ballot tz_private.zanza_award_rounds;
  candidate_list jsonb;
  next_round integer;
  maximum_votes integer;
  leaders uuid[];
  winner uuid;
  result text;
  ballot_id uuid;
begin
  if p_group.archived then return; end if;
  for ballot in
    select r.* from tz_private.zanza_award_rounds r where r.group_id = p_group.id and r.status = 'open'
      and (r.closes_at <= at_time or (r.annual and tz_private.zanza_award_everyone_voted(p_group.id, r.id)))
  loop
    winner := null;
    select max(vote.value::integer) into maximum_votes from jsonb_each_text(ballot.tally) vote;
    if maximum_votes is null or maximum_votes = 0 then
      result := 'no-votes';
    else
      select array_agg(vote.key::uuid) into leaders from jsonb_each_text(ballot.tally) vote
      where vote.value::integer = maximum_votes;
      if cardinality(leaders) > 1 then result := 'tie';
      elsif not tz_private.is_group_member(p_group.id, leaders[1]) then result := 'winner-left';
      else result := 'won'; winner := leaders[1]; end if;
    end if;
    update tz_private.zanza_award_rounds set status = 'closed', closed_at = at_time, outcome = result, winner_id = winner
    where id = ballot.id;
  end loop;

  if not tz_private.zanza_award_can_open(p_group.id, at_time) then return; end if;
  select * into season from tz_private.zanza_award_window(at_time);
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'label', p.display_name) order by p.display_name, p.id), '[]'::jsonb)
  into candidate_list
  from public.group_members m join public.profiles p on p.id = m.user_id where m.group_id = p_group.id;
  if candidate_list = '[]'::jsonb then return; end if;
  select coalesce(max(r.round_number), 0) + 1 into next_round from tz_private.zanza_award_rounds r
  where r.group_id = p_group.id and r.award_year = season.award_year;
  insert into tz_private.zanza_award_rounds (
    group_id, award_year, round_number, duration_minutes, status, candidates, opened_at, closes_at, annual
  ) values (p_group.id, season.award_year, next_round,
    greatest(1, ceil(extract(epoch from season.closes_at - at_time) / 60)::integer),
    'open', candidate_list, at_time, season.closes_at, true)
  returning id into ballot_id;
  insert into tz_private.zanza_award_voters (round_id, user_id)
  select ballot_id, m.user_id from public.group_members m where m.group_id = p_group.id;
end;
$$;

create or replace function public.tz_start_zanza_award(p_group_id uuid, p_year integer, p_duration_minutes integer)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  raise exception 'A votação anual abre automaticamente em dezembro.' using errcode = '22023';
end;
$$;

create or replace function public.tz_support_zanza_award(p_group_id uuid, p_round_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  raise exception 'A votação anual abre automaticamente em dezembro.' using errcode = '22023';
end;
$$;

create or replace function public.tz_vote_zanza_award(p_group_id uuid, p_round_id uuid, p_candidate_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  target public.groups;
  ballot tz_private.zanza_award_rounds;
begin
  target := tz_private.lock_election_group(p_group_id, actor_id);
  select * into ballot from tz_private.zanza_award_rounds r
  where r.id = p_round_id and r.group_id = p_group_id and r.status = 'open';
  if not found or ballot.closes_at <= clock_timestamp() then
    raise exception 'A votação ainda não abriu ou o prazo já terminou.' using errcode = '22023';
  end if;
  if not exists (select 1 from jsonb_array_elements(ballot.candidates) c
    where c ->> 'id' = p_candidate_id::text) then
    raise exception 'Escolhe um membro que esteja no boletim.' using errcode = '22023';
  end if;

  if ballot.annual then
    -- Members admitted while the ballot is open may also vote. The candidate list stays stable.
    insert into tz_private.zanza_award_voters (round_id, user_id) values (ballot.id, actor_id) on conflict do nothing;
  end if;
  update tz_private.zanza_award_voters v set has_voted = true
  where v.round_id = ballot.id and v.user_id = actor_id and not v.has_voted;
  if not found then
    if exists (select 1 from tz_private.zanza_award_voters v where v.round_id = ballot.id and v.user_id = actor_id) then
      raise exception 'O teu voto já foi registado.' using errcode = '22023';
    end if;
    raise exception 'O teu perfil não pertence ao eleitorado desta votação.' using errcode = '42501';
  end if;
  update tz_private.zanza_award_rounds
  set tally = jsonb_set(tally, array[p_candidate_id::text], to_jsonb(coalesce((tally ->> p_candidate_id::text)::integer, 0) + 1))
  where id = ballot.id;
  if ballot.annual then perform tz_private.advance_zanza_award(target); end if;
end;
$$;

create function public.tz_accredit_zanza_award(p_group_id uuid, p_round_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  target public.groups;
  ballot tz_private.zanza_award_rounds;
begin
  target := tz_private.lock_election_group(p_group_id, actor_id);
  if target.model <> 'presidential' or tz_private.group_leader_id(target.model, target.roles) is distinct from actor_id then
    raise exception 'Só o presidente titular pode acreditar o resultado.' using errcode = '42501';
  end if;
  select * into ballot from tz_private.zanza_award_rounds r
  where r.id = p_round_id and r.group_id = p_group_id and r.annual and r.status = 'closed' and r.winner_id is not null;
  if not found then raise exception 'A acreditação está disponível depois de apurado um vencedor.' using errcode = '22023'; end if;
  if ballot.accredited_at is not null then return; end if;

  update tz_private.zanza_award_rounds r
  set accredited_at = clock_timestamp(), accredited_by_id = actor_id, accredited_by_name = p.display_name
  from public.profiles p where p.id = actor_id and r.id = ballot.id;
end;
$$;

create or replace function public.tz_group_zanza_awards(p_group_id uuid)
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
  if tz_private.zanza_award_needs_advance(p_group_id, clock_timestamp()) then
    target := tz_private.lock_election_group(p_group_id, actor_id);
    perform tz_private.advance_zanza_award(target);
  end if;
  select jsonb_build_object(
    'awardYear', season.award_year, 'opensAt', season.opens_at, 'closesAt', season.closes_at,
    'model', g.model, 'canStart', false,
    'rounds', coalesce((
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'id', r.id, 'year', r.award_year, 'roundNumber', r.round_number, 'status', r.status,
        'durationMinutes', r.duration_minutes, 'closesAt', r.closes_at, 'closedAt', r.closed_at, 'annual', r.annual,
        'eligible', case when r.status = 'open' then r.annual or v.user_id is not null end,
        'hasVoted', v.has_voted, 'candidates', r.candidates,
        'tally', case when r.status = 'closed' then r.tally end,
        'outcome', r.outcome, 'winnerId', r.winner_id,
        'canAccredit', r.annual and r.status = 'closed' and r.winner_id is not null and r.accredited_at is null
          and g.model = 'presidential' and tz_private.group_leader_id(g.model, g.roles) = actor_id,
        'accreditedAt', r.accredited_at, 'accreditedByName', r.accredited_by_name
      )) order by r.award_year desc, r.round_number desc)
      from tz_private.zanza_award_rounds r
      left join tz_private.zanza_award_voters v on v.round_id = r.id and v.user_id = actor_id
      where r.group_id = g.id and r.status <> 'pending'
    ), '[]'::jsonb)
  ) into result
  from public.groups g cross join tz_private.zanza_award_window(statement_timestamp()) season
  where g.id = p_group_id and not g.archived and tz_private.is_group_member(p_group_id, actor_id);
  if result is null then raise exception 'O Zanza de Ouro está reservado aos membros do grupo.' using errcode = '42501'; end if;
  return result;
end;
$$;

create or replace function tz_private.advance_due_zanza_awards()
returns void language plpgsql set search_path = ''
as $$
declare target public.groups;
begin
  for target in
    select g.* from public.groups g where not g.archived
      and tz_private.zanza_award_needs_advance(g.id, statement_timestamp())
    order by g.id limit 100 for update of g skip locked
  loop
    perform tz_private.advance_zanza_award(target);
  end loop;
end;
$$;

alter table tz_private.group_publication_notices
  drop constraint group_publication_notices_kind_check,
  add constraint group_publication_notices_kind_check check (kind in (
    'communication', 'decree', 'zanza-award-open', 'zanza-award-winner', 'zanza-award-closed', 'expulsion-result'
  ));

create table tz_private.zanza_award_email_deliveries (
  round_id uuid not null references tz_private.zanza_award_rounds(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  phase text not null check (phase in ('open', 'closed')),
  claim_id uuid unique,
  due_again_at timestamptz not null default statement_timestamp(),
  attempts integer not null default 0,
  sent_at timestamptz,
  primary key (round_id, phase, user_id)
);
create index zanza_award_email_deliveries_pending on tz_private.zanza_award_email_deliveries(due_again_at, round_id)
  where sent_at is null and attempts < 5;
alter table tz_private.zanza_award_email_deliveries enable row level security;
revoke all on tz_private.zanza_award_email_deliveries from public, anon, authenticated, service_role;

create or replace function tz_private.notify_zanza_award()
returns trigger language plpgsql set search_path = ''
as $$
declare
  occurred_at timestamptz;
  notice_kind text;
  notice_title text := format('Zanza de Ouro %s', new.award_year);
  winner_name text;
begin
  if tg_op = 'UPDATE' and old.status = new.status then return null; end if;
  if new.status = 'open' then
    occurred_at := new.opened_at;
    notice_kind := 'zanza-award-open';
    notice_title := format('%s · %s.ª ronda', notice_title, new.round_number);
  elsif new.status = 'closed' then
    occurred_at := new.closed_at;
    notice_kind := case when new.winner_id is not null then 'zanza-award-winner' else 'zanza-award-closed' end;
    select candidate ->> 'label' into winner_name from jsonb_array_elements(new.candidates) candidate
    where candidate ->> 'id' = new.winner_id::text;
    if winner_name is not null then notice_title := notice_title || ' · ' || winner_name; end if;
  else
    return null;
  end if;

  insert into tz_private.group_publication_notices (group_id, kind, content_id, title, published_at)
  values (new.group_id, notice_kind, new.id, notice_title, occurred_at)
  on conflict (group_id, kind, content_id) do nothing;

  insert into tz_private.zanza_award_email_deliveries (round_id, user_id, phase)
  select new.id, member.user_id, new.status
  from public.group_members member join auth.users account on account.id = member.user_id
  where member.group_id = new.group_id and member.joined_at <= occurred_at
    and account.email_confirmed_at is not null and length(btrim(account.email)) > 0
  on conflict do nothing;
  return null;
end;
$$;

create function public.tz_claim_zanza_award_emails()
returns setof uuid language sql volatile security definer set search_path = ''
as $$
  with pending as (
    select delivery.round_id, delivery.user_id, delivery.phase
    from tz_private.zanza_award_email_deliveries delivery
    join tz_private.zanza_award_rounds r on r.id = delivery.round_id
    join public.groups g on g.id = r.group_id and not g.archived
    join public.group_members m on m.group_id = g.id and m.user_id = delivery.user_id
      and m.joined_at <= case when delivery.phase = 'open' then r.opened_at else r.closed_at end
    join auth.users account on account.id = delivery.user_id and account.email_confirmed_at is not null
      and length(btrim(account.email)) > 0
    where delivery.sent_at is null and delivery.attempts < 5 and delivery.due_again_at <= statement_timestamp()
    order by delivery.due_again_at, delivery.round_id, delivery.user_id limit 10 for update of delivery skip locked
  )
  update tz_private.zanza_award_email_deliveries delivery
  set claim_id = gen_random_uuid(), attempts = delivery.attempts + 1,
    due_again_at = statement_timestamp() + interval '10 minutes'
  from pending where delivery.round_id = pending.round_id and delivery.user_id = pending.user_id and delivery.phase = pending.phase
  returning delivery.claim_id;
$$;

create function public.tz_load_zanza_award_email(p_claim_id uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'address', btrim(account.email), 'roundId', r.id, 'groupId', g.id, 'groupName', g.name,
    'title', format('Zanza de Ouro %s', r.award_year), 'phase', delivery.phase,
    'closesAt', r.closes_at, 'annual', r.annual, 'outcome', r.outcome,
    'isOpen', r.status = 'open' and r.closes_at > statement_timestamp(),
    'winnerName', (select candidate ->> 'label' from jsonb_array_elements(r.candidates) candidate
      where candidate ->> 'id' = r.winner_id::text),
    'messageId', concat('zanza-award.', r.id, '.', delivery.phase, '.', delivery.user_id)
  )
  from tz_private.zanza_award_email_deliveries delivery
  join tz_private.zanza_award_rounds r on r.id = delivery.round_id
  join public.groups g on g.id = r.group_id and not g.archived
  join public.group_members m on m.group_id = g.id and m.user_id = delivery.user_id
    and m.joined_at <= case when delivery.phase = 'open' then r.opened_at else r.closed_at end
  join auth.users account on account.id = delivery.user_id and account.email_confirmed_at is not null and length(btrim(account.email)) > 0
  where delivery.claim_id = p_claim_id and delivery.sent_at is null and delivery.due_again_at > statement_timestamp();
$$;

create function public.tz_complete_zanza_award_email(p_claim_id uuid)
returns void language sql volatile security definer set search_path = ''
as $$
  update tz_private.zanza_award_email_deliveries set sent_at = statement_timestamp()
  where claim_id = p_claim_id and sent_at is null;
$$;

revoke all on function tz_private.zanza_award_window(timestamptz), tz_private.zanza_award_everyone_voted(uuid, uuid),
  tz_private.zanza_award_can_open(uuid, timestamptz), tz_private.zanza_award_needs_advance(uuid, timestamptz),
  public.tz_accredit_zanza_award(uuid, uuid), public.tz_claim_zanza_award_emails(),
  public.tz_load_zanza_award_email(uuid), public.tz_complete_zanza_award_email(uuid)
from public, anon, authenticated, service_role;
grant execute on function public.tz_accredit_zanza_award(uuid, uuid) to authenticated;
grant execute on function public.tz_claim_zanza_award_emails(), public.tz_load_zanza_award_email(uuid),
  public.tz_complete_zanza_award_email(uuid) to service_role;

do $$
begin
  if to_regprocedure('cron.schedule(text,text,text)') is not null then
    perform cron.schedule('tz-close-zanza-awards', '* * * * *', 'select tz_private.advance_due_zanza_awards()');
  end if;
end;
$$;

select tz_private.advance_due_zanza_awards();
notify pgrst, 'reload schema';
commit;
