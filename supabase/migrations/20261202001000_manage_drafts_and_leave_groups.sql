create function tz_private.validate_presidential_draft(p_input jsonb, actor_id uuid)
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

revoke all on function tz_private.validate_presidential_draft(jsonb, uuid) from public, anon, authenticated, service_role;

create or replace function public.tz_create_presidential_draft(p_draft_id uuid, p_input jsonb)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  group_name text;
begin
  if p_draft_id is null then
    raise exception 'Revê os dados do grupo presidencial.' using errcode = '22023';
  end if;
  group_name := tz_private.validate_presidential_draft(p_input, actor_id);

  insert into tz_private.presidential_drafts (id, created_by, name, input)
  values (p_draft_id, actor_id, group_name, p_input)
  on conflict (id) do nothing;
  if not found and not exists (
    select 1 from tz_private.presidential_drafts d where d.id = p_draft_id and d.created_by = actor_id
  ) then
    raise exception 'Não foi possível guardar o rascunho. Tenta novamente.' using errcode = '22023';
  end if;
  return p_draft_id;
end;
$$;

create function public.tz_read_presidential_draft(p_draft_id uuid, p_token uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  draft_input jsonb;
begin
  select d.input into draft_input from tz_private.presidential_drafts d
  where d.id = p_draft_id and d.created_by = actor_id and d.token = p_token and d.status <> 'activated';
  if not found then
    raise exception 'O rascunho está indisponível. Atualiza a lista e tenta novamente.' using errcode = '22023';
  end if;
  return draft_input;
end;
$$;

create function public.tz_edit_presidential_draft(p_draft_id uuid, p_token uuid, p_input jsonb)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  draft tz_private.presidential_drafts;
  group_name text;
  new_token uuid;
begin
  select * into draft from tz_private.presidential_drafts d
  where d.id = p_draft_id and d.created_by = actor_id and d.token = p_token and d.status <> 'activated'
  for update;
  if not found then
    raise exception 'O rascunho foi alterado. Atualiza a lista antes de voltares a editar.' using errcode = '22023';
  end if;
  group_name := tz_private.validate_presidential_draft(p_input, actor_id);
  if draft.input = p_input then return draft.token; end if;

  -- The nominee must have seen the version they agree to lead.
  update tz_private.presidential_drafts d
  set name = group_name, input = p_input, token = gen_random_uuid(),
      status = 'pending', nominee_id = null, verification_code = null
  where d.id = draft.id returning d.token into new_token;
  return new_token;
end;
$$;

create function public.tz_delete_presidential_draft(p_draft_id uuid, p_token uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  draft tz_private.presidential_drafts;
begin
  select * into draft from tz_private.presidential_drafts d
  where d.id = p_draft_id and d.created_by = actor_id for update;
  if not found then return; end if;
  if draft.status = 'activated' or draft.token is distinct from p_token then
    raise exception 'O rascunho foi alterado. Atualiza a lista antes de apagar.' using errcode = '22023';
  end if;
  delete from tz_private.presidential_drafts where id = draft.id;
end;
$$;

create function public.tz_leave_group(p_group_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  target public.groups;
  next_roles jsonb;
  next_delegate_id uuid;
begin
  select * into target from public.groups g where g.id = p_group_id for update;
  if not found or not tz_private.is_group_member(p_group_id, actor_id) then return; end if;
  if tz_private.group_leader_id(target.model, target.roles) = actor_id then
    raise exception 'O titular em funções tem de passar o cargo antes de sair.' using errcode = '22023';
  end if;

  delete from public.group_admission_votes v
  using public.group_admission_requests request
  where v.request_id = request.id and v.voter_id = actor_id
    and request.group_id = p_group_id and request.status = 'pending';
  delete from public.group_members where group_id = p_group_id and user_id = actor_id;

  if target.visibility = 'private' and target.model <> 'assembly' then
    update public.group_admission_requests request
    set status = 'rejected', resolved_at = statement_timestamp(), resolved_by_id = null
    where request.group_id = p_group_id and request.status = 'pending'
      and exists (
        select 1 from tz_private.admission_vote_counts(p_group_id, request.id) counts
        where counts.required_count > 0 and counts.no_count >= counts.required_count
      );
  end if;

  select coalesce(jsonb_agg(case when role ->> 'personId' = actor_id::text then role - 'personId' else role end
                            order by position), '[]'::jsonb)
  into next_roles from jsonb_array_elements(target.roles) with ordinality as original(role, position);
  next_delegate_id := nullif(target.delegate_id, actor_id);
  if target.roles is distinct from next_roles or target.delegate_id is distinct from next_delegate_id then
    update public.groups g
    set roles = next_roles, delegate_id = next_delegate_id, executive_revision = g.executive_revision + 1
    where g.id = p_group_id;
  end if;
end;
$$;

revoke all on function public.tz_read_presidential_draft(uuid, uuid), public.tz_edit_presidential_draft(uuid, uuid, jsonb),
  public.tz_delete_presidential_draft(uuid, uuid), public.tz_leave_group(uuid) from public, anon, authenticated, service_role;
grant execute on function public.tz_read_presidential_draft(uuid, uuid), public.tz_edit_presidential_draft(uuid, uuid, jsonb),
  public.tz_delete_presidential_draft(uuid, uuid), public.tz_leave_group(uuid) to authenticated;

notify pgrst, 'reload schema';
