begin;

create table tz_private.group_event_series (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  title text not null check (length(title) between 1 and 100 and title ~ '[^[:space:]]'),
  event_time time(0),
  location text not null default '' check (length(location) <= 120),
  description text not null default '' check (length(description) <= 500),
  frequency text not null check (frequency in ('daily', 'weekly', 'monthly', 'yearly')),
  interval_count integer not null default 1 check (interval_count between 1 and 52),
  weekdays smallint[] check (
    frequency <> 'weekly'
    or (weekdays is not null and cardinality(weekdays) between 1 and 7
      and weekdays <@ array[1, 2, 3, 4, 5, 6, 7]::smallint[])
  ),
  anchor_date date not null,
  -- Last date already offered to materialization. Dates before it are never generated again.
  materialized_until date not null,
  ends_on date,
  occurrence_limit integer check (occurrence_limit between 1 and 400),
  active boolean not null default true,
  created_at timestamptz not null default statement_timestamp(),
  check (ends_on is null or occurrence_limit is null),
  check (frequency = 'weekly' or weekdays is null)
);
create index group_event_series_group_idx on tz_private.group_event_series(group_id, created_at);

alter table tz_private.group_events
  add column series_id uuid references tz_private.group_event_series(id) on delete set null,
  add column series_exception boolean not null default false;
create unique index group_events_series_date_key on tz_private.group_events(series_id, event_date);

-- Replaced occurrences remove their polls together with responses, posts, and reminders.
do $$
declare poll_constraint text;
begin
  select conname into poll_constraint
  from pg_constraint
  where conrelid = 'tz_private.agenda_polls'::regclass
    and confrelid = 'tz_private.group_events'::regclass
    and contype = 'f';
  if poll_constraint is not null then
    execute format('alter table tz_private.agenda_polls drop constraint %I', poll_constraint);
  end if;
  alter table tz_private.agenda_polls
    add constraint agenda_polls_event_group_fkey
    foreign key (event_id, group_id) references tz_private.group_events(id, group_id) on delete cascade;
end $$;

alter table tz_private.group_event_series enable row level security;
revoke all on tz_private.group_event_series from public, anon, authenticated, service_role;

create function tz_private.event_series_dates(
  p_anchor date,
  p_frequency text,
  p_interval integer,
  p_weekdays smallint[],
  p_from date,
  p_until date
)
returns setof date
language plpgsql
immutable
set search_path = ''
as $$
declare
  candidate date;
  iterations integer := 0;
  anchor_week_start date;
  week_offset integer;
  month_offset integer;
  year_offset integer;
  day_offset integer;
begin
  if p_anchor is null or p_from is null or p_until is null or p_from > p_until
    or p_interval is null or p_interval < 1 or p_frequency not in ('daily', 'weekly', 'monthly', 'yearly') then
    return;
  end if;
  anchor_week_start := p_anchor - (extract(isodow from p_anchor)::integer - 1);
  if p_frequency = 'daily' then
    if p_from <= p_anchor then
      candidate := p_anchor;
    else
      day_offset := p_from - p_anchor;
      candidate := p_anchor + ((day_offset + p_interval - 1) / p_interval) * p_interval;
    end if;
  elsif p_frequency = 'weekly' then
    candidate := greatest(p_anchor, p_from - (extract(isodow from p_from)::integer - 1));
  elsif p_frequency = 'monthly' then
    candidate := greatest(p_anchor, p_from - (extract(day from p_from)::integer - 1));
  else
    candidate := greatest(p_anchor, p_from - (extract(doy from p_from)::integer - 1));
  end if;
  while candidate <= p_until loop
    iterations := iterations + 1;
    if iterations > 20000 then return; end if;
    if candidate >= p_from then
      if p_frequency = 'daily' then
        if (candidate - p_anchor) % p_interval = 0 then
          return next candidate;
        end if;
      elsif p_frequency = 'weekly' then
        if p_weekdays is not null
          and extract(isodow from candidate)::smallint = any(p_weekdays) then
          week_offset := (candidate - anchor_week_start) / 7;
          if week_offset % p_interval = 0 then
            return next candidate;
          end if;
        end if;
      elsif p_frequency = 'monthly' then
        if extract(day from candidate)::integer = extract(day from p_anchor)::integer then
          month_offset := (extract(year from candidate)::integer * 12 + extract(month from candidate)::integer)
            - (extract(year from p_anchor)::integer * 12 + extract(month from p_anchor)::integer);
          if month_offset % p_interval = 0 then
            return next candidate;
          end if;
        end if;
      elsif p_frequency = 'yearly' then
        if extract(month from candidate)::integer = extract(month from p_anchor)::integer
          and extract(day from candidate)::integer = extract(day from p_anchor)::integer then
          year_offset := extract(year from candidate)::integer - extract(year from p_anchor)::integer;
          if year_offset % p_interval = 0 then
            return next candidate;
          end if;
        end if;
      end if;
    end if;
    candidate := candidate + 1;
  end loop;
