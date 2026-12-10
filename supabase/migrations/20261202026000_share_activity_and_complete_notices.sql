begin;

create table tz_private.event_posts (
  id uuid primary key,
  group_id uuid not null,
  event_id uuid not null,
  author_id uuid not null,
  author_name text not null,
  body text not null check (body ~ '[^[:space:]]'),
  published_at timestamptz not null default clock_timestamp(),
  edited_at timestamptz,
  foreign key (event_id, group_id) references tz_private.group_events(id, group_id) on delete cascade
);
create index event_posts_group_event_idx on tz_private.event_posts(group_id, event_id, published_at);

create table tz_private.gossip_posts (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 500),
  published_at timestamptz not null default clock_timestamp()
);
create index gossip_posts_group_recent_idx on tz_private.gossip_posts(group_id, published_at desc, id);

-- Receipts enforce the daily limit without storing a link between a member and a post.
create table tz_private.gossip_daily_receipts (
  group_id uuid not null references public.groups(id) on delete cascade,
  user_id uuid not null,
  lisbon_day date not null,
  primary key (group_id, user_id, lisbon_day)
);

alter table tz_private.event_posts enable row level security;
alter table tz_private.gossip_posts enable row level security;
alter table tz_private.gossip_daily_receipts enable row level security;
revoke all on tz_private.event_posts, tz_private.gossip_posts, tz_private.gossip_daily_receipts
  from public, anon, authenticated, service_role;

create function public.tz_group_shared_social(p_group_id uuid, p_section text)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare actor_id uuid := tz_private.require_actor();
begin
  if not exists (select 1 from public.groups g where g.id = p_group_id and not g.archived)
    or not tz_private.is_group_member(p_group_id, actor_id) then
    raise exception 'Só os membros do grupo podem consultar as publicações.' using errcode = '42501';
  end if;

  case p_section
    when 'agenda' then
      return jsonb_build_object('eventPosts', coalesce((
        select jsonb_object_agg(discussion.event_id, discussion.posts) from (
          select p.event_id, jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', p.id, 'text', p.body,
            'authorId', p.author_id, 'authorName', p.author_name, 'publishedAt', p.published_at, 'editedAt', p.edited_at
          )) order by p.published_at, p.id) as posts
          from tz_private.event_posts p where p.group_id = p_group_id group by p.event_id
        ) discussion
      ), '{}'::jsonb));
    when 'gossip' then
      return jsonb_build_object('gossip', coalesce((
        select jsonb_agg(jsonb_build_object('id', p.id, 'text', p.body, 'publishedAt', p.published_at, 'hidden', false)
          order by p.published_at desc, p.id) from tz_private.gossip_posts p where p.group_id = p_group_id
      ), '[]'::jsonb), 'hasGossiped', exists (
        select 1 from tz_private.gossip_daily_receipts r where r.group_id = p_group_id and r.user_id = actor_id
          and r.lisbon_day = (statement_timestamp() at time zone 'Europe/Lisbon')::date
      ));
    else raise exception 'Escolhe uma secção de publicações válida.' using errcode = '22023';
  end case;
end;
$$;

create function public.tz_write_event_post(p_group_id uuid, p_event_id uuid, p_post_id uuid, p_action text, p_text text)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  message text := regexp_replace(coalesce(p_text, ''), '^[[:space:]]+|[[:space:]]+$', '', 'g');
begin
  perform tz_private.lock_election_group(p_group_id, actor_id);
  if p_post_id is null or p_action is null or p_action not in ('create', 'edit', 'delete') then
    raise exception 'Revê a publicação.' using errcode = '22023';
  end if;
  if not exists (select 1 from tz_private.group_events e where e.id = p_event_id and e.group_id = p_group_id) then
    raise exception 'Este evento já não está disponível.' using errcode = '22023';
  end if;
  if p_action <> 'delete' and message = '' then
    raise exception 'Escreve uma publicação para o evento.' using errcode = '22023';
  end if;

  case p_action
    when 'create' then
      insert into tz_private.event_posts (id, group_id, event_id, author_id, author_name, body)
      select p_post_id, p_group_id, p_event_id, actor_id, p.display_name, message from public.profiles p where p.id = actor_id
      on conflict (id) do nothing;
      if found or exists (select 1 from tz_private.event_posts p where p.id = p_post_id and p.group_id = p_group_id
        and p.event_id = p_event_id and p.author_id = actor_id and p.body = message) then return; end if;
    when 'edit' then
      update tz_private.event_posts p set body = message,
        edited_at = case when p.body <> message then clock_timestamp() else p.edited_at end
      where p.id = p_post_id and p.group_id = p_group_id and p.event_id = p_event_id and p.author_id = actor_id;
      if found then return; end if;
    when 'delete' then
      delete from tz_private.event_posts p
      where p.id = p_post_id and p.group_id = p_group_id and p.event_id = p_event_id and p.author_id = actor_id;
      if found then return; end if;
  end case;
  raise exception 'Só podes alterar as tuas publicações.' using errcode = '42501';
end;
$$;

create function public.tz_publish_shared_gossip(p_group_id uuid, p_text text)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  message text := regexp_replace(coalesce(p_text, ''), '^[[:space:]]+|[[:space:]]+$', '', 'g');
  posted_at timestamptz;
