begin;

-- The officeholder controls succession. Daily operations extend to appointed officers.

create or replace function tz_private.can_manage_group(p_group public.groups, p_actor_id uuid)
returns boolean
language sql stable set search_path = ''
as $$
  select tz_private.is_group_member(($1).id, $2) and (
    ($1).model = 'assembly'
    or coalesce(tz_private.group_leader_id(($1).model, ($1).roles) = $2, false)
    or coalesce(($1).delegate_id = $2, false)
  );
$$;

create function tz_private.can_manage_group_operations(p_group public.groups, p_actor_id uuid)
returns boolean language sql stable set search_path = ''
as $$
  select tz_private.can_manage_group(p_group, p_actor_id) or (
    tz_private.is_group_member(p_group.id, p_actor_id) and exists (
      select 1 from jsonb_array_elements(p_group.roles) as office
      where office ->> 'personId' = p_actor_id::text
        and office ->> 'kind' = case p_group.model when 'presidential' then 'minister' when 'monarchy' then 'councilor' end
    )
  );
$$;
revoke all on function tz_private.can_manage_group_operations(public.groups, uuid) from public, anon, authenticated, service_role;

create or replace function public.tz_set_group_archived(p_group_id uuid, p_archived boolean)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  admin boolean := tz_private.is_platform_admin(actor_id);
  target public.groups;
begin
  select * into target from public.groups g where g.id = p_group_id for update;
  if not found or p_archived is null or not (admin or (p_archived and tz_private.is_group_member(p_group_id, actor_id) and (
    target.model = 'assembly' or coalesce(tz_private.group_leader_id(target.model, target.roles) = actor_id, false)
  ))) then
    raise exception 'O perfil atual não tem acesso a esta ação.' using errcode = '42501';
  end if;
  update public.groups g set archived = p_archived where g.id = p_group_id and g.archived <> p_archived;
  return jsonb_build_object('groupId', p_group_id, 'archived', p_archived);
end;
$$;