end;
$$;

create function tz_private.materialize_event_series(
  p_series_id uuid,
  p_from date,
  p_horizon date
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  target tz_private.group_event_series;
  existing_count integer;
  occurrence_date date;
  inserted integer := 0;
  inserted_now integer;
  until_date date;
begin
  select * into target from tz_private.group_event_series s where s.id = p_series_id and s.active for update;
  if not found then return 0; end if;
  select count(*) into existing_count from tz_private.group_events e where e.series_id = p_series_id;
  if target.occurrence_limit is not null and existing_count >= target.occurrence_limit then
    return 0;
  end if;
  until_date := least(p_horizon, coalesce(target.ends_on, p_horizon));
  if p_from > until_date then return 0; end if;
  for occurrence_date in
    select occurrence_date from tz_private.event_series_dates(
      target.anchor_date, target.frequency, target.interval_count, target.weekdays,
      greatest(p_from, target.anchor_date), until_date
    ) as dates(occurrence_date)
  loop
    insert into tz_private.group_events (id, group_id, series_id, title, event_date, event_time, location, description)
    values (gen_random_uuid(), target.group_id, target.id, target.title, occurrence_date, target.event_time, target.location, target.description)
    on conflict (series_id, event_date) do nothing;
    get diagnostics inserted_now = row_count;
    if inserted_now > 0 then
      inserted := inserted + 1;
      if target.occurrence_limit is not null and existing_count + inserted >= target.occurrence_limit then
        update tz_private.group_event_series s set active = false where s.id = target.id;
        exit;
      end if;
    end if;
  end loop;
  update tz_private.group_event_series s
  set materialized_until = greatest(s.materialized_until, until_date)
  where s.id = target.id;
  return inserted;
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
  recurrence jsonb := case when jsonb_typeof(p_input -> 'recurrence') = 'object' then p_input -> 'recurrence' else null end;
  repeat_frequency text;
  repeat_interval integer := 1;
  repeat_weekdays smallint[];
  repeat_ends_on date;
  repeat_limit integer;
  scope text := coalesce(p_input ->> 'scope', 'occurrence');
  current_event tz_private.group_events;
  current_series tz_private.group_event_series;
  new_series_id uuid;
  schedule_changed boolean := false;
  horizon date;
  today date := (now() at time zone 'Europe/Lisbon')::date;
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
  if scope not in ('occurrence', 'following', 'series') then
    raise exception 'Escolhe o âmbito da alteração.' using errcode = '22023';
  end if;
  if recurrence is not null then
    repeat_frequency := recurrence ->> 'frequency';
    if repeat_frequency is null or repeat_frequency not in ('daily', 'weekly', 'monthly', 'yearly') then
      raise exception 'Escolhe uma frequência válida para a repetição.' using errcode = '22023';
    end if;
    if coalesce(recurrence ->> 'interval', '') !~ '^\d+$' then
      raise exception 'Indica de quantos em quantos dias, semanas, meses ou anos o evento se repete.' using errcode = '22023';
    end if;
    repeat_interval := (recurrence ->> 'interval')::integer;
    if repeat_interval < 1 or repeat_interval > 52 then
      raise exception 'O intervalo da repetição tem de estar entre 1 e 52.' using errcode = '22023';
    end if;
    if repeat_frequency = 'weekly' then
      if jsonb_typeof(recurrence -> 'weekdays') is distinct from 'array' then
        raise exception 'Escolhe pelo menos um dia da semana.' using errcode = '22023';
      end if;
      select array_agg(day::smallint order by day) into repeat_weekdays
      from (
        select distinct (value #>> '{}')::integer as day
        from jsonb_array_elements(recurrence -> 'weekdays') as value
        where value #>> '{}' ~ '^[1-7]$'
      ) parsed;
      if repeat_weekdays is null or cardinality(repeat_weekdays) = 0 then
        raise exception 'Escolhe pelo menos um dia da semana.' using errcode = '22023';
      end if;
      if not (extract(isodow from event_day)::smallint = any(repeat_weekdays)) then
        repeat_weekdays := array_append(repeat_weekdays, extract(isodow from event_day)::smallint);
        select array_agg(day order by day) into repeat_weekdays
        from unnest(repeat_weekdays) as days(day);
      end if;
    end if;
    if nullif(recurrence ->> 'endsOn', '') is not null then
      if (recurrence ->> 'endsOn') !~ '^\d{4}-\d{2}-\d{2}$' then
        raise exception 'Escolhe uma data final válida.' using errcode = '22023';
      end if;
      begin
        repeat_ends_on := (recurrence ->> 'endsOn')::date;
      exception when datetime_field_overflow or invalid_datetime_format then
        raise exception 'Escolhe uma data final válida.' using errcode = '22023';
      end;
      if repeat_ends_on < event_day then
        raise exception 'A data final tem de ser igual ou posterior ao início.' using errcode = '22023';
      end if;
    end if;
    if nullif(recurrence ->> 'occurrenceLimit', '') is not null then
      if (recurrence ->> 'occurrenceLimit') !~ '^\d+$' then
        raise exception 'Indica um número de ocorrências entre 1 e 400.' using errcode = '22023';
      end if;
      repeat_limit := (recurrence ->> 'occurrenceLimit')::integer;
      if repeat_limit < 1 or repeat_limit > 400 then
        raise exception 'Indica um número de ocorrências entre 1 e 400.' using errcode = '22023';
      end if;
    end if;
    if repeat_ends_on is not null and repeat_limit is not null then
      raise exception 'Escolhe apenas uma forma de terminar a repetição.' using errcode = '22023';
    end if;
    if event_day < today then
      raise exception 'A repetição tem de começar hoje ou no futuro.' using errcode = '22023';
    end if;
    horizon := (greatest(event_day, today) + interval '12 months')::date;
  end if;

  if p_create then
    if exists (select 1 from tz_private.group_events e where e.id = p_event_id and e.group_id = p_group_id) then return; end if;
    if exists (select 1 from tz_private.group_events e where e.id = p_event_id) then
      raise exception 'O evento está indisponível.' using errcode = '22023';
    end if;
    if recurrence is not null then
      insert into tz_private.group_event_series
        (group_id, title, event_time, location, description, frequency, interval_count, weekdays, anchor_date, materialized_until, ends_on, occurrence_limit)
      values
        (p_group_id, event_title, event_clock, event_location, event_description, repeat_frequency, repeat_interval,
          repeat_weekdays, event_day, event_day, repeat_ends_on, repeat_limit)
      returning id into new_series_id;
      insert into tz_private.group_events (id, group_id, series_id, title, event_date, event_time, location, description)
      values (p_event_id, p_group_id, new_series_id, event_title, event_day, event_clock, event_location, event_description);
      perform tz_private.materialize_event_series(new_series_id, event_day, horizon);
      insert into tz_private.group_event_changes (group_id, event_id, event_title, kind)
      values (p_group_id, p_event_id, event_title, 'created');
      return;
    end if;
    insert into tz_private.group_events (id, group_id, title, event_date, event_time, location, description)
    values (p_event_id, p_group_id, event_title, event_day, event_clock, event_location, event_description);
    insert into tz_private.group_event_changes (group_id, event_id, event_title, kind)
    values (p_group_id, p_event_id, event_title, 'created');
    return;
  end if;

  select * into current_event from tz_private.group_events e
  where e.id = p_event_id and e.group_id = p_group_id for update;
  if not found or current_event.cancelled then
    raise exception 'O evento está indisponível.' using errcode = '22023';
  end if;
  if current_event.series_id is not null then
    select * into current_series from tz_private.group_event_series s where s.id = current_event.series_id for update;
  end if;
  if current_event.series_id is not null and scope = 'occurrence' then
    recurrence := null;
  end if;
  if current_event.event_date < today and scope <> 'occurrence' then
    raise exception 'As ocorrências passadas só podem ser alteradas individualmente.' using errcode = '22023';
  end if;

  if current_event.series_id is null and recurrence is not null then
    insert into tz_private.group_event_series
      (group_id, title, event_time, location, description, frequency, interval_count, weekdays, anchor_date, materialized_until, ends_on, occurrence_limit)
    values
      (p_group_id, event_title, event_clock, event_location, event_description, repeat_frequency, repeat_interval,
        repeat_weekdays, event_day, event_day, repeat_ends_on, repeat_limit)
    returning id into new_series_id;
    update tz_private.group_events e set title = event_title, event_date = event_day, event_time = event_clock,
      location = event_location, description = event_description, series_id = new_series_id, series_exception = false
    where e.id = p_event_id and e.group_id = p_group_id;
    perform tz_private.materialize_event_series(new_series_id, event_day, horizon);
    insert into tz_private.group_event_changes (group_id, event_id, event_title, kind)
    values (p_group_id, p_event_id, event_title, 'updated');
    return;
  end if;

  if scope = 'occurrence' or current_event.series_id is null then
    if current_event.series_id is not null and event_day <> current_event.event_date
      and exists (select 1 from tz_private.group_events e
        where e.series_id = current_event.series_id and e.event_date = event_day and e.id <> p_event_id) then
      raise exception 'Já existe uma ocorrência desta série nessa data.' using errcode = '22023';
    end if;
    update tz_private.group_events e set title = event_title, event_date = event_day, event_time = event_clock,
      location = event_location, description = event_description,
      series_exception = (current_event.series_id is not null)
    where e.id = p_event_id and e.group_id = p_group_id
      and (e.title, e.event_date, e.event_time, e.location, e.description)
        is distinct from (event_title, event_day, event_clock, event_location, event_description);
    if found then
      insert into tz_private.group_event_changes (group_id, event_id, event_title, kind)
      values (p_group_id, p_event_id, event_title, 'updated');
    end if;
    return;
  end if;

  if current_series.id is null then
    raise exception 'A série do evento já não está disponível.' using errcode = '22023';
  end if;
  if event_day < current_event.event_date then
    raise exception 'Escolhe uma data igual ou posterior à ocorrência atual.' using errcode = '22023';
  end if;

  if recurrence is null then
    delete from tz_private.group_events e
    where e.series_id = current_series.id and e.event_date > current_event.event_date;
    update tz_private.group_events e set title = event_title, event_date = event_day, event_time = event_clock,
      location = event_location, description = event_description, series_id = null, series_exception = false
    where e.id = p_event_id and e.group_id = p_group_id;
    update tz_private.group_event_series s
    set ends_on = current_event.event_date - 1, occurrence_limit = null, active = false
    where s.id = current_series.id;
    delete from tz_private.group_event_series s
    where s.id = current_series.id
      and not exists (select 1 from tz_private.group_events e where e.series_id = s.id);
    insert into tz_private.group_event_changes (group_id, event_id, event_title, kind)
    values (p_group_id, p_event_id, event_title, 'updated');
    return;
  end if;

  schedule_changed :=
    repeat_frequency is distinct from current_series.frequency
    or repeat_interval is distinct from current_series.interval_count
    or coalesce(repeat_weekdays, '{}'::smallint[]) is distinct from coalesce(current_series.weekdays, '{}'::smallint[])
    or repeat_ends_on is distinct from current_series.ends_on
    or repeat_limit is distinct from current_series.occurrence_limit
    or event_day is distinct from current_event.event_date;

  if not schedule_changed then
    if scope = 'following' then
      update tz_private.group_events e set title = event_title, event_time = event_clock,
        location = event_location, description = event_description, series_exception = false
      where e.series_id = current_series.id and not e.cancelled and e.event_date >= current_event.event_date;
    else
      update tz_private.group_events e set title = event_title, event_time = event_clock,
        location = event_location, description = event_description, series_exception = false
      where e.series_id = current_series.id and not e.cancelled and e.event_date >= today;
    end if;
    update tz_private.group_event_series s set title = event_title, event_time = event_clock,
      location = event_location, description = event_description
    where s.id = current_series.id;
    insert into tz_private.group_event_changes (group_id, event_id, event_title, kind)
    values (p_group_id, p_event_id, event_title, 'updated');
    return;
  end if;

  delete from tz_private.group_events e
  where e.series_id = current_series.id and e.event_date > current_event.event_date;
  update tz_private.group_event_series s
  set ends_on = current_event.event_date - 1, occurrence_limit = null, active = false
  where s.id = current_series.id;
  insert into tz_private.group_event_series
    (group_id, title, event_time, location, description, frequency, interval_count, weekdays, anchor_date, materialized_until, ends_on, occurrence_limit)
  values
    (p_group_id, event_title, event_clock, event_location, event_description, repeat_frequency, repeat_interval,
      repeat_weekdays, event_day, event_day, repeat_ends_on, repeat_limit)
  returning id into new_series_id;
  update tz_private.group_events e set title = event_title, event_date = event_day, event_time = event_clock,
    location = event_location, description = event_description, series_id = new_series_id, series_exception = false
  where e.id = p_event_id and e.group_id = p_group_id;
  perform tz_private.materialize_event_series(new_series_id, event_day, horizon);
  delete from tz_private.group_event_series s
  where s.id = current_series.id
    and not exists (select 1 from tz_private.group_events e where e.series_id = s.id);
  insert into tz_private.group_event_changes (group_id, event_id, event_title, kind)
  values (p_group_id, p_event_id, event_title, 'updated');
end;
$$;

create function public.tz_cancel_shared_event_scope(p_group_id uuid, p_event_id uuid, p_scope text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  target public.groups;
  current_event tz_private.group_events;
  current_series tz_private.group_event_series;
  cutoff date;
  changed integer := 0;
  today date := (now() at time zone 'Europe/Lisbon')::date;
begin
  if p_scope not in ('occurrence', 'following', 'series') then
    raise exception 'Escolhe o âmbito do cancelamento.' using errcode = '22023';
  end if;
  select * into target from public.groups g where g.id = p_group_id for update;
  if not found or target.archived or not tz_private.can_manage_group_operations(target, actor_id) then
    raise exception 'Só quem gere o grupo pode cancelar o evento.' using errcode = '42501';
  end if;
  select * into current_event from tz_private.group_events e
  where e.id = p_event_id and e.group_id = p_group_id for update;
  if not found then
    raise exception 'O evento está indisponível.' using errcode = '22023';
  end if;
  if current_event.series_id is not null and current_event.event_date < today and p_scope <> 'occurrence' then
    raise exception 'As ocorrências passadas só podem ser canceladas individualmente.' using errcode = '22023';
  end if;
  if p_scope = 'occurrence' or current_event.series_id is null then
    perform public.tz_cancel_shared_event(p_group_id, p_event_id);
    return;
  end if;
  select * into current_series from tz_private.group_event_series s where s.id = current_event.series_id for update;
  if not found then
    perform public.tz_cancel_shared_event(p_group_id, p_event_id);
    return;
  end if;
  cutoff := case when p_scope = 'following' then current_event.event_date
    else today end;
  update tz_private.group_events e set cancelled = true
  where e.series_id = current_series.id and e.event_date >= cutoff and not e.cancelled;
  get diagnostics changed = row_count;
  update tz_private.group_event_series s
  set ends_on = cutoff - 1, occurrence_limit = null, active = false
  where s.id = current_series.id;
  delete from tz_private.group_event_series s
  where s.id = current_series.id
    and not exists (select 1 from tz_private.group_events e where e.series_id = s.id);
  if changed > 0 then
    insert into tz_private.group_event_changes (group_id, event_id, event_title, kind)
    values (p_group_id, p_event_id, current_event.title, 'cancelled');
  end if;
end;
$$;

create or replace function public.tz_shared_calendars()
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
      ), '[]'::jsonb),
      'series', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', s.id, 'frequency', s.frequency, 'interval', s.interval_count,
          'weekdays', coalesce(to_jsonb(s.weekdays), '[]'::jsonb),
          'anchorDate', s.anchor_date, 'endsOn', s.ends_on, 'occurrenceLimit', s.occurrence_limit
        ) order by s.created_at, s.id)
        from tz_private.group_event_series s where s.group_id = g.id
      ), '[]'::jsonb)
    ))
    from public.group_members m join public.groups g on g.id = m.group_id and not g.archived
    left join lateral (
      select jsonb_agg(jsonb_build_object(
        'id', e.id, 'title', e.title, 'date', e.event_date, 'time', coalesce(left(e.event_time::text, 5), ''),
        'location', e.location, 'description', e.description, 'cancelled', e.cancelled,
        'seriesId', e.series_id, 'seriesException', e.series_exception,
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

create function tz_private.extend_event_series()
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  target record;
  today date := (now() at time zone 'Europe/Lisbon')::date;
  horizon date := ((now() at time zone 'Europe/Lisbon')::date + interval '12 months')::date;
begin
  for target in
    select * from tz_private.group_event_series s
    where s.active and (s.ends_on is null or s.ends_on >= today)
  loop
    if target.occurrence_limit is not null
      and (select count(*) from tz_private.group_events e where e.series_id = target.id) >= target.occurrence_limit then
      update tz_private.group_event_series s set active = false where s.id = target.id;
      continue;
    end if;
    perform tz_private.materialize_event_series(target.id, target.materialized_until + 1, horizon);
  end loop;
end;
$$;

revoke all on function tz_private.event_series_dates(date, text, integer, smallint[], date, date),
  tz_private.materialize_event_series(uuid, date, date), tz_private.extend_event_series()
from public, anon, authenticated, service_role;
revoke all on function public.tz_save_shared_event(uuid, uuid, jsonb, boolean),
  public.tz_cancel_shared_event_scope(uuid, uuid, text), public.tz_shared_calendars()
from public, anon, authenticated, service_role;
grant execute on function public.tz_save_shared_event(uuid, uuid, jsonb, boolean),
  public.tz_cancel_shared_event_scope(uuid, uuid, text), public.tz_shared_calendars() to authenticated;

do $$
begin
  if to_regprocedure('cron.schedule(text,text,text)') is not null then
    perform cron.schedule('tz-extend-event-series', '15 2 * * *', 'select tz_private.extend_event_series()');
  end if;
end $$;

notify pgrst, 'reload schema';

commit;



