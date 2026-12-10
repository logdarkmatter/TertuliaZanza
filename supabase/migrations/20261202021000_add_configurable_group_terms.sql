begin;

alter table public.groups add column term_months integer not null default 12 check (term_months between 1 and 12),
  add column royal_term_started_at timestamptz;
alter table tz_private.group_motions add column renewed_election_at timestamptz;

create function tz_private.read_group_term_months(p_value jsonb)
returns integer language plpgsql immutable set search_path = ''
as $$
begin
  if p_value is null then return 12; end if;
  if jsonb_typeof(p_value) <> 'number' or (p_value #>> '{}') !~ '^([1-9]|1[0-2])$' then
    raise exception 'Escolhe uma duração entre 1 e 12 meses.' using errcode = '22023';
  end if;
  return (p_value #>> '{}')::integer;
end;
$$;

create function tz_private.group_term_start(p_group public.groups)
returns timestamptz language sql stable set search_path = ''
as $$
  select case p_group.model
    when 'presidential' then tz_private.presidential_term_start(p_group)
    when 'monarchy' then case when tz_private.group_leader_id(p_group.model, p_group.roles) is not null
      then coalesce(p_group.royal_term_started_at, p_group.leadership_started_at, p_group.created_at) end
  end;
$$;

create function tz_private.group_term_end(p_started_at timestamptz, p_months integer)
returns timestamptz language sql immutable strict set search_path = ''
as $$
  select ((p_started_at at time zone 'Europe/Lisbon') + make_interval(months => p_months)) at time zone 'Europe/Lisbon';
$$;

-- Preserve the deadline that applied when each confidence motion was decided.
create function tz_private.store_confidence_deadline()
returns trigger language plpgsql set search_path = ''
as $$
begin
  select tz_private.group_term_end(new.closed_at, g.term_months) into new.renewed_election_at
  from public.groups g where g.id = new.group_id;
  return new;
end;
$$;

create trigger store_confidence_deadline before update of effect on tz_private.group_motions
for each row when (new.effect = 'renewed' and old.effect is distinct from new.effect)
execute function tz_private.store_confidence_deadline();

-- Pending proposals follow the current schedule. Open ballots retain their existing dates.
update tz_private.group_elections e
set regular_mandate_started_at = coalesce(g.leadership_started_at, g.created_at)
from public.groups g
where g.id = e.group_id and g.model = 'monarchy' and e.purpose = 'leadership'
  and e.from_model = 'monarchy' and e.status = 'pending'
  and tz_private.group_leader_id(g.model, g.roles) is not null;

create function public.tz_update_group_term_months(p_group_id uuid, p_term_months integer)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  target public.groups;
begin
  target := tz_private.lock_election_group(p_group_id, actor_id);
  if target.model not in ('presidential', 'monarchy')
    or tz_private.group_leader_id(target.model, target.roles) is distinct from actor_id then
    raise exception 'Só o presidente ou o rei em funções pode alterar a duração.' using errcode = '42501';
  end if;
  if p_term_months is null or p_term_months not between 1 and 12 then
    raise exception 'Escolhe uma duração entre 1 e 12 meses.' using errcode = '22023';
  end if;
  update public.groups g set term_months = p_term_months where g.id = p_group_id and g.term_months <> p_term_months;
end;
$$;

revoke all on function tz_private.read_group_term_months(jsonb), tz_private.group_term_start(public.groups),
  tz_private.group_term_end(timestamptz, integer), tz_private.store_confidence_deadline(),
  public.tz_update_group_term_months(uuid, integer) from public, anon, authenticated, service_role;
grant execute on function public.tz_update_group_term_months(uuid, integer) to authenticated;

create or replace function public.tz_create_group(p_group_id uuid, p_input jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  actor_name text;
  group_name text := btrim(p_input ->> 'name');
  group_description text := coalesce(btrim(p_input ->> 'description'), '');
  group_visibility text := p_input ->> 'visibility';
  group_model text := p_input ->> 'model';
  group_photo text := p_input ->> 'photo';
  group_flag text := p_input ->> 'flag';
  group_anthem text := p_input ->> 'anthem';
  group_code text;
  term_months integer := 12;
  initial_offices jsonb := coalesce(p_input -> 'offices', '[]'::jsonb);
  office jsonb;
  office_name text;
  group_roles jsonb := '[]'::jsonb;
  group_rules jsonb;
  attempt integer;
begin
  if p_group_id is null or jsonb_typeof(p_input) is distinct from 'object'
    or jsonb_typeof(p_input -> 'name') is distinct from 'string' or group_name !~ '[^[:space:]]' or length(group_name) > 64
    or coalesce(jsonb_typeof(p_input -> 'description'), 'null') not in ('string', 'null') or length(group_description) > 360
    or group_visibility is null or group_visibility not in ('public', 'private')
    or group_model is null or group_model not in ('assembly', 'monarchy', 'presidential')
    or jsonb_typeof(initial_offices) <> 'array' then
    raise exception 'Revê o nome, a descrição, a visibilidade e a governação do grupo.' using errcode = '22023';
  end if;
  perform tz_private.validate_identity(group_photo, group_flag, group_anthem);
  select p.display_name into actor_name from public.profiles p where p.id = actor_id;
  group_rules := tz_private.initial_group_rules(p_input, actor_id, actor_name);

  if group_model <> 'assembly' then
    term_months := tz_private.read_group_term_months(p_input -> 'termMonths');
    group_roles := jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'personId', actor_id,
      'kind', case when group_model = 'presidential' then 'president' else 'king' end,
      'title', case when group_model = 'presidential' then 'Presidente' else 'Rei' end));
    for office in select value from jsonb_array_elements(initial_offices)
    loop
      if jsonb_typeof(office) <> 'string' then
        raise exception 'Escreve um nome válido para cada cargo.' using errcode = '22023';
      end if;
      office_name := btrim(office #>> '{}');
      if length(office_name) > 240 then
        raise exception 'Os nomes dos cargos podem ter até 240 caracteres.' using errcode = '22023';
      end if;
      if office_name ~ '[^[:space:]]' then
        group_roles := group_roles || jsonb_build_array(jsonb_build_object('id', gen_random_uuid(),
          'kind', case when group_model = 'presidential' then 'minister' else 'councilor' end,
          'title', (case when group_model = 'presidential' then 'Ministro' else 'Conselheiro' end) || ' · ' || office_name));
      end if;
    end loop;
  end if;

  for attempt in 1..5 loop
    group_code := upper(left(replace(gen_random_uuid()::text, '-', ''), 16));
    insert into public.groups (id, code, created_by, name, description, visibility, model, photo, flag, anthem, roles, rules, term_months)
      values (p_group_id, group_code, actor_id, group_name, group_description, group_visibility, group_model,
        group_photo, group_flag, group_anthem, group_roles, group_rules, term_months)
      on conflict do nothing;
    if found then
      insert into public.group_members (group_id, user_id) values (p_group_id, actor_id);
      return jsonb_build_object('groupId', p_group_id, 'status', 'joined');
    end if;
    if exists (select 1 from public.groups g where g.id = p_group_id and g.created_by = actor_id) then
      return jsonb_build_object('groupId', p_group_id, 'status', 'joined');
    end if;
  end loop;
  raise exception 'Não foi possível criar o grupo. Tenta novamente.' using errcode = '22023';
end;
$$;

create or replace function tz_private.validate_presidential_draft(p_input jsonb, actor_id uuid)
returns text
language plpgsql stable set search_path = ''
as $$
declare
  group_name text := btrim(p_input ->> 'name');
  actor_name text;
  office jsonb;
begin
  if jsonb_typeof(p_input) is distinct from 'object'
    or p_input ->> 'model' is distinct from 'presidential'
    or jsonb_typeof(p_input -> 'name') is distinct from 'string'
    or group_name !~ '[^[:space:]]' or length(group_name) > 64
    or coalesce(jsonb_typeof(p_input -> 'description'), 'null') not in ('string', 'null')
    or length(btrim(p_input ->> 'description')) > 360
    or coalesce(p_input ->> 'visibility', '') not in ('private', 'public')
    or jsonb_typeof(coalesce(p_input -> 'offices', '[]'::jsonb)) <> 'array' then
    raise exception 'Revê os dados do grupo presidencial.' using errcode = '22023';
  end if;
  perform tz_private.read_group_term_months(p_input -> 'termMonths');
  perform tz_private.validate_identity(p_input ->> 'photo', p_input ->> 'flag', p_input ->> 'anthem');
  select display_name into actor_name from public.profiles where id = actor_id;
  perform tz_private.initial_group_rules(p_input, actor_id, actor_name);
  for office in select value from jsonb_array_elements(coalesce(p_input -> 'offices', '[]'::jsonb))
  loop
    if jsonb_typeof(office) <> 'string' or length(btrim(office #>> '{}')) > 240 then
      raise exception 'Escreve um nome válido para cada cargo.' using errcode = '22023';
    end if;
  end loop;
  return group_name;
end;
$$;

create or replace function public.tz_group_workspace()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  admin boolean := tz_private.is_platform_admin(actor_id);
  workspace jsonb;
begin
  with visible_groups as (
    select g.*, own.user_id is not null as is_member, application.id as own_request_id
    from public.groups g
    left join public.group_members own on own.group_id = g.id and own.user_id = actor_id
    left join lateral (
      select r.id, r.status
      from public.group_admission_requests r
      where r.group_id = g.id and r.applicant_id = actor_id
      order by r.requested_at desc, r.id desc
      limit 1
    ) application on g.visibility = 'private' and not g.archived and application.status in ('pending', 'rejected')
    where admin or (not g.archived and (own.user_id is not null or g.visibility = 'public' or application.id is not null))
  )
  select jsonb_build_object(
    'isAdmin', admin,
    'people', (
      select jsonb_agg(tz_private.profile_identity(person.user_id) order by person.user_id)
      from (
        select actor_id as user_id
        union
        select m.user_id from visible_groups g
        join public.group_members m on m.group_id = g.id where g.is_member or admin
      ) person
    ),
    'groups', coalesce((
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'id', g.id,
        'name', g.name,
        'description', g.description,
        'visibility', g.visibility,
        'model', g.model,
        'termMonths', case when g.model <> 'assembly' then g.term_months end,
        'cover', g.cover,
        'location', g.location,
        'createdAt', g.created_at,
        'archived', g.archived,
        'memberCount', (select count(*) from public.group_members m where m.group_id = g.id),
        'members', case when g.is_member or admin then coalesce((
          select jsonb_agg(tz_private.profile_identity(m.user_id) order by m.joined_at, m.user_id)
          from public.group_members m where m.group_id = g.id
        ), '[]'::jsonb) else '[]'::jsonb end,
        'roles', case when g.is_member or admin then g.roles else '[]'::jsonb end,
        'executiveRevision', case when g.is_member or admin then g.executive_revision end,
        'governance', case when g.is_member or admin then jsonb_build_object(
          'mandateId', g.id, 'executiveStartedAt', g.created_at, 'delegateId', g.delegate_id,
          'elections', '[]'::jsonb, 'history', '[]'::jsonb
        ) end,
        'code', case when g.is_member and not g.archived then g.code end,
        'photo', case when g.is_member and not g.archived then g.photo end,
        'flag', case when g.is_member and not g.archived then g.flag end,
        'anthem', case when g.is_member and not g.archived then g.anthem end,
        'rules', case when g.is_member and not g.archived then g.rules end,
        'admissionRequests', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', request.id,
            'applicant', tz_private.profile_identity(request.applicant_id),
            'requestedAt', request.requested_at,
            'status', request.status,
            'resolvedAt', request.resolved_at,
            'resolvedById', case when g.is_member then request.resolved_by_id end,
            'votes', case when g.is_member then coalesce((
              select jsonb_object_agg(vote.voter_id, vote.response)
              from public.group_admission_votes vote
              where vote.request_id = request.id
            ), '{}'::jsonb) else '{}'::jsonb end
          ) order by request.requested_at desc, request.id desc)
          from public.group_admission_requests request
          where request.group_id = g.id and ((g.is_member and not g.archived)
            or (g.own_request_id is not null and request.applicant_id = actor_id))
        ), '[]'::jsonb)
      )) order by g.created_at desc, g.id) from visible_groups g
    ), '[]'::jsonb)
  ) into workspace;
  return workspace;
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
  term_start timestamptz;
