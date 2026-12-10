create table tz_private.presidential_drafts (
  id uuid primary key,
  created_by uuid not null references public.profiles (id) on delete cascade,
  name text not null,
  input jsonb,
  token uuid not null unique default gen_random_uuid(),
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined', 'activated')),
  nominee_id uuid references public.profiles (id) on delete set null,
  verification_code text,
  activated_group_id uuid references public.groups (id) on delete cascade,
  created_at timestamptz not null default now()
);

create index presidential_drafts_created_by_idx on tz_private.presidential_drafts (created_by, created_at desc);
alter table tz_private.presidential_drafts enable row level security;
revoke all on tz_private.presidential_drafts from public, anon, authenticated, service_role;

create function public.tz_create_presidential_draft(p_draft_id uuid, p_input jsonb)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  group_name text := btrim(p_input ->> 'name');
  actor_name text;
  office jsonb;
begin
  if p_draft_id is null or jsonb_typeof(p_input) is distinct from 'object'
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

create function public.tz_presidential_drafts()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', d.id, 'name', d.name, 'token', d.token,
      'status', case when d.status = 'accepted' and p.id is null then 'declined' else d.status end,
      'nomineeName', case when d.status = 'accepted' then p.display_name end
    ) order by d.created_at desc, d.id)
    from tz_private.presidential_drafts d
    left join public.profiles p on p.id = d.nominee_id
    where d.created_by = actor_id and d.status <> 'activated'
  ), '[]'::jsonb);
end;
$$;

create function public.tz_presidential_invite(p_token uuid, p_accept boolean default null)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  draft tz_private.presidential_drafts;
begin
  select * into draft from tz_private.presidential_drafts d where d.token = p_token for update;
  if not found or draft.created_by = actor_id
    or (draft.status <> 'pending' and draft.nominee_id is distinct from actor_id) then
    raise exception 'Este convite de nomeação já não está disponível.' using errcode = '22023';
  end if;

  if p_accept is not null and draft.status = 'pending' then
    update tz_private.presidential_drafts d
    set nominee_id = actor_id,
        status = case when p_accept then 'accepted' else 'declined' end,
        verification_code = case when p_accept then upper(left(replace(gen_random_uuid()::text, '-', ''), 8)) end
    where d.id = draft.id returning * into draft;
  end if;

  return jsonb_build_object(
    'name', draft.name, 'status', draft.status,
    'creatorName', (select p.display_name from public.profiles p where p.id = draft.created_by),
    'verificationCode', draft.verification_code, 'groupId', draft.activated_group_id
  );
end;
$$;

create function public.tz_replace_presidential_invite(p_draft_id uuid, p_token uuid)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  new_token uuid;
begin
  update tz_private.presidential_drafts d
  set token = gen_random_uuid(), nominee_id = null, status = 'pending', verification_code = null
  where d.id = p_draft_id and d.created_by = actor_id and d.token = p_token and d.status <> 'activated'
  returning d.token into new_token;
  if not found then
    raise exception 'O convite foi alterado. Atualiza os rascunhos e tenta novamente.' using errcode = '22023';
  end if;
  return new_token;
end;
$$;

create function public.tz_confirm_first_president(p_draft_id uuid, p_token uuid, p_verification_code text)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  draft tz_private.presidential_drafts;
  new_group_id uuid := gen_random_uuid();
begin
  select * into draft from tz_private.presidential_drafts d
  where d.id = p_draft_id and d.created_by = actor_id and d.token = p_token for update;
  if not found then
    raise exception 'O convite foi alterado. Atualiza os rascunhos e tenta novamente.' using errcode = '22023';
  end if;
  if draft.status = 'activated' then return draft.activated_group_id; end if;
  if draft.status <> 'accepted' or draft.nominee_id is null then
    raise exception 'A pessoa convidada ainda não aceitou a nomeação.' using errcode = '22023';
  end if;
  if upper(btrim(p_verification_code)) is distinct from draft.verification_code then
    raise exception 'O código de confirmação está incorreto.' using errcode = '22023';
  end if;

  -- The existing creation function keeps the founder and validates the full setup.
  -- The leader swap and second membership commit with the new group.
  perform public.tz_create_group(new_group_id, draft.input);
  update public.groups g
  set roles = (
    select jsonb_agg(case when role ->> 'kind' = 'president'
                         then jsonb_set(role, '{personId}', to_jsonb(draft.nominee_id))
                         else role end order by position)
    from jsonb_array_elements(g.roles) with ordinality as original(role, position)
  )
  where g.id = new_group_id;
  insert into public.group_members (group_id, user_id) values (new_group_id, draft.nominee_id);
  update tz_private.presidential_drafts
  set status = 'activated', activated_group_id = new_group_id, input = null, verification_code = null
  where id = draft.id;
  return new_group_id;
end;
$$;

revoke all on function public.tz_create_presidential_draft(uuid, jsonb), public.tz_presidential_drafts(),
  public.tz_presidential_invite(uuid, boolean), public.tz_replace_presidential_invite(uuid, uuid),
  public.tz_confirm_first_president(uuid, uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.tz_create_presidential_draft(uuid, jsonb), public.tz_presidential_drafts(),
  public.tz_presidential_invite(uuid, boolean), public.tz_replace_presidential_invite(uuid, uuid),
  public.tz_confirm_first_president(uuid, uuid, text) to authenticated;

notify pgrst, 'reload schema';