begin
  perform tz_private.lock_election_group(p_group_id, actor_id);
  if char_length(message) not between 1 and 500 then
    raise exception 'Escreve uma mensagem com até 500 caracteres.' using errcode = '22023';
  end if;
  posted_at := clock_timestamp();
  insert into tz_private.gossip_daily_receipts (group_id, user_id, lisbon_day)
  values (p_group_id, actor_id, (posted_at at time zone 'Europe/Lisbon')::date) on conflict do nothing;
  if not found then raise exception 'Já publicaste um gossip hoje. Podes voltar amanhã.' using errcode = '22023'; end if;

  insert into tz_private.gossip_posts (group_id, body, published_at) values (p_group_id, message, posted_at);
end;
$$;

revoke all on function public.tz_group_shared_social(uuid, text), public.tz_write_event_post(uuid, uuid, uuid, text, text),
  public.tz_publish_shared_gossip(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.tz_group_shared_social(uuid, text), public.tz_write_event_post(uuid, uuid, uuid, text, text),
  public.tz_publish_shared_gossip(uuid, text) to authenticated;

-- Royal expulsions are final at insertion. Collective decisions are final at update.
create or replace function tz_private.notify_expulsion_result()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if tg_op = 'INSERT' or (old.status = 'open' and new.status in ('expelled', 'rejected')) then
    insert into tz_private.group_publication_notices (group_id, kind, content_id, title, published_at)
    values (new.group_id, 'expulsion-result', new.id,
      new.member_name || case when new.status = 'expelled' then ' · Expulsão aprovada' else ' · Expulsão rejeitada' end,
      new.decided_at)
    on conflict (group_id, kind, content_id) do nothing;
  end if;
  return null;
end;
$$;

create trigger notify_royal_expulsion_result after insert on tz_private.group_expulsions
for each row when (new.model = 'monarchy' and new.status = 'expelled') execute function tz_private.notify_expulsion_result();

insert into tz_private.group_publication_notices (group_id, kind, content_id, title, published_at)
select e.group_id, 'expulsion-result', e.id, e.member_name || ' · Expulsão aprovada', e.decided_at
from tz_private.group_expulsions e where e.model = 'monarchy' and e.status = 'expelled' and e.decided_at is not null
on conflict (group_id, kind, content_id) do nothing;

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
      select 1 from tz_private.group_elections e where e.group_id = p_group.id and e.status = 'applied'
        and e.closed_at = p_group.leadership_started_at
        and ((e.purpose = 'leadership' and e.from_model = 'presidential') or (e.purpose = 'model' and e.proposed_model = 'presidential'))
    ) and not exists (
      select 1 from tz_private.council_elections e where e.group_id = p_group.id and e.mandate_started_at = p_group.leadership_started_at
    );
$$;

create function public.tz_official_notifications_with_model_changes()
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  existing_notices jsonb;
  target public.groups;
  checked_at timestamptz := statement_timestamp();
begin
  for target in select g.* from public.group_members m
    join public.groups g on g.id = m.group_id and not g.archived
    where m.user_id = actor_id and exists (select 1 from tz_private.group_elections e where e.group_id = g.id
      and e.purpose = 'model' and e.status = 'open' and e.closes_at <= checked_at)
    order by g.id limit 100 for update of g skip locked
  loop
    perform tz_private.advance_group_election(target);
  end loop;

  existing_notices := public.tz_official_notifications_with_agenda_polls();

  return coalesce((
    with members as (
      select g as group_record, g.id, g.name, m.joined_at from public.group_members m
      join public.groups g on g.id = m.group_id and not g.archived where m.user_id = actor_id
    ), model_notices as (
      select m.id as group_id, m.name as group_name, e.id,
        case when e.status = 'open' then 'model-election-open' else 'model-election-result' end as kind,
        concat(case e.proposed_model when 'presidential' then 'Presidencial' when 'monarchy' then 'República com rei' else 'Anarquia' end,
          case e.status when 'applied' then ' · Proposta aprovada' when 'rejected' then ' · Proposta rejeitada' end) as title,
        coalesce(e.closed_at, e.opened_at) as published_at, null::text as target_id
      from members m join tz_private.group_elections e on e.group_id = m.id and e.purpose = 'model'
      where (e.status = 'open' and e.closes_at > checked_at and exists (select 1 from tz_private.election_voters v
        where v.election_id = e.id and v.user_id = actor_id)) or e.closed_at >= m.joined_at
      union all
      select m.id, m.name, e.id, 'council-nominations-needed', 'Escolhe os titulares para votação individual', e.closed_at, 'council-nominations'
      from members m join tz_private.group_elections e on e.group_id = m.id and e.purpose = 'model'
        and e.proposed_model = 'presidential' and e.status = 'applied' and e.closed_at = (m.group_record).leadership_started_at
      where tz_private.group_leader_id((m.group_record).model, (m.group_record).roles) = actor_id
        and tz_private.initial_council_nominee_count(m.group_record) is not null
    ), notices as (
      select old.notice, (old.notice ->> 'publishedAt')::timestamptz as published_at, old.notice ->> 'contentId' as content_id
      from jsonb_array_elements(existing_notices) old(notice)
      union all
      select jsonb_strip_nulls(jsonb_build_object('groupId', group_id, 'groupName', group_name, 'kind', kind,
        'contentId', id, 'title', title, 'publishedAt', published_at, 'targetId', target_id)), published_at, id::text from model_notices
    )
    select jsonb_agg(notice order by published_at desc, content_id, notice ->> 'kind')
    from (select * from notices order by published_at desc, content_id, notice ->> 'kind' limit 100) recent
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.tz_official_notifications_with_model_changes() from public, anon, authenticated, service_role;
grant execute on function public.tz_official_notifications_with_model_changes() to authenticated;

notify pgrst, 'reload schema';

commit;
