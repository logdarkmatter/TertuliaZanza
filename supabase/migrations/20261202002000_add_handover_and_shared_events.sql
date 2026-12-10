alter table public.groups add column leadership_started_at timestamptz;

create table tz_private.group_handovers (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  snapshot jsonb not null,
  ended_at timestamptz not null default now()
);
create index group_handovers_group_idx on tz_private.group_handovers(group_id, ended_at desc);
alter table tz_private.group_handovers enable row level security;

create function public.tz_handover_group(p_group_id uuid, p_successor_id uuid, p_expected_revision integer)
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
    executive_revision = g.executive_revision + 1 where g.id = target.id;
end;
$$;

create function public.tz_group_handover_history(p_group_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
begin
  if not (tz_private.is_group_member(p_group_id, actor_id) or tz_private.is_platform_admin(actor_id)) then
    raise exception 'O histórico está reservado aos membros.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'startedAt', (select coalesce(g.leadership_started_at, g.created_at) from public.groups g where g.id = p_group_id),
    'history', coalesce((select jsonb_agg(
      h.snapshot || jsonb_build_object('id', h.id, 'mandateId', h.id) order by h.ended_at desc, h.id
    ) from tz_private.group_handovers h where h.group_id = p_group_id), '[]'::jsonb)
  );
end;
$$;

create table tz_private.group_events (
  id uuid primary key,
  group_id uuid not null references public.groups(id) on delete cascade,
  title text not null check (length(title) between 1 and 100 and title ~ '[^[:space:]]'),
  event_date date not null,
  event_time time(0),
  location text not null check (length(location) <= 120),
  description text not null check (length(description) <= 500),
  starts_at timestamptz generated always as ((event_date + coalesce(event_time, time '09:00')) at time zone 'Europe/Lisbon') stored,
  cancelled boolean not null default false,
  unique (id, group_id)
);
create index group_events_group_idx on tz_private.group_events(group_id, event_date);
create index group_events_reminder_idx on tz_private.group_events(starts_at) where not cancelled;

create table tz_private.group_event_responses (
  event_id uuid not null,
  group_id uuid not null,
  user_id uuid not null,
  response text not null check (response in ('yes', 'no', 'maybe')),
  primary key (event_id, user_id),
  foreign key (event_id, group_id) references tz_private.group_events(id, group_id) on delete cascade,
  foreign key (group_id, user_id) references public.group_members(group_id, user_id) on delete cascade
);
create index group_event_responses_member_idx on tz_private.group_event_responses(group_id, user_id);

create table tz_private.group_event_changes (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null,
  event_id uuid not null,
  event_title text not null,
  kind text not null check (kind in ('created', 'updated', 'cancelled')),
  published_at timestamptz not null default statement_timestamp(),
  foreign key (event_id, group_id) references tz_private.group_events(id, group_id) on delete cascade
);
create index group_event_changes_group_idx on tz_private.group_event_changes(group_id, published_at desc);

