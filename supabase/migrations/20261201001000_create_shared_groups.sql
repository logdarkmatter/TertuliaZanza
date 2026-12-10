create schema tz_private;
revoke all on schema tz_private from public, anon, authenticated;

create table public.groups (
  id uuid primary key,
  code text not null unique check (code ~ '^[0-9A-F]{16}$'),
  created_by uuid references public.profiles (id) on delete set null,
  name text not null check (length(name) between 1 and 64 and name ~ '[^[:space:]]'),
  description text not null default '' check (length(description) <= 360),
  visibility text not null check (visibility in ('public', 'private')),
  model text not null check (model in ('assembly', 'monarchy', 'presidential')),
  cover text not null default '/images/sunset-club.webp',
  location text,
  photo text,
  flag text,
  anthem text,
  created_at timestamptz not null default now(),
  archived boolean not null default false,
  roles jsonb not null default '[]'::jsonb check (jsonb_typeof(roles) = 'array'),
  rules jsonb,
  executive_revision integer not null default 0 check (executive_revision >= 0),
  delegate_id uuid references public.profiles (id) on delete set null
);

create table public.group_members (
  group_id uuid not null references public.groups (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (group_id, user_id)
);
create index group_members_user_idx on public.group_members (user_id, group_id);

create table public.group_admission_requests (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups (id) on delete cascade,
  applicant_id uuid not null references public.profiles (id) on delete cascade,
  requested_at timestamptz not null default now(),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  resolved_at timestamptz,
  resolved_by_id uuid references public.profiles (id) on delete set null,
  check ((status = 'pending') = (resolved_at is null))
);
create unique index group_admission_one_pending_idx
  on public.group_admission_requests (group_id, applicant_id) where status = 'pending';
create index group_admission_history_idx
  on public.group_admission_requests (group_id, applicant_id, requested_at desc, id desc);
create index group_admission_applicant_idx on public.group_admission_requests (applicant_id);

create table public.group_admission_votes (
  request_id uuid not null references public.group_admission_requests (id) on delete cascade,
  voter_id uuid not null references public.profiles (id) on delete cascade,
  response text not null check (response in ('yes', 'no')),
  primary key (request_id, voter_id)
);
create index group_admission_votes_voter_idx on public.group_admission_votes (voter_id);

create table public.platform_admins (
  user_id uuid primary key references public.profiles (id) on delete cascade
);

alter table public.groups enable row level security;
alter table public.group_members enable row level security;
alter table public.group_admission_requests enable row level security;
alter table public.group_admission_votes enable row level security;
alter table public.platform_admins enable row level security;

revoke all on table public.groups, public.group_members, public.group_admission_requests,
  public.group_admission_votes, public.platform_admins from public, anon, authenticated;

create function tz_private.require_actor()
returns uuid
language plpgsql stable set search_path = ''
as $$
declare
  actor_id uuid := auth.uid();
begin
  if actor_id is null or not exists (select 1 from public.profiles p where p.id = actor_id) then
    raise exception 'Inicia sessão para continuar.' using errcode = '42501';
  end if;
  return actor_id;
end;
$$;

create function tz_private.is_group_member(group_id uuid, user_id uuid)
returns boolean
language sql stable set search_path = ''
as $$
  select exists (select 1 from public.group_members m where m.group_id = $1 and m.user_id = $2);
$$;

create function tz_private.is_platform_admin(user_id uuid)
returns boolean
language sql stable set search_path = ''
as $$
  select exists (select 1 from public.platform_admins a where a.user_id = $1);
$$;

create function tz_private.group_leader_id(model text, roles jsonb)
returns uuid
language sql immutable set search_path = ''
as $$
  select (role ->> 'personId')::uuid
  from jsonb_array_elements($2) role
  where role ->> 'kind' = case $1 when 'presidential' then 'president' when 'monarchy' then 'king' end
  limit 1;
$$;

create function tz_private.profile_identity(profile_id uuid)
returns jsonb
language sql stable set search_path = ''
as $$
  select jsonb_build_object(
    'id', person.id,
    'name', person.display_name,
    'initials', upper(left(names.parts[1], 1) || case when cardinality(names.parts) > 1 then left(names.parts[cardinality(names.parts)], 1) else '' end),
    'color', '#d7e3ca'
  )
  from public.profiles person
  cross join lateral (select regexp_split_to_array(btrim(person.display_name), '[[:space:]]+') as parts) names
  where person.id = $1;
$$;

create function public.tz_group_workspace()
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
          where request.group_id = g.id and ((g.is_member and not g.archived) or request.id = g.own_request_id)
        ), '[]'::jsonb)
      )) order by g.created_at desc, g.id) from visible_groups g
    ), '[]'::jsonb)
  ) into workspace;
  return workspace;
