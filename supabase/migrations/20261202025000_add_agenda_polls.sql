begin;

create table tz_private.agenda_polls (
  id uuid primary key,
  group_id uuid not null references public.groups(id) on delete cascade,
  event_id uuid,
  question text not null check (char_length(question) between 1 and 160),
  options text[] not null check (cardinality(options) between 2 and 8),
  totals bigint[] not null check (cardinality(totals) = cardinality(options)),
  opened_at timestamptz not null,
  closes_at timestamptz not null check (closes_at > opened_at),
  foreign key (event_id, group_id) references tz_private.group_events(id, group_id)
);

create index agenda_polls_group_closes_idx on tz_private.agenda_polls(group_id, closes_at desc);

-- Receipts track eligibility and participation. The option is stored only as an aggregate count.
create table tz_private.agenda_poll_voters (
  poll_id uuid not null references tz_private.agenda_polls(id) on delete cascade,
  user_id uuid not null,
  has_voted boolean not null default false,
  primary key (poll_id, user_id)
);

alter table tz_private.agenda_polls enable row level security;
alter table tz_private.agenda_poll_voters enable row level security;
revoke all on table tz_private.agenda_polls, tz_private.agenda_poll_voters from public, anon, authenticated, service_role;

create function public.tz_open_agenda_poll(p_group_id uuid, p_poll_id uuid, p_question text,
  p_options text[], p_duration_hours integer, p_event_id uuid default null)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  target public.groups := tz_private.lock_election_group(p_group_id, actor_id);
  question_text text := regexp_replace(p_question, '^[[:space:]]+|[[:space:]]+$', '', 'g');
  labels text[];
  opened timestamptz;
begin
  if not tz_private.can_manage_group_operations(target, actor_id) then
    raise exception 'Só quem pode gerir a agenda pode abrir uma votação.' using errcode = '42501';
  end if;

  if coalesce(char_length(question_text), 0) not between 1 and 160 then
    raise exception 'Escreve uma pergunta com até 160 caracteres.' using errcode = '22023';
  end if;
  if p_duration_hours is null or p_duration_hours not between 1 and 720 then
    raise exception 'Escolhe um prazo entre 1 e 720 horas.' using errcode = '22023';
  end if;
  if p_poll_id is null or coalesce(cardinality(p_options), 0) not between 2 and 8 or array_ndims(p_options) <> 1 then
    raise exception 'Adiciona entre duas e oito opções.' using errcode = '22023';
  end if;

  select array_agg(regexp_replace(label, '^[[:space:]]+|[[:space:]]+$', '', 'g') order by position)
  into labels from unnest(p_options) with ordinality as choices(label, position);
  if exists (select 1 from unnest(labels) label where coalesce(char_length(label), 0) not between 1 and 120)
    or (select count(distinct lower(label)) from unnest(labels) label) <> cardinality(labels) then
    raise exception 'Escreve opções diferentes, com até 120 caracteres cada.' using errcode = '22023';
  end if;
  if p_event_id is not null and not exists (
    select 1 from tz_private.group_events e where e.id = p_event_id and e.group_id = p_group_id and not e.cancelled
  ) then
    raise exception 'Escolhe um evento disponível neste grupo.' using errcode = '22023';
  end if;

  opened := clock_timestamp();
  insert into tz_private.agenda_polls (id, group_id, event_id, question, options, totals, opened_at, closes_at)
  values (p_poll_id, p_group_id, p_event_id, question_text, labels, array_fill(0::bigint, array[cardinality(labels)]),
    opened, opened + make_interval(hours => p_duration_hours))
  on conflict (id) do nothing;
  if not found then
    if not exists (select 1 from tz_private.agenda_polls p where p.id = p_poll_id and p.group_id = p_group_id) then
      raise exception 'Não foi possível guardar a votação.' using errcode = '22023';
    end if;
    return;
  end if;

  insert into tz_private.agenda_poll_voters (poll_id, user_id)
  select p_poll_id, m.user_id from public.group_members m where m.group_id = p_group_id;
end;
$$;