create or replace function public.tz_update_group_identity(p_group_id uuid, p_identity jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  target public.groups;
  next_photo text;
  next_flag text;
  next_anthem text;
  next_name text;
  next_description text;
begin
  select * into target from public.groups g where g.id = p_group_id for update;
  if not found or target.archived or not tz_private.can_manage_group_operations(target, actor_id) then
    raise exception 'O teu cargo não permite editar a identidade do grupo.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_identity) is distinct from 'object' or p_identity - 'photo' - 'flag' - 'anthem' - 'name' - 'description' <> '{}'::jsonb then
    raise exception 'Identidade do grupo inválida.' using errcode = '22023';
  end if;

  next_photo := case when p_identity ? 'photo' then p_identity ->> 'photo' else target.photo end;
  next_flag := case when p_identity ? 'flag' then p_identity ->> 'flag' else target.flag end;
  next_anthem := case when p_identity ? 'anthem' then p_identity ->> 'anthem' else target.anthem end;
  next_name := target.name;
  next_description := target.description;
  if p_identity ? 'name' then
    next_name := btrim(p_identity ->> 'name');
    if jsonb_typeof(p_identity -> 'name') is distinct from 'string' or length(next_name) not between 1 and 64 or next_name !~ '[^[:space:]]' then
      raise exception 'O nome do grupo deve ter entre 1 e 64 caracteres.' using errcode = '22023';
    end if;
  end if;
  if p_identity ? 'description' then
    next_description := btrim(p_identity ->> 'description');
    if jsonb_typeof(p_identity -> 'description') is distinct from 'string' or length(next_description) > 360 then
      raise exception 'A descrição do grupo pode ter até 360 caracteres.' using errcode = '22023';
    end if;
  end if;
  perform tz_private.validate_identity(next_photo, next_flag, next_anthem);
  update public.groups set photo = next_photo, flag = next_flag, anthem = next_anthem,
    name = next_name, description = next_description where id = p_group_id;
  return jsonb_build_object('groupId', p_group_id);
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

create or replace function public.tz_save_shared_event(p_group_id uuid, p_event_id uuid, p_input jsonb, p_create boolean)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  target public.groups;
  event_title text := btrim(p_input ->> 'title');
  event_day date;
  event_clock time;
  event_location text := coalesce(btrim(p_input ->> 'location'), '');
  event_description text := coalesce(btrim(p_input ->> 'description'), '');
begin
  select * into target from public.groups g where g.id = p_group_id for update;
  if not found or target.archived or not tz_private.can_manage_group_operations(target, actor_id) then
    raise exception 'Só quem gere o grupo pode alterar a agenda.' using errcode = '42501';
  end if;
  if p_event_id is null or p_create is null or coalesce(event_title, '') !~ '[^[:space:]]'
    or length(event_title) > 100 or length(event_location) > 120 or length(event_description) > 500
    or coalesce(p_input ->> 'date', '') !~ '^\d{4}-\d{2}-\d{2}$'
    or coalesce(p_input ->> 'time', '') !~ '^$|^([01]\d|2[0-3]):[0-5]\d$' then
    raise exception 'Revê o título, a data e os restantes dados do evento.' using errcode = '22023';
  end if;
  begin
    event_day := (p_input ->> 'date')::date;
    event_clock := nullif(p_input ->> 'time', '')::time;
  exception when datetime_field_overflow or invalid_datetime_format then
    raise exception 'Escolhe uma data e hora válidas.' using errcode = '22023';
  end;
  if p_create then
    insert into tz_private.group_events (id, group_id, title, event_date, event_time, location, description)
    values (p_event_id, p_group_id, event_title, event_day, event_clock, event_location, event_description)
    on conflict (id) do nothing;
    if found then
      insert into tz_private.group_event_changes (group_id, event_id, event_title, kind)
      values (p_group_id, p_event_id, event_title, 'created');
      return;
    end if;
    if exists (select 1 from tz_private.group_events e where e.id = p_event_id and e.group_id = p_group_id) then return; end if;
  else
    update tz_private.group_events e set title = event_title, event_date = event_day, event_time = event_clock,
      location = event_location, description = event_description
    where e.id = p_event_id and e.group_id = p_group_id and not e.cancelled
      and (e.title, e.event_date, e.event_time, e.location, e.description)
        is distinct from (event_title, event_day, event_clock, event_location, event_description);
    if found then
      insert into tz_private.group_event_changes (group_id, event_id, event_title, kind)
      values (p_group_id, p_event_id, event_title, 'updated');
      return;
    end if;
    if exists (select 1 from tz_private.group_events e where e.id = p_event_id and e.group_id = p_group_id and not e.cancelled) then return; end if;
  end if;
  raise exception 'O evento está indisponível.' using errcode = '22023';
end;
$$;

create or replace function public.tz_cancel_shared_event(p_group_id uuid, p_event_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  target public.groups;
  event_title text;
begin
  select * into target from public.groups g where g.id = p_group_id for update;
  if not found or target.archived or not tz_private.can_manage_group_operations(target, actor_id) then
    raise exception 'Só quem gere o grupo pode cancelar o evento.' using errcode = '42501';
  end if;
  update tz_private.group_events e set cancelled = true
  where e.id = p_event_id and e.group_id = p_group_id and not e.cancelled returning e.title into event_title;
  if found then
    insert into tz_private.group_event_changes (group_id, event_id, event_title, kind)
    values (p_group_id, p_event_id, event_title, 'cancelled');
  elsif not exists (select 1 from tz_private.group_events e where e.id = p_event_id and e.group_id = p_group_id) then
    raise exception 'O evento está indisponível.' using errcode = '22023';
  end if;
end;
$$;

create table tz_private.group_decree_proposals (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  author_id uuid not null,
  author_name text not null,
  title text not null check (length(title) between 1 and 120),
  body text not null check (length(body) between 1 and 3000),
  submitted_at timestamptz not null default statement_timestamp(),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  decided_at timestamptz,
  decided_by uuid,
  check ((status = 'pending') = (decided_at is null and decided_by is null))
);
create index group_decree_proposals_group_idx on tz_private.group_decree_proposals(group_id, submitted_at desc);
alter table tz_private.group_decree_proposals enable row level security;

create table tz_private.group_communications (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  author_id uuid not null,
  author_name text not null,
  title text not null check (length(title) between 1 and 120),
  body text not null check (length(body) between 1 and 3000),
  published_at timestamptz not null default statement_timestamp()
);
create index group_communications_group_idx on tz_private.group_communications(group_id, published_at desc);
alter table tz_private.group_communications enable row level security;

create function tz_private.validate_official_content(p_title text, p_text text)
returns void language plpgsql immutable set search_path = ''
as $$
begin
  if p_title is null or p_title !~ '[^[:space:]]' or length(p_title) > 120 then
    raise exception 'Escreve um título com até 120 caracteres.' using errcode = '22023';
  end if;
  if p_text is null or p_text !~ '[^[:space:]]' or length(p_text) > 3000 then
    raise exception 'Escreve um texto com até 3 000 caracteres.' using errcode = '22023';
  end if;
end;
$$;

-- Callers hold the group row lock so competing approvals and edits serialize.
create function tz_private.write_decree(
  p_group public.groups, p_decree_id uuid, p_version integer, p_title text, p_text text,
  p_author_id uuid, p_author_name text
)
returns void language plpgsql set search_path = ''
as $$
declare
  current_rules jsonb := coalesce(p_group.rules, '{"decrees":[],"constitution":[]}'::jsonb);
  decrees jsonb := current_rules -> 'decrees';
  previous jsonb;
  decree_index integer;
  revision jsonb;
begin
  if p_decree_id is not null then
    select item.value -> 'versions' -> -1, (item.position - 1)::integer into previous, decree_index
    from jsonb_array_elements(decrees) with ordinality item(value, position)
    where item.value ->> 'id' = p_decree_id::text;
    if not found then
      raise exception 'Decreto indisponível.' using errcode = '22023';
    end if;
    if (previous ->> 'version')::integer is distinct from p_version then
      raise exception 'Há uma versão mais recente. Abre de novo a edição.' using errcode = '40001';
    end if;
    if previous ->> 'title' = p_title and previous ->> 'text' = p_text then
      raise exception 'Altera o título ou o texto antes de publicar.' using errcode = '22023';
    end if;
  elsif p_version is distinct from 0 then
    raise exception 'A versão do decreto é inválida.' using errcode = '22023';
  end if;

  revision := jsonb_build_object('version', p_version + 1, 'title', p_title, 'text', p_text,
    'authorId', p_author_id, 'authorName', p_author_name, 'publishedAt', statement_timestamp());
  if p_decree_id is null then
    decrees := decrees || jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'versions', jsonb_build_array(revision)));
  else
    decrees := jsonb_set(decrees, array[decree_index::text, 'versions'],
      (decrees -> decree_index -> 'versions') || jsonb_build_array(revision));
  end if;
  update public.groups set rules = jsonb_set(current_rules, '{decrees}', decrees) where id = p_group.id;