end;
$$;

create function tz_private.validate_identity(photo text, flag text, anthem text)
returns void
language plpgsql immutable set search_path = ''
as $$
begin
  if coalesce(length(photo), 0) + coalesce(length(flag), 0) + coalesce(length(anthem), 0) > 2000256 then
    raise exception 'A fotografia, a bandeira e o hino podem ocupar até 1,5 MB no total.' using errcode = '22023';
  end if;
  if (photo is not null and photo !~ '^data:image/[a-z0-9.+-]+;base64,[A-Za-z0-9+/]+={0,2}$')
    or (flag is not null and flag !~ '^data:image/[a-z0-9.+-]+;base64,[A-Za-z0-9+/]+={0,2}$')
    or (anthem is not null and anthem !~ '^data:audio/[a-z0-9.+-]+;base64,[A-Za-z0-9+/]+={0,2}$') then
    raise exception 'Escolhe um ficheiro de imagem ou áudio válido.' using errcode = '22023';
  end if;
  if coalesce(octet_length(decode(split_part(photo, ',', 2), 'base64')), 0)
    + coalesce(octet_length(decode(split_part(flag, ',', 2), 'base64')), 0)
    + coalesce(octet_length(decode(split_part(anthem, ',', 2), 'base64')), 0) > 1500000 then
    raise exception 'A fotografia, a bandeira e o hino podem ocupar até 1,5 MB no total.' using errcode = '22023';
  end if;
end;
$$;

create function tz_private.initial_group_rules(p_input jsonb, actor_id uuid, actor_name text)
returns jsonb
language plpgsql set search_path = ''
as $$
declare
  initial_decrees jsonb := coalesce(p_input -> 'initialDecrees', '[]'::jsonb);
  initial_constitution text := btrim(p_input ->> 'initialConstitution');
  author jsonb := jsonb_build_object('version', 1, 'publishedAt', now(), 'authorId', actor_id, 'authorName', actor_name);
  decrees jsonb := '[]'::jsonb;
  constitution jsonb := '[]'::jsonb;
  draft jsonb;
  decree_title text;
  decree_text text;
begin
  if jsonb_typeof(initial_decrees) <> 'array' then
    raise exception 'Os decretos iniciais são inválidos.' using errcode = '22023';
  end if;
  for draft in select value from jsonb_array_elements(initial_decrees)
  loop
    decree_title := btrim(draft ->> 'title');
    decree_text := btrim(draft ->> 'text');
    if jsonb_typeof(draft -> 'title') is distinct from 'string' or jsonb_typeof(draft -> 'text') is distinct from 'string'
      or decree_title !~ '[^[:space:]]' or length(decree_title) > 120
      or decree_text !~ '[^[:space:]]' or length(decree_text) > 3000 then
      raise exception 'Cada decreto inicial precisa de um título e de um texto válidos.' using errcode = '22023';
    end if;
    decrees := decrees || jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'versions',
      jsonb_build_array(author || jsonb_build_object('title', decree_title, 'text', decree_text))));
  end loop;

  if coalesce(jsonb_typeof(p_input -> 'initialConstitution'), 'null') not in ('string', 'null')
    or length(initial_constitution) > 6000 then
    raise exception 'Escreve uma constituição com até 6000 caracteres.' using errcode = '22023';
  end if;
  if initial_constitution ~ '[^[:space:]]' then
    constitution := jsonb_build_array(author || jsonb_build_object('text', initial_constitution));
  end if;
  if decrees = '[]'::jsonb and constitution = '[]'::jsonb then return null; end if;
  return jsonb_build_object('decrees', decrees, 'constitution', constitution);
