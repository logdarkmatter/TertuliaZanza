begin;

-- Keep filled seats from older groups, with an election reference only for the current presidency.
alter table tz_private.council_terms alter column election_id drop not null;

delete from tz_private.council_terms t
where not exists (
  select 1 from public.groups g cross join lateral jsonb_array_elements(g.roles) role
  where g.id = t.group_id and g.model = 'presidential' and role ->> 'kind' = 'minister'
    and role ->> 'id' = t.role_id::text and role ->> 'personId' = t.member_id::text
);

insert into tz_private.council_terms (group_id, role_id, member_id, election_id, ends_at)
select g.id, (role ->> 'id')::uuid, (role ->> 'personId')::uuid, e.id,
  coalesce(tz_private.group_term_end(tz_private.group_term_start(g), g.term_months), statement_timestamp())
from public.groups g
cross join lateral jsonb_array_elements(g.roles) role
left join tz_private.council_terms t on t.group_id = g.id and t.role_id::text = role ->> 'id'
  and t.member_id::text = role ->> 'personId'
left join tz_private.council_elections e on e.id = t.election_id
  and e.mandate_started_at = coalesce(g.leadership_started_at, g.created_at)
  and e.president_id = tz_private.group_leader_id(g.model, g.roles)
where g.model = 'presidential' and role ->> 'kind' = 'minister' and role ->> 'personId' is not null
on conflict (group_id, role_id) do update set election_id = excluded.election_id, ends_at = excluded.ends_at;

create function tz_private.council_office_is_in_term(p_group public.groups, p_role jsonb)
returns boolean language sql stable set search_path = ''
as $$
  select exists (
    select 1 from tz_private.council_terms t where t.group_id = p_group.id and t.role_id::text = p_role ->> 'id'
      and t.member_id::text = p_role ->> 'personId' and t.ends_at > statement_timestamp()
  );
$$;

create or replace function tz_private.council_term_is_current(p_group public.groups, p_role jsonb)
returns boolean language sql stable set search_path = ''
as $$
  select exists (
    select 1 from tz_private.council_terms t where t.group_id = p_group.id and t.role_id::text = p_role ->> 'id'
      and t.member_id::text = p_role ->> 'personId' and t.ends_at > statement_timestamp() and t.election_id is not null
  );
$$;

-- The outgoing executive is snapshotted by the election and dismissal workflows before this update.
create function tz_private.align_council_with_presidency()
returns trigger language plpgsql set search_path = ''
as $$
declare
  council_end timestamptz;
  changed_at timestamptz := clock_timestamp();
begin
  if old.model <> 'presidential' then return new; end if;
  if new.model <> 'presidential' then
    delete from tz_private.council_terms where group_id = old.id;
    return new;
  end if;
  if new.leadership_started_at is distinct from old.leadership_started_at and (
    tz_private.group_leader_id(new.model, new.roles) is null or
    new.presidential_term_started_at is distinct from tz_private.group_term_start(old)
  ) then
    delete from tz_private.council_terms where group_id = old.id;
    select coalesce(jsonb_agg(case when role ->> 'kind' = 'minister' then role - 'personId' else role end
      order by position), '[]'::jsonb) into new.roles from jsonb_array_elements(new.roles) with ordinality as offices(role, position);
  elsif new.term_months is distinct from old.term_months
      or new.presidential_term_started_at is distinct from old.presidential_term_started_at then
    council_end := tz_private.group_term_end(tz_private.group_term_start(new), new.term_months);
    if council_end is not null then
      update tz_private.council_terms t set ends_at = council_end
      where t.group_id = new.id and t.ends_at > changed_at;
    end if;
  end if;
  return new;
end;
$$;

create trigger align_council_with_presidency before update of model, leadership_started_at, presidential_term_started_at, term_months on public.groups
for each row execute function tz_private.align_council_with_presidency();

create function public.tz_can_read_shared_avatar(p_path text)
returns boolean language plpgsql stable security definer set search_path = ''
as $$
declare
  viewer uuid := auth.uid();
  profile_id uuid;
begin
  if viewer is null or p_path is null or
    p_path !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/avatar$' then return false; end if;
  profile_id := split_part(p_path, '/', 1)::uuid;
  return exists (
    select 1 from public.group_members own
    join public.groups g on g.id = own.group_id and not g.archived
    where own.user_id = viewer and (
      exists (select 1 from public.group_members peer where peer.group_id = g.id and peer.user_id = profile_id)
      or exists (select 1 from public.group_admission_requests request where request.group_id = g.id and request.applicant_id = profile_id)
    )
  ) or (tz_private.is_platform_admin(viewer) and exists (
    select 1 from public.group_members peer where peer.user_id = profile_id
  ));
end;
$$;

revoke all on function tz_private.council_office_is_in_term(public.groups, jsonb),
  tz_private.align_council_with_presidency(), public.tz_can_read_shared_avatar(text)
from public, anon, authenticated, service_role;
grant execute on function public.tz_can_read_shared_avatar(text) to authenticated;

create policy tz_avatars_read_shared_groups on storage.objects
  for select to authenticated using (bucket_id = 'tz-avatars' and public.tz_can_read_shared_avatar(name));

create or replace function tz_private.advance_zanza_council(p_group public.groups)
returns void language plpgsql set search_path = ''
as $$
declare
  election tz_private.council_elections;
  settled_at timestamptz := clock_timestamp();
  next_roles jsonb;
  same_mandate boolean;
  council_end timestamptz := tz_private.group_term_end(tz_private.group_term_start(p_group), p_group.term_months);
  expired_at timestamptz;