begin
  select * into election from tz_private.group_elections e
  where e.group_id = p_group.id and e.status in ('pending', 'open');
  if not found or p_group.archived then return; end if;

  if election.regular_mandate_started_at is not null and p_group.model = 'presidential' and exists (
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
      term_start := tz_private.group_term_start(p_group);
      if election.origin_motion_id is null and tz_private.group_term_end(term_start, p_group.term_months) > opened then return; end if;
      if p_group.model = 'presidential' then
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
        tz_private.group_term_start(p_group) <= election.opened_at)), false);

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
    royal_term_started_at = case when next_model = 'monarchy' then settled_at end,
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
    if tz_private.group_leader_id(target.model, target.roles) is not null then
      regular_mandate_start := coalesce(target.leadership_started_at, target.created_at);
    end if;
    if target.model = 'presidential' then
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
      'regularPresidential', case when e.regular_mandate_started_at is not null and e.from_model = 'presidential' then true end,
      'regularRoyal', case when e.regular_mandate_started_at is not null and e.from_model = 'monarchy' then true end,
      'options', (select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', o.id, 'label', o.label, 'personId', o.candidate_id)) order by o.position)
        from tz_private.election_options o where o.election_id = e.id)
    )) as question
    from tz_private.group_elections e where e.group_id = p_group_id
  )
  select jsonb_strip_nulls(jsonb_build_object(
    'executiveRevision', g.executive_revision,
    'presidentialRoster', g.model = 'presidential',
    'termMonths', case when g.model <> 'assembly' then g.term_months end,
    'termStartedAt', term.started_at,
    'regularElectionAt', tz_private.group_term_end(term.started_at, g.term_months),
    'presidentialTermStartedAt', case when g.model = 'presidential' then term.started_at end,
    'presidentialElectionAt', case when g.model = 'presidential' then tz_private.group_term_end(term.started_at, g.term_months) end,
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
  cross join lateral (select tz_private.group_term_start(g) as started_at) term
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
      e.status = 'pending' and e.purpose = 'leadership' and e.from_model in ('presidential', 'monarchy') and
      (tz_private.group_leader_id(g.model, g.roles) is null or
        tz_private.group_term_end(tz_private.group_term_start(g), g.term_months) <= statement_timestamp()) and
      exists (select 1 from tz_private.election_support(g.id, e.id) counts
        where counts.member_count > 0 and counts.support_count::bigint * 4 >= counts.member_count::bigint * 3) and
      (g.model <> 'presidential' or exists (select 1 from public.group_members m where m.group_id = g.id
        and m.user_id is distinct from tz_private.last_president_for_election(g)
        and m.user_id is distinct from g.presidential_term_holder_id))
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
    royal_term_started_at = case when target.model = 'monarchy' then tz_private.group_term_start(target) end,
    presidential_term_holder_id = case when target.model = 'presidential'
      then coalesce(target.presidential_term_holder_id, actor_id) end,
    executive_revision = g.executive_revision + 1 where g.id = target.id;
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
      then tz_private.group_term_end(tz_private.group_term_start(g), g.term_months) end,
    'nextElectionYear', tz_private.current_presidential_election_year(g),
    'requiredPresence', quorum.votes,
    'requiredVotes', quorum.votes,
    'motions', coalesce((
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'id', m.id, 'kind', m.kind, 'officeId', m.office_id, 'officeTitle', m.office_title, 'subjectName', m.subject_name,
        'reason', m.reason, 'status', m.status, 'closesAt', m.closes_at, 'closedAt', m.closed_at, 'effect', m.effect,
        'nextElectionYear', m.next_election_year,
        'nextElectionAt', case when m.effect = 'renewed' then coalesce(m.renewed_election_at, tz_private.group_term_end(m.closed_at, 12)) end,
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

create function public.tz_official_notifications_with_term_settings()
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  existing_notices jsonb := public.tz_official_notifications_with_admissions();
  target public.groups;
  leadership_deadline timestamptz;
  council_deadline timestamptz;
  checked_at timestamptz := statement_timestamp();
begin
  -- Cron settles rounds as usual. The bell can also settle a member's overdue rounds.
  for target in
    select g.* from public.group_members member
    join public.groups g on g.id = member.group_id and not g.archived
    where member.user_id = actor_id and (
      exists (select 1 from tz_private.group_elections e
        where e.group_id = g.id and e.purpose = 'leadership' and e.from_model in ('presidential', 'monarchy') and (
          (e.status = 'open' and e.closes_at <= checked_at) or (
            e.status = 'pending' and (tz_private.group_leader_id(g.model, g.roles) is null or
              tz_private.group_term_end(tz_private.group_term_start(g), g.term_months) <= checked_at)
            and exists (select 1 from tz_private.election_support(g.id, e.id) counts
              where counts.member_count > 0 and counts.support_count::bigint * 4 >= counts.member_count::bigint * 3)
          )
        )
      ) or exists (select 1 from tz_private.council_elections e
        where e.group_id = g.id and e.closed_at is null and e.closes_at <= checked_at)
    )
    order by g.id limit 100 for update of g skip locked
  loop
    select e.closes_at into leadership_deadline from tz_private.group_elections e
    where e.group_id = target.id and e.purpose = 'leadership' and e.from_model in ('presidential', 'monarchy') and e.status = 'open';
    select e.closes_at into council_deadline from tz_private.council_elections e
    where e.group_id = target.id and e.closed_at is null and e.closes_at <= checked_at;

    if council_deadline is not null and (leadership_deadline is null or council_deadline <= leadership_deadline) then
      perform tz_private.advance_zanza_council(target);
      select * into target from public.groups g where g.id = target.id;
      council_deadline := null;
    end if;
    if exists (select 1 from tz_private.group_elections e
      where e.group_id = target.id and e.purpose = 'leadership' and e.from_model in ('presidential', 'monarchy') and e.status in ('pending', 'open')) then
      perform tz_private.advance_group_election(target);
    end if;
    if council_deadline is not null then
      select * into target from public.groups g where g.id = target.id;
      perform tz_private.advance_zanza_council(target);
    end if;
  end loop;

  return coalesce((
    with members as (
      select g as group_record, g.id, g.name, member.joined_at
      from public.group_members member
      join public.groups g on g.id = member.group_id and not g.archived
      where member.user_id = actor_id
    ), term_notices as (
      select member.id as group_id, member.name as group_name, extract(epoch from term.started_at)::text ||
        case when (member.group_record).term_months = 12 then '' else ':' || (member.group_record).term_months end as content_id,
        case when (member.group_record).model = 'monarchy' then 'royal-term' else 'presidential-term' end as target_id,
        case when (member.group_record).model = 'monarchy' then 'royal-term-ending' else 'presidential-term-ending' end as kind,
        'Termina a ' || to_char(dates.ends_at at time zone 'Europe/Lisbon', 'DD/MM/YYYY') as title,
        greatest(reminder.starts_at, member.joined_at) as published_at
      from members member
      cross join lateral (select tz_private.group_term_start(member.group_record) as started_at) term
      cross join lateral (select tz_private.group_term_end(term.started_at, (member.group_record).term_months) as ends_at) dates
      cross join lateral (select greatest(term.started_at,
        ((dates.ends_at at time zone 'Europe/Lisbon') - interval '30 days') at time zone 'Europe/Lisbon') as starts_at) reminder
      where checked_at >= reminder.starts_at and checked_at < dates.ends_at
    ), leadership_notices as (
      select member.id, member.name, election.id::text, null::text,
        (case when election.from_model = 'monarchy' then 'royal-election-' else 'presidential-election-' end) ||
          case when election.status = 'open' then 'open' else 'result' end,
        case when election.status = 'applied' then coalesce(winner.label, 'Titular eleito')
          when election.status = 'rejected' then 'Sem novo titular'
          when election.from_model = 'monarchy' then 'Eleição para rei'
          when election.regular_mandate_started_at is not null then 'Eleição presidencial regular'
          else 'Eleição presidencial' end,
        coalesce(election.closed_at, election.opened_at)
      from members member
      join tz_private.group_elections election on election.group_id = member.id
        and election.purpose = 'leadership' and election.from_model in ('presidential', 'monarchy')
      left join tz_private.election_options winner on winner.election_id = election.id and winner.id = election.winner_id
      where (election.status = 'open' and election.closes_at > checked_at and exists (
        select 1 from tz_private.election_voters voter where voter.election_id = election.id and voter.user_id = actor_id
      )) or election.closed_at >= member.joined_at
    ), council_notices as (
      select member.id, member.name, election.id::text, null::text,
        case when election.closed_at is null then 'council-election-open' else 'council-election-result' end,
        case when election.closed_at is null then 'Votações individuais' else 'Resultados dos titulares' end,
        coalesce(election.closed_at, greatest(election.opened_at, member.joined_at))
      from members member
      join tz_private.council_elections election on election.group_id = member.id
      where (election.closed_at is null and election.closes_at > checked_at
        and (member.group_record).model = 'presidential'
        and election.president_id = tz_private.group_leader_id('presidential', (member.group_record).roles)
        and election.mandate_started_at = coalesce((member.group_record).leadership_started_at, (member.group_record).created_at)
        and exists (
          select 1 from tz_private.council_voters voter where voter.election_id = election.id and voter.user_id = actor_id
        )
      ) or election.closed_at >= member.joined_at
    ), group_notices as (
      select * from term_notices
      union all select * from leadership_notices
      union all select * from council_notices
    ), notices as (
      select existing.notice, (existing.notice ->> 'publishedAt')::timestamptz as published_at, existing.notice ->> 'contentId' as content_id
      from jsonb_array_elements(existing_notices) existing(notice)
      union all
      select jsonb_strip_nulls(jsonb_build_object(
        'groupId', group_id, 'groupName', group_name, 'kind', kind, 'contentId', content_id,
        'targetId', target_id, 'title', title, 'publishedAt', published_at
      )), published_at, content_id
      from group_notices
    )
    select jsonb_agg(notice order by published_at desc, content_id, notice ->> 'kind')
    from (select * from notices order by published_at desc, content_id, notice ->> 'kind' limit 100) recent
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.tz_official_notifications_with_term_settings() from public, anon, authenticated, service_role;
grant execute on function public.tz_official_notifications_with_term_settings() to authenticated;

notify pgrst, 'reload schema';
commit;