end;
$$;

create function public.tz_group_official_content(p_group_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  target public.groups;
  can_review boolean;
begin
  select * into target from public.groups g where g.id = p_group_id and not g.archived;
  if not found or not tz_private.is_group_member(p_group_id, actor_id) then
    raise exception 'Esta área está reservada aos membros.' using errcode = '42501';
  end if;
  can_review := tz_private.can_manage_group(target, actor_id);

  return jsonb_build_object(
    'decrees', coalesce(target.rules -> 'decrees', '[]'::jsonb),
    'proposals', coalesce((select jsonb_agg(jsonb_build_object(
      'id', p.id, 'title', p.title, 'text', p.body, 'authorId', p.author_id,
      'authorName', p.author_name, 'submittedAt', p.submitted_at, 'status', p.status
    ) order by p.submitted_at desc, p.id)
    from tz_private.group_decree_proposals p where p.group_id = p_group_id and (can_review or p.author_id = actor_id)), '[]'::jsonb),
    'communications', coalesce((select jsonb_agg(jsonb_build_object(
      'id', c.id, 'title', c.title, 'text', c.body, 'authorId', c.author_id,
      'authorName', c.author_name, 'publishedAt', c.published_at
    ) order by c.published_at desc, c.id)
    from tz_private.group_communications c where c.group_id = p_group_id), '[]'::jsonb)
  );
end;
$$;

create function public.tz_submit_decree(
  p_group_id uuid, p_decree_id uuid, p_version integer, p_title text, p_text text, p_proposal boolean
)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  target public.groups;
  actor_name text;
  title text := regexp_replace(p_title, '^[[:space:]]+|[[:space:]]+$', '', 'g');
  body text := regexp_replace(p_text, '^[[:space:]]+|[[:space:]]+$', '', 'g');
begin
  select * into target from public.groups g where g.id = p_group_id and not g.archived for update;
  if not found or not tz_private.can_manage_group_operations(target, actor_id) then
    raise exception 'O teu cargo não permite propor decretos.' using errcode = '42501';
  end if;
  perform tz_private.validate_official_content(title, body);
  select display_name into actor_name from public.profiles where id = actor_id;

  if p_proposal is true then
    if p_decree_id is not null or p_version is distinct from 0 then
      raise exception 'Só quem lidera o grupo pode alterar decretos publicados.' using errcode = '22023';
    end if;
    insert into tz_private.group_decree_proposals (group_id, author_id, author_name, title, body)
    values (target.id, actor_id, actor_name, title, body);
  elsif p_proposal is false and tz_private.can_manage_group(target, actor_id) then
    perform tz_private.write_decree(target, p_decree_id, p_version, title, body, actor_id, actor_name);
  else
    raise exception 'Só quem lidera o grupo pode publicar decretos.' using errcode = '42501';
  end if;
end;
$$;

create function public.tz_decide_decree(p_group_id uuid, p_proposal_id uuid, p_approved boolean)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  target public.groups;
  proposal tz_private.group_decree_proposals;
begin
  select * into target from public.groups g where g.id = p_group_id and not g.archived for update;
  if not found or not tz_private.can_manage_group(target, actor_id) then
    raise exception 'Só quem lidera o grupo pode decidir sobre propostas.' using errcode = '42501';
  end if;
  if p_approved is null then
    raise exception 'Escolhe uma decisão válida.' using errcode = '22023';
  end if;
  update tz_private.group_decree_proposals p
  set status = case when p_approved then 'approved' else 'rejected' end,
    decided_at = statement_timestamp(), decided_by = actor_id
  where p.id = p_proposal_id and p.group_id = target.id and p.status = 'pending'
  returning * into proposal;
  if not found then
    raise exception 'Esta proposta já foi decidida ou está indisponível.' using errcode = '22023';
  end if;
  if p_approved then
    perform tz_private.write_decree(target, null, 0, proposal.title, proposal.body, proposal.author_id, proposal.author_name);
  end if;
end;
$$;

create function public.tz_publish_communication(p_group_id uuid, p_title text, p_text text)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  target public.groups;
  title text := regexp_replace(p_title, '^[[:space:]]+|[[:space:]]+$', '', 'g');
  body text := regexp_replace(p_text, '^[[:space:]]+|[[:space:]]+$', '', 'g');
begin
  select * into target from public.groups g where g.id = p_group_id and not g.archived for update;
  if not found or not tz_private.can_manage_group(target, actor_id) then
    raise exception 'Só quem lidera o grupo pode publicar comunicados.' using errcode = '42501';
  end if;
  perform tz_private.validate_official_content(title, body);
  insert into tz_private.group_communications (group_id, author_id, author_name, title, body)
  select target.id, actor_id, p.display_name, title, body from public.profiles p where p.id = actor_id;
end;
$$;

revoke all on function tz_private.validate_official_content(text, text),
  tz_private.write_decree(public.groups, uuid, integer, text, text, uuid, text)
from public, anon, authenticated, service_role;

revoke all on function public.tz_group_official_content(uuid),
  public.tz_submit_decree(uuid, uuid, integer, text, text, boolean),
  public.tz_decide_decree(uuid, uuid, boolean), public.tz_publish_communication(uuid, text, text)
from public, anon, authenticated, service_role;
grant execute on function public.tz_group_official_content(uuid),
  public.tz_submit_decree(uuid, uuid, integer, text, text, boolean),
  public.tz_decide_decree(uuid, uuid, boolean), public.tz_publish_communication(uuid, text, text)
to authenticated;

notify pgrst, 'reload schema';
commit;