end;
$$;

create function public.tz_create_group(p_group_id uuid, p_input jsonb)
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
    insert into public.groups (id, code, created_by, name, description, visibility, model, photo, flag, anthem, roles, rules)
      values (p_group_id, group_code, actor_id, group_name, group_description, group_visibility, group_model,
        group_photo, group_flag, group_anthem, group_roles, group_rules)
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

create function tz_private.can_manage_group(p_group public.groups, p_actor_id uuid)
returns boolean
language sql stable set search_path = ''
as $$
  select tz_private.is_group_member(($1).id, $2) and (
    ($1).model = 'assembly'
    or coalesce(tz_private.group_leader_id(($1).model, ($1).roles) = $2, false)
    or (($1).model = 'presidential' and coalesce(($1).delegate_id = $2, false))
  );
$$;

create function public.tz_set_group_archived(p_group_id uuid, p_archived boolean)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  admin boolean := tz_private.is_platform_admin(actor_id);
  target public.groups;
begin
  select * into target from public.groups g where g.id = p_group_id for update;
  if not found or p_archived is null or not (admin or (p_archived and tz_private.can_manage_group(target, actor_id))) then
    raise exception 'O perfil atual não tem acesso a esta ação.' using errcode = '42501';
  end if;
  update public.groups g set archived = p_archived where g.id = p_group_id and g.archived <> p_archived;
  return jsonb_build_object('groupId', p_group_id, 'archived', p_archived);
end;
$$;

create function public.tz_update_group_identity(p_group_id uuid, p_identity jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  target public.groups;
  next_photo text;
  next_flag text;
  next_anthem text;
begin
  select * into target from public.groups g where g.id = p_group_id for update;
  if not found or target.archived or not tz_private.can_manage_group(target, actor_id) then
    raise exception 'Só quem gere o grupo pode editar a identidade.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_identity) is distinct from 'object' or p_identity - 'photo' - 'flag' - 'anthem' <> '{}'::jsonb then
    raise exception 'Identidade do grupo inválida.' using errcode = '22023';
  end if;

  next_photo := case when p_identity ? 'photo' then p_identity ->> 'photo' else target.photo end;
  next_flag := case when p_identity ? 'flag' then p_identity ->> 'flag' else target.flag end;
  next_anthem := case when p_identity ? 'anthem' then p_identity ->> 'anthem' else target.anthem end;
  perform tz_private.validate_identity(next_photo, next_flag, next_anthem);
  update public.groups set photo = next_photo, flag = next_flag, anthem = next_anthem where id = p_group_id;
  return jsonb_build_object('groupId', p_group_id);
end;
$$;

create function public.tz_update_group_executive(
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
  if p_delegate_id is not null and (target.model <> 'presidential' or p_delegate_id = leader_id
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

revoke all on all functions in schema tz_private from public, anon, authenticated, service_role;

revoke all on function public.tz_group_workspace(), public.tz_create_group(uuid, jsonb),
  public.tz_set_group_archived(uuid, boolean), public.tz_update_group_identity(uuid, jsonb),
  public.tz_update_group_executive(uuid, jsonb, integer, uuid) from public, anon, authenticated, service_role;

grant execute on function public.tz_group_workspace(), public.tz_create_group(uuid, jsonb),
  public.tz_set_group_archived(uuid, boolean), public.tz_update_group_identity(uuid, jsonb),
  public.tz_update_group_executive(uuid, jsonb, integer, uuid) to authenticated;