begin
  if p_group.archived then return; end if;
  with expired as (
    delete from tz_private.council_terms where group_id = p_group.id and ends_at <= settled_at
    returning role_id, member_id, ends_at
  )
  select coalesce(jsonb_agg(case when exists (
    select 1 from expired t where t.role_id::text = role ->> 'id' and t.member_id::text = role ->> 'personId'
  ) then role - 'personId' else role end order by position), '[]'::jsonb),
    (select max(ends_at) from expired)
  into next_roles, expired_at
  from jsonb_array_elements(p_group.roles) with ordinality as offices(role, position);
  if next_roles is distinct from p_group.roles then
    insert into tz_private.group_handovers (group_id, snapshot, ended_at)
    values (p_group.id, jsonb_build_object(
      'model', p_group.model, 'roles', p_group.roles, 'delegateId', p_group.delegate_id,
      'startedAt', coalesce(p_group.leadership_started_at, p_group.created_at), 'endedAt', expired_at,
      'change', 'council-term-ended',
      'memberNames', (select jsonb_object_agg(p.id::text, p.display_name)
        from public.group_members m join public.profiles p on p.id = m.user_id where m.group_id = p_group.id)
    ), expired_at);
    update public.groups g set roles = next_roles, executive_revision = g.executive_revision + 1
    where g.id = p_group.id;
    p_group.roles := next_roles;
  end if;

  select * into election from tz_private.council_elections e
  where e.group_id = p_group.id and e.closed_at is null and e.closes_at <= settled_at;
  if not found then return; end if;
  same_mandate := p_group.model = 'presidential' and council_end is not null and election.closes_at <= council_end and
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

  if same_mandate and settled_at < council_end then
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
    select p_group.id, n.role_id, n.member_id, election.id, council_end
    from tz_private.council_nominees n where n.election_id = election.id and n.outcome = 'approved'
    on conflict (group_id, role_id) do update set
      member_id = excluded.member_id, election_id = excluded.election_id, ends_at = excluded.ends_at;
  end if;

  update tz_private.council_elections set closed_at = settled_at where id = election.id;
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
  if tz_private.group_term_end(tz_private.group_term_start(target), target.term_months) <= clock_timestamp() then
    raise exception 'O mandato presidencial terminou. A próxima proposta cabe à presidência do novo mandato.' using errcode = '22023';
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

create or replace function tz_private.can_manage_group_operations(p_group public.groups, p_actor_id uuid)
returns boolean language sql stable set search_path = ''
as $$
  select tz_private.can_manage_group(p_group, p_actor_id) or (
    tz_private.is_group_member(p_group.id, p_actor_id) and exists (
      select 1 from jsonb_array_elements(p_group.roles) as office
      where office ->> 'personId' = p_actor_id::text
        and office ->> 'kind' = case p_group.model when 'presidential' then 'minister' when 'monarchy' then 'councilor' end
        and (p_group.model <> 'presidential' or tz_private.council_office_is_in_term(p_group, office))
    )
  );
$$;

create or replace function tz_private.expulsion_council_members(p_group public.groups, p_member_id uuid)
returns uuid[] language sql stable set search_path = ''
as $$
  select coalesce(array_agg(distinct m.user_id order by m.user_id), '{}'::uuid[])
  from jsonb_array_elements(p_group.roles) r
  join public.group_members m on m.group_id = p_group.id and m.user_id::text = r ->> 'personId'
  where r ->> 'kind' = 'minister' and tz_private.council_office_is_in_term(p_group, r)
    and m.user_id is distinct from p_member_id
    and m.user_id is distinct from tz_private.group_leader_id(p_group.model, p_group.roles);
$$;

create or replace function tz_private.initial_council_nominee_count(p_group public.groups)
returns integer language sql stable set search_path = ''
as $$
  select least(4,
    (select count(*)::integer from jsonb_array_elements(p_group.roles) role
      where role ->> 'kind' = 'minister' and not tz_private.council_term_is_current(p_group, role)),
    (select count(*)::integer from public.group_members m where m.group_id = p_group.id
      and m.user_id is distinct from tz_private.group_leader_id(p_group.model, p_group.roles)))
  where p_group.model = 'presidential'
    and tz_private.group_term_end(tz_private.group_term_start(p_group), p_group.term_months) > statement_timestamp()
    and exists (
    select 1 from tz_private.group_elections e where e.group_id = p_group.id and e.purpose = 'leadership'
      and e.status = 'applied' and e.from_model = 'presidential' and e.closed_at = p_group.leadership_started_at
  ) and not exists (
    select 1 from tz_private.council_elections e where e.group_id = p_group.id and e.mandate_started_at = p_group.leadership_started_at
  );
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
    'canNominate', g.model = 'presidential' and coalesce(
      tz_private.group_leader_id(g.model, g.roles) = actor_id and dates.ends_at > statement_timestamp(), false),
    'termEndsAt', dates.ends_at,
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
  ) into result from public.groups g
  cross join lateral (select case when g.model = 'presidential'
    then tz_private.group_term_end(tz_private.group_term_start(g), g.term_months) end as ends_at) dates
  where g.id = p_group_id and not g.archived and tz_private.is_group_member(g.id, actor_id);
  if result is null then raise exception 'O Conselho Zanza está reservado aos membros do grupo.' using errcode = '42501'; end if;
  return result;
end;
$$;

notify pgrst, 'reload schema';
commit;
