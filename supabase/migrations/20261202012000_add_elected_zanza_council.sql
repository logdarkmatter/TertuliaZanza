begin;

create table tz_private.council_elections (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  president_id uuid not null,
  mandate_started_at timestamptz not null,
  closes_at timestamptz not null,
  closed_at timestamptz
);
create unique index council_one_open_election on tz_private.council_elections(group_id) where closed_at is null;
create index council_election_group_idx on tz_private.council_elections(group_id, closes_at desc);
create index council_election_deadline_idx on tz_private.council_elections(closes_at) where closed_at is null;

create table tz_private.council_nominees (
  id uuid primary key default gen_random_uuid(),
  election_id uuid not null references tz_private.council_elections(id) on delete cascade,
  role_id uuid not null,
  office_title text not null,
  member_id uuid not null,
  member_name text not null,
  yes_count integer not null default 0,
  no_count integer not null default 0,
  outcome text check (outcome in ('approved', 'rejected', 'unavailable')),
  unique (election_id, role_id),
  unique (election_id, member_id)
);

-- This table tracks eligibility and receipt only. Yes and no totals live on the nominee.
create table tz_private.council_voters (
  election_id uuid not null references tz_private.council_elections(id) on delete cascade,
  user_id uuid not null,
  voted_in uuid[] not null default '{}',
  primary key (election_id, user_id)
);

create table tz_private.council_terms (
  group_id uuid not null references public.groups(id) on delete cascade,
  role_id uuid not null,
  member_id uuid not null,
  election_id uuid not null references tz_private.council_elections(id) on delete cascade,
  ends_at timestamptz not null,
  primary key (group_id, role_id)
);
create index council_terms_deadline_idx on tz_private.council_terms(ends_at);

alter table tz_private.council_elections enable row level security;
alter table tz_private.council_nominees enable row level security;
alter table tz_private.council_voters enable row level security;
alter table tz_private.council_terms enable row level security;
revoke all on tz_private.council_elections, tz_private.council_nominees, tz_private.council_voters, tz_private.council_terms
from public, anon, authenticated, service_role;

create function tz_private.council_term_is_current(p_group public.groups, p_role jsonb)
returns boolean language sql stable set search_path = ''
as $$
  select exists (
    select 1 from tz_private.council_terms t join tz_private.council_elections e on e.id = t.election_id
    where t.group_id = p_group.id and t.role_id::text = p_role ->> 'id' and t.member_id::text = p_role ->> 'personId'
      and t.ends_at > statement_timestamp() and e.mandate_started_at = coalesce(p_group.leadership_started_at, p_group.created_at)
  );
$$;

-- Caller holds the group row lock, shared with membership and executive writes.
create function tz_private.advance_zanza_council(p_group public.groups)
returns void language plpgsql set search_path = ''
as $$
declare
  election tz_private.council_elections;
  settled_at timestamptz := clock_timestamp();
  next_roles jsonb;
  same_mandate boolean;
begin
  if p_group.archived then return; end if;
  with expired as (
    delete from tz_private.council_terms where group_id = p_group.id and ends_at <= settled_at
    returning role_id, member_id
  )
  select coalesce(jsonb_agg(case when exists (
    select 1 from expired t where t.role_id::text = role ->> 'id' and t.member_id::text = role ->> 'personId'
  ) then role - 'personId' else role end order by position), '[]'::jsonb) into next_roles
  from jsonb_array_elements(p_group.roles) with ordinality as offices(role, position);
  if next_roles is distinct from p_group.roles then
    update public.groups g set roles = next_roles, executive_revision = g.executive_revision + 1
    where g.id = p_group.id;
    p_group.roles := next_roles;
  end if;

  select * into election from tz_private.council_elections e
  where e.group_id = p_group.id and e.closed_at is null and e.closes_at <= settled_at;
  if not found then return; end if;
  same_mandate := p_group.model = 'presidential' and
    tz_private.group_leader_id(p_group.model, p_group.roles) is not distinct from election.president_id and
    coalesce(p_group.leadership_started_at, p_group.created_at) = election.mandate_started_at;

  update tz_private.council_nominees n set outcome = case
    when not same_mandate
      or not tz_private.is_group_member(p_group.id, n.member_id)
      or not exists (select 1 from jsonb_array_elements(p_group.roles) r
        where r ->> 'id' = n.role_id::text and r ->> 'kind' = 'minister') then 'unavailable'
    when n.yes_count > n.no_count then 'approved'
    else 'rejected'
  end
  where n.election_id = election.id;

  if same_mandate then
    select coalesce(jsonb_agg(case
      when n.outcome = 'approved' then role || jsonb_build_object('personId', n.member_id)
      when n.outcome = 'rejected' then role - 'personId'
      else role end order by position), '[]'::jsonb) into next_roles
    from jsonb_array_elements(p_group.roles) with ordinality as offices(role, position)
    left join tz_private.council_nominees n on n.election_id = election.id and n.role_id::text = role ->> 'id';
    if next_roles is distinct from p_group.roles then
      update public.groups g set roles = next_roles, executive_revision = g.executive_revision + 1 where g.id = p_group.id;
    end if;

    delete from tz_private.council_terms t using tz_private.council_nominees n
    where t.group_id = p_group.id and t.role_id = n.role_id and n.election_id = election.id and n.outcome = 'rejected';
    insert into tz_private.council_terms (group_id, role_id, member_id, election_id, ends_at)
    select p_group.id, n.role_id, n.member_id, election.id, settled_at + interval '1 year'
    from tz_private.council_nominees n where n.election_id = election.id and n.outcome = 'approved'
    on conflict (group_id, role_id) do update set
      member_id = excluded.member_id, election_id = excluded.election_id, ends_at = excluded.ends_at;
  end if;

  update tz_private.council_elections set closed_at = settled_at where id = election.id;
