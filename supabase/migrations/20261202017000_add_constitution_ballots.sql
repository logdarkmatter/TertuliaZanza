begin;

create table tz_private.constitution_ballots (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  base_version integer not null check (base_version >= 0),
  proposed_text text not null check (length(proposed_text) between 1 and 8000),
  proposer_id uuid not null,
  proposer_name text not null,
  eligible_count integer not null check (eligible_count > 0),
  required_yes integer generated always as (((eligible_count::bigint * 2 + 2) / 3)::integer) stored,
  yes_count integer not null default 0,
  no_count integer not null default 0,
  opened_at timestamptz not null,
  closes_at timestamptz not null,
  closed_at timestamptz,
  published_version integer,
  status text not null default 'open' check (status in ('open', 'approved', 'rejected', 'superseded')),
  check (yes_count >= 0 and no_count >= 0 and yes_count::bigint + no_count <= eligible_count)
);
create unique index constitution_ballots_one_open on tz_private.constitution_ballots(group_id) where status = 'open';
create index constitution_ballots_history_idx on tz_private.constitution_ballots(group_id, opened_at desc);
create index constitution_ballots_due_idx on tz_private.constitution_ballots(closes_at) where status = 'open';

create table tz_private.constitution_voters (
  ballot_id uuid not null references tz_private.constitution_ballots(id) on delete cascade,
  user_id uuid not null,
  has_voted boolean not null default false,
  primary key (ballot_id, user_id)
);

alter table tz_private.constitution_ballots enable row level security;
alter table tz_private.constitution_voters enable row level security;
revoke all on tz_private.constitution_ballots, tz_private.constitution_voters from public, anon, authenticated, service_role;

-- The caller holds the same group lock used for decree changes and group governance.
create function tz_private.close_constitution_ballot(p_group public.groups)
returns void language plpgsql set search_path = ''
as $$
declare
  ballot tz_private.constitution_ballots;
  decided_at timestamptz := clock_timestamp();
  versions jsonb := coalesce(p_group.rules -> 'constitution', '[]'::jsonb);
  latest_version integer := coalesce((versions -> -1 ->> 'version')::integer, 0);
  outcome text;
  next_version integer;
begin
  if p_group.archived then return; end if;
  select * into ballot from tz_private.constitution_ballots b
  where b.group_id = p_group.id and b.status = 'open' and b.closes_at <= decided_at;
  if not found then return; end if;

  if ballot.yes_count < ballot.required_yes then
    outcome := 'rejected';
  elsif latest_version <> ballot.base_version then
    outcome := 'superseded';
  else
    outcome := 'approved';
    next_version := latest_version + 1;
    update public.groups g
    set rules = jsonb_set(coalesce(g.rules, '{"decrees":[],"constitution":[]}'::jsonb), '{constitution}',
      versions || jsonb_build_array(jsonb_build_object(
        'version', next_version, 'text', ballot.proposed_text, 'publishedAt', decided_at,
        'authorId', ballot.proposer_id, 'authorName', ballot.proposer_name)))
    where g.id = p_group.id;
  end if;

  update tz_private.constitution_ballots
  set status = outcome, closed_at = decided_at, published_version = next_version
  where id = ballot.id;
end;
$$;

create function public.tz_open_constitution_ballot(p_group_id uuid, p_base_version integer, p_text text, p_duration_minutes integer)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  target public.groups;
  proposed_text text := regexp_replace(coalesce(p_text, ''), '^[[:space:]]+|[[:space:]]+$', '', 'g');
  author_name text;
  latest jsonb;
  opened_at timestamptz;
begin
  target := tz_private.lock_election_group(p_group_id, actor_id);
  if not tz_private.can_manage_group(target, actor_id) then
    raise exception 'O teu cargo não permite propor alterações à constituição.' using errcode = '42501';
  end if;
  if proposed_text = '' or length(proposed_text) > 8000 then
    raise exception 'Escreve uma constituição com até 8 000 caracteres.' using errcode = '22023';
  end if;
  if p_duration_minutes is null or p_duration_minutes not between 1 and 10080 then
    raise exception 'Escolhe uma duração válida para a votação.' using errcode = '22023';
  end if;

  perform tz_private.close_constitution_ballot(target);
  select g.rules -> 'constitution' -> -1 into latest from public.groups g where g.id = p_group_id;
  if coalesce((latest ->> 'version')::integer, 0) is distinct from p_base_version then
    raise exception 'Há uma versão mais recente. Abre de novo a edição.' using errcode = '40001';
  end if;
  if latest ->> 'text' = proposed_text then
    raise exception 'Altera o texto antes de abrir uma nova votação.' using errcode = '22023';
  end if;
  if exists (select 1 from tz_private.constitution_ballots b where b.group_id = p_group_id and b.status = 'open') then
    raise exception 'Já há uma votação da constituição em curso.' using errcode = '22023';
  end if;

  select p.display_name into author_name from public.profiles p where p.id = actor_id;
  opened_at := clock_timestamp();
  with electorate as materialized (
    select m.user_id from public.group_members m where m.group_id = p_group_id
  ), new_ballot as (
    insert into tz_private.constitution_ballots (
      group_id, base_version, proposed_text, proposer_id, proposer_name, eligible_count, opened_at, closes_at
    )
    select p_group_id, p_base_version, proposed_text, actor_id, author_name, count(*)::integer,
      opened_at, opened_at + make_interval(mins => p_duration_minutes)
    from electorate
    returning id
  )
  insert into tz_private.constitution_voters (ballot_id, user_id)
  select new_ballot.id, electorate.user_id from new_ballot cross join electorate;