create function public.tz_vote_agenda_poll(p_group_id uuid, p_poll_id uuid, p_option integer)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  poll tz_private.agenda_polls;
begin
  perform tz_private.lock_election_group(p_group_id, actor_id);
  select * into poll from tz_private.agenda_polls p where p.id = p_poll_id and p.group_id = p_group_id;
  if not found or poll.closes_at <= clock_timestamp() then
    raise exception 'Esta votação já não está aberta.' using errcode = '22023';
  end if;
  if p_option is null or p_option not between 1 and cardinality(poll.options) then
    raise exception 'Escolhe uma opção desta votação.' using errcode = '22023';
  end if;

  update tz_private.agenda_poll_voters set has_voted = true
  where poll_id = p_poll_id and user_id = actor_id and not has_voted;
  if not found then
    raise exception 'Já votaste ou entraste no grupo depois da abertura.' using errcode = '42501';
  end if;
  update tz_private.agenda_polls set totals[p_option] = poll.totals[p_option] + 1 where id = p_poll_id;
end;
$$;

create function public.tz_group_agenda_polls(p_group_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  target public.groups;
  checked_at timestamptz;
begin
  -- Read after any concurrent vote holding the group lock has committed.
  select g.* into target from public.groups g where g.id = p_group_id and not g.archived for share;
  if not found or not tz_private.is_group_member(p_group_id, actor_id) then
    raise exception 'As votações da agenda estão reservadas aos membros do grupo.' using errcode = '42501';
  end if;
  checked_at := clock_timestamp();

  return jsonb_build_object('canOpen', tz_private.can_manage_group_operations(target, actor_id), 'polls', coalesce((
    select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'id', poll.id, 'eventId', poll.event_id, 'question', poll.question, 'options', poll.options,
      'closesAt', poll.closes_at, 'open', poll.closes_at > checked_at,
      'eligible', voter.user_id is not null, 'hasVoted', coalesce(voter.has_voted, false),
      'totals', case when poll.closes_at <= checked_at then poll.totals end
    )) order by (poll.closes_at > checked_at) desc,
      case when poll.closes_at > checked_at then poll.closes_at end, poll.closes_at desc, poll.id)
    from tz_private.agenda_polls poll
    left join tz_private.agenda_poll_voters voter on voter.poll_id = poll.id and voter.user_id = actor_id
    where poll.group_id = p_group_id
  ), '[]'::jsonb));
end;
$$;

create function public.tz_official_notifications_with_agenda_polls()
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  existing_notices jsonb := public.tz_official_notifications_with_council_terms();
  checked_at timestamptz := statement_timestamp();
begin
  return coalesce((
    with poll_notices as (
      select g.id as group_id, g.name as group_name, p.id, p.event_id, p.question,
        case when p.closes_at > checked_at then 'agenda-poll-open' else 'agenda-poll-result' end as kind,
        case when p.closes_at > checked_at then p.opened_at else p.closes_at end as published_at
      from public.group_members m join public.groups g on g.id = m.group_id and not g.archived
      join tz_private.agenda_polls p on p.group_id = g.id
      where m.user_id = actor_id and (
        (p.closes_at > checked_at and exists (
          select 1 from tz_private.agenda_poll_voters v where v.poll_id = p.id and v.user_id = actor_id
        )) or p.closes_at between m.joined_at and checked_at
      )
    ), notices as (
      select existing.notice, (existing.notice ->> 'publishedAt')::timestamptz as published_at,
        existing.notice ->> 'contentId' as content_id
      from jsonb_array_elements(existing_notices) existing(notice)
      union all
      select jsonb_strip_nulls(jsonb_build_object('groupId', group_id, 'groupName', group_name, 'kind', kind,
        'contentId', id, 'eventId', event_id, 'title', question, 'publishedAt', published_at)), published_at, id::text
      from poll_notices
    )
    select jsonb_agg(notice order by published_at desc, content_id, notice ->> 'kind')
    from (select * from notices order by published_at desc, content_id, notice ->> 'kind' limit 100) recent
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.tz_open_agenda_poll(uuid, uuid, text, text[], integer, uuid),
  public.tz_vote_agenda_poll(uuid, uuid, integer), public.tz_group_agenda_polls(uuid),
  public.tz_official_notifications_with_agenda_polls() from public, anon, authenticated, service_role;
grant execute on function public.tz_open_agenda_poll(uuid, uuid, text, text[], integer, uuid),
  public.tz_vote_agenda_poll(uuid, uuid, integer), public.tz_group_agenda_polls(uuid),
  public.tz_official_notifications_with_agenda_polls() to authenticated;

notify pgrst, 'reload schema';

commit;