end;
$$;

create function public.tz_nominate_zanza_council(p_group_id uuid, p_nominees jsonb, p_duration_minutes integer)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  target public.groups;
  ballot_id uuid;
  nomination record;
  office jsonb;
  nominee_count integer;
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

create function public.tz_vote_zanza_council(p_group_id uuid, p_nominee_id uuid, p_approved boolean)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  election tz_private.council_elections;
begin
  perform tz_private.lock_election_group(p_group_id, actor_id);
  select e.* into election from tz_private.council_nominees n
  join tz_private.council_elections e on e.id = n.election_id
  where n.id = p_nominee_id and e.group_id = p_group_id and e.closed_at is null;
  if not found or election.closes_at <= clock_timestamp() or p_approved is null then
    raise exception 'O prazo desta votação terminou ou a opção é inválida.' using errcode = '22023';
  end if;
  update tz_private.council_voters v set voted_in = array_append(v.voted_in, p_nominee_id)
  where v.election_id = election.id and v.user_id = actor_id and not (p_nominee_id = any(v.voted_in));
  if not found then
    if exists (select 1 from tz_private.council_voters v where v.election_id = election.id and v.user_id = actor_id) then
      raise exception 'O teu voto neste nome já foi registado.' using errcode = '22023';
    end if;
    raise exception 'O teu perfil não pertence ao eleitorado desta votação.' using errcode = '42501';
  end if;
  update tz_private.council_nominees n set yes_count = n.yes_count + p_approved::integer,
    no_count = n.no_count + (not p_approved)::integer where n.id = p_nominee_id;
end;
$$;

create function public.tz_group_zanza_council(p_group_id uuid)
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

create function tz_private.advance_due_councils()
returns void language plpgsql set search_path = ''
as $$
declare target public.groups;
begin
  for target in select g.* from public.groups g where not g.archived and (
    g.id in (select e.group_id from tz_private.council_elections e where e.closed_at is null and e.closes_at <= clock_timestamp())
    or g.id in (select t.group_id from tz_private.council_terms t where t.ends_at <= clock_timestamp())
  ) order by g.id limit 100 for update of g skip locked loop
    perform tz_private.advance_zanza_council(target);
  end loop;
end;
$$;

revoke all on function tz_private.council_term_is_current(public.groups, jsonb),
  tz_private.advance_zanza_council(public.groups), tz_private.advance_due_councils()
from public, anon, authenticated, service_role;
revoke all on function public.tz_group_zanza_council(uuid), public.tz_nominate_zanza_council(uuid, jsonb, integer),
  public.tz_vote_zanza_council(uuid, uuid, boolean) from public, anon, authenticated, service_role;
grant execute on function public.tz_group_zanza_council(uuid), public.tz_nominate_zanza_council(uuid, jsonb, integer),
  public.tz_vote_zanza_council(uuid, uuid, boolean) to authenticated;

do $$
begin
  if to_regprocedure('cron.schedule(text,text,text)') is not null then
    perform cron.schedule('tz-close-council-elections', '* * * * *', 'select tz_private.advance_due_councils()');
  end if;
end;
$$;