end;
$$;

create function public.tz_vote_constitution_ballot(p_group_id uuid, p_ballot_id uuid, p_approved boolean)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
begin
  perform tz_private.lock_election_group(p_group_id, actor_id);
  if p_approved is null or not exists (
    select 1 from tz_private.constitution_ballots b
    where b.group_id = p_group_id and b.id = p_ballot_id and b.status = 'open' and b.closes_at > clock_timestamp()
  ) then
    raise exception 'A votação terminou ou a opção é inválida.' using errcode = '22023';
  end if;

  update tz_private.constitution_voters v set has_voted = true
  where v.ballot_id = p_ballot_id and v.user_id = actor_id and not v.has_voted;
  if not found then
    if exists (select 1 from tz_private.constitution_voters v where v.ballot_id = p_ballot_id and v.user_id = actor_id) then
      raise exception 'O teu voto já foi registado.' using errcode = '22023';
    end if;
    raise exception 'O teu perfil não pertence ao eleitorado desta votação.' using errcode = '42501';
  end if;

  update tz_private.constitution_ballots b
  set yes_count = b.yes_count + p_approved::integer, no_count = b.no_count + (not p_approved)::integer
  where b.id = p_ballot_id;
end;
$$;

create function public.tz_group_constitution(p_group_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  target public.groups;
  result jsonb;
begin
  if not tz_private.is_group_member(p_group_id, actor_id) then
    raise exception 'A constituição está reservada aos membros do grupo.' using errcode = '42501';
  end if;
  if exists (select 1 from tz_private.constitution_ballots b
    where b.group_id = p_group_id and b.status = 'open' and b.closes_at <= clock_timestamp()) then
    target := tz_private.lock_election_group(p_group_id, actor_id);
    perform tz_private.close_constitution_ballot(target);
  end if;

  select jsonb_build_object(
    'versions', coalesce(g.rules -> 'constitution', '[]'::jsonb),
    'canPropose', tz_private.can_manage_group(g, actor_id),
    'ballots', coalesce((
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'id', b.id, 'status', b.status, 'baseVersion', b.base_version, 'text', b.proposed_text,
        'authorName', b.proposer_name, 'closesAt', b.closes_at, 'closedAt', b.closed_at,
        'eligibleCount', b.eligible_count, 'requiredYes', b.required_yes,
        'canVote', b.status = 'open' and v.user_id is not null,
        'hasVoted', case when b.status = 'open' then v.has_voted end,
        'yes', case when b.status <> 'open' then b.yes_count end,
        'no', case when b.status <> 'open' then b.no_count end,
        'publishedVersion', b.published_version
      )) order by b.opened_at desc, b.id)
      from tz_private.constitution_ballots b
      left join tz_private.constitution_voters v on v.ballot_id = b.id and v.user_id = actor_id
      where b.group_id = g.id
    ), '[]'::jsonb)
  ) into result from public.groups g
  where g.id = p_group_id and not g.archived and tz_private.is_group_member(g.id, actor_id);
  if result is null then raise exception 'A constituição está reservada aos membros do grupo.' using errcode = '42501'; end if;
  return result;
end;
$$;

create function tz_private.advance_due_constitution_ballots()
returns void language plpgsql set search_path = ''
as $$
declare target public.groups;
begin
  for target in select g.* from public.groups g
    where not g.archived and exists (
      select 1 from tz_private.constitution_ballots b
      where b.group_id = g.id and b.status = 'open' and b.closes_at <= clock_timestamp()
    )
    order by g.id limit 100 for update of g skip locked
  loop
    perform tz_private.close_constitution_ballot(target);
  end loop;
end;
$$;

revoke all on function tz_private.close_constitution_ballot(public.groups), tz_private.advance_due_constitution_ballots()
from public, anon, authenticated, service_role;
revoke all on function public.tz_group_constitution(uuid), public.tz_open_constitution_ballot(uuid, integer, text, integer),
  public.tz_vote_constitution_ballot(uuid, uuid, boolean) from public, anon, authenticated, service_role;
grant execute on function public.tz_group_constitution(uuid), public.tz_open_constitution_ballot(uuid, integer, text, integer),
  public.tz_vote_constitution_ballot(uuid, uuid, boolean) to authenticated;

do $$
begin
  if to_regprocedure('cron.schedule(text,text,text)') is not null then
    perform cron.schedule('tz-close-constitution-ballots', '* * * * *', 'select tz_private.advance_due_constitution_ballots()');
  end if;
end;
$$;

notify pgrst, 'reload schema';
commit;