create table tz_private.event_reminder_deliveries (
  event_id uuid not null references tz_private.group_events(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  starts_at timestamptz not null,
  claim_id uuid unique not null,
  due_again_at timestamptz not null,
  attempts integer not null check (attempts between 1 and 5),
  sent_at timestamptz,
  primary key (event_id, user_id, starts_at)
);

alter table tz_private.group_events enable row level security;
alter table tz_private.group_event_responses enable row level security;
alter table tz_private.group_event_changes enable row level security;
alter table tz_private.event_reminder_deliveries enable row level security;
revoke all on tz_private.group_handovers, tz_private.group_events, tz_private.group_event_responses, tz_private.group_event_changes,
  tz_private.event_reminder_deliveries from public, anon, authenticated, service_role;

create function public.tz_shared_calendars()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare actor_id uuid := tz_private.require_actor();
begin
  return coalesce((
    select jsonb_object_agg(g.id, jsonb_build_object(
      'events', coalesce(calendar.events, '[]'::jsonb),
      'notifications', coalesce(calendar.reminders, '[]'::jsonb) || coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', recent.id, 'eventId', recent.event_id, 'eventTitle', recent.event_title, 'kind', recent.kind,
          'publishedAt', recent.published_at, 'recipientIds', jsonb_build_array(actor_id)
        ))
        from (select c.* from tz_private.group_event_changes c
          where c.group_id = g.id and c.published_at >= m.joined_at
          order by c.published_at desc, c.id limit 50) recent
      ), '[]'::jsonb)
    ))
    from public.group_members m join public.groups g on g.id = m.group_id and not g.archived
    left join lateral (
      select jsonb_agg(jsonb_build_object(
        'id', e.id, 'title', e.title, 'date', e.event_date, 'time', coalesce(left(e.event_time::text, 5), ''),
        'location', e.location, 'description', e.description, 'cancelled', e.cancelled,
        'responses', coalesce(responses.answers, '{}'::jsonb)
      ) order by e.starts_at, e.id) as events,
      jsonb_agg(jsonb_build_object(
        'id', concat('event-reminder:', e.id, ':', extract(epoch from e.starts_at)),
        'eventId', e.id, 'eventTitle', e.title, 'kind', 'reminder',
        'publishedAt', e.starts_at - interval '24 hours', 'recipientIds', jsonb_build_array(actor_id)
      )) filter (where not e.cancelled and responses.answers ->> actor_id::text = 'yes'
        and e.starts_at > now() and e.starts_at <= now() + interval '24 hours') as reminders
      from tz_private.group_events e
      left join lateral (select jsonb_object_agg(r.user_id, r.response) as answers
        from tz_private.group_event_responses r where r.event_id = e.id) responses on true
      where e.group_id = g.id
    ) calendar on true
    where m.user_id = actor_id
  ), '{}'::jsonb);
end;
$$;

create function public.tz_save_shared_event(p_group_id uuid, p_event_id uuid, p_input jsonb, p_create boolean)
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
  if not found or target.archived or not tz_private.can_manage_group(target, actor_id) then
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

create function public.tz_respond_shared_event(p_group_id uuid, p_event_id uuid, p_response text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  target public.groups;
begin
  select * into target from public.groups g where g.id = p_group_id for update;
  if not found or target.archived or not tz_private.is_group_member(p_group_id, actor_id) then
    raise exception 'Só os membros do grupo podem responder.' using errcode = '42501';
  end if;
  if p_response is null or p_response not in ('yes', 'no', 'maybe') or not exists (
    select 1 from tz_private.group_events e where e.id = p_event_id and e.group_id = p_group_id and not e.cancelled
  ) then raise exception 'O evento ou a resposta está indisponível.' using errcode = '22023'; end if;
  insert into tz_private.group_event_responses (event_id, group_id, user_id, response)
  values (p_event_id, p_group_id, actor_id, p_response)
  on conflict (event_id, user_id) do update set response = excluded.response;
end;
$$;

create function public.tz_cancel_shared_event(p_group_id uuid, p_event_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  target public.groups;
  event_title text;
begin
  select * into target from public.groups g where g.id = p_group_id for update;
  if not found or target.archived or not tz_private.can_manage_group(target, actor_id) then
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

revoke all on function public.tz_handover_group(uuid, uuid, integer), public.tz_group_handover_history(uuid),
  public.tz_shared_calendars(), public.tz_save_shared_event(uuid, uuid, jsonb, boolean),
  public.tz_respond_shared_event(uuid, uuid, text), public.tz_cancel_shared_event(uuid, uuid)
from public, anon, authenticated, service_role;
grant execute on function public.tz_handover_group(uuid, uuid, integer), public.tz_group_handover_history(uuid),
  public.tz_shared_calendars(), public.tz_save_shared_event(uuid, uuid, jsonb, boolean),
  public.tz_respond_shared_event(uuid, uuid, text), public.tz_cancel_shared_event(uuid, uuid) to authenticated;

notify pgrst, 'reload schema';