create or replace function public.tz_update_group_executive(
  p_group_id uuid, p_roles jsonb, p_expected_revision integer, p_delegate_id uuid default null
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  admin boolean := tz_private.is_platform_admin(actor_id);
  target public.groups;
  leader_id uuid;
  current_leader_role jsonb;
  leader_kind text;
  office_kind text;
  leader_present boolean := false;
  next_roles jsonb := '[]'::jsonb;
  role_item jsonb;
  role_id uuid;
  role_title text;
  role_kind text;
  holder_id uuid;
  parent_id uuid;
  next_revision integer;
begin
  select * into target from public.groups g where g.id = p_group_id for update;
  if not found or target.archived or target.model = 'assembly' then
    raise exception 'O teu perfil só pode consultar o executivo.' using errcode = '42501';
  end if;
  leader_id := tz_private.group_leader_id(target.model, target.roles);
  if not admin and not (tz_private.is_group_member(p_group_id, actor_id) and coalesce(leader_id = actor_id, false)) then
    raise exception 'O teu perfil só pode consultar o executivo.' using errcode = '42501';
  end if;
  if p_expected_revision is distinct from target.executive_revision then
    raise exception 'O executivo foi alterado entretanto. Volta a abrir a edição.' using errcode = '40001';
  end if;
  if jsonb_typeof(p_roles) is distinct from 'array' then
    raise exception 'Revê os cargos do executivo.' using errcode = '22023';
  end if;
  if p_delegate_id is distinct from target.delegate_id and (leader_id is distinct from actor_id
    or not tz_private.is_group_member(p_group_id, actor_id)) then
    raise exception 'Só o titular do cargo pode nomear ou substituir quem o representa.' using errcode = '42501';
  end if;
  if p_delegate_id is not null and (p_delegate_id = leader_id
    or not tz_private.is_group_member(p_group_id, p_delegate_id)) then
    raise exception 'Escolhe outro membro do grupo para a delegação.' using errcode = '22023';
  end if;

  leader_kind := case when target.model = 'presidential' then 'president' else 'king' end;
  office_kind := case when target.model = 'presidential' then 'minister' else 'councilor' end;
  select value into current_leader_role from jsonb_array_elements(target.roles) where value ->> 'kind' = leader_kind;
  for role_item in select value from jsonb_array_elements(p_roles)
  loop
    role_id := (role_item ->> 'id')::uuid;
    role_title := btrim(role_item ->> 'title');
    role_kind := role_item ->> 'kind';
    holder_id := (role_item ->> 'personId')::uuid;
    parent_id := (role_item ->> 'parentRoleId')::uuid;
    if role_id is null or jsonb_typeof(role_item -> 'title') is distinct from 'string' or role_title !~ '[^[:space:]]'
      or length(role_title) > 260 or role_kind is null or role_kind not in (leader_kind, office_kind)
      or exists (select 1 from jsonb_array_elements(next_roles) office where office ->> 'id' = role_id::text) then
      raise exception 'Revê os cargos do executivo.' using errcode = '22023';
    end if;

    if role_kind = leader_kind then
      if leader_present or role_id::text is distinct from current_leader_role ->> 'id'
        or holder_id is distinct from leader_id or role_title is distinct from current_leader_role ->> 'title'
        or parent_id is not null then
        raise exception 'O cargo principal é definido por eleição.' using errcode = '22023';
      end if;
      leader_present := true;
    else
      if target.model = 'presidential' and holder_id is distinct from (
        select (existing ->> 'personId')::uuid from jsonb_array_elements(target.roles) existing
        where existing ->> 'id' = role_id::text and existing ->> 'kind' = 'minister'
      ) then
        raise exception 'As nomeações dos ministérios vão a voto no Conselho Zanza.' using errcode = '42501';
      end if;
      if holder_id is not null and not tz_private.is_group_member(p_group_id, holder_id) then
        raise exception 'Escolhe um membro do grupo para ocupar o cargo.' using errcode = '22023';
      end if;
      -- Parents precede their children in the executive list so links form a tree.
      if parent_id is not null and (target.model <> 'presidential' or not exists (
        select 1 from jsonb_array_elements(next_roles) office
        where office ->> 'id' = parent_id::text and office ->> 'kind' = office_kind
      )) then
        raise exception 'Escolhe um ministério válido para supervisionar este cargo.' using errcode = '22023';
      end if;
    end if;

    next_roles := next_roles || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
      'id', role_id, 'title', role_title, 'kind', role_kind, 'personId', holder_id, 'parentRoleId', parent_id
    )));
  end loop;
  if not leader_present then
    raise exception 'O cargo principal é definido por eleição.' using errcode = '22023';
  end if;

  next_revision := target.executive_revision;
  if next_roles is distinct from target.roles or p_delegate_id is distinct from target.delegate_id then
    next_revision := next_revision + 1;
    update public.groups g set roles = next_roles, executive_revision = next_revision, delegate_id = p_delegate_id
    where g.id = p_group_id;
  end if;
  return jsonb_build_object('groupId', p_group_id, 'executiveRevision', next_revision);
exception
  when invalid_text_representation then
    raise exception 'Revê os cargos do executivo.' using errcode = '22023';
end;
$$;

notify pgrst, 'reload schema';
commit;
