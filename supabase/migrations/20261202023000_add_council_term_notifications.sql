begin;

create table tz_private.council_term_ends (
  group_id uuid not null references public.groups(id) on delete cascade,
  started_at timestamptz not null,
  ended_at timestamptz not null,
  primary key (group_id, started_at)
);

alter table tz_private.council_term_ends enable row level security;
revoke all on table tz_private.council_term_ends from public, anon, authenticated, service_role;

-- Preserve the end of the former Council after the group's schedule or leadership changes.
create function tz_private.record_council_term_end()
returns trigger language plpgsql set search_path = ''
as $$
declare
  previous_start timestamptz := tz_private.group_term_start(old);
  previous_end timestamptz;
  changed_at timestamptz := clock_timestamp();
begin
  if previous_start is null then return null; end if;

  if new.model <> 'presidential' or (new.leadership_started_at is distinct from old.leadership_started_at and (
    tz_private.group_leader_id(new.model, new.roles) is null or
    new.presidential_term_started_at is distinct from previous_start
  )) then
    previous_end := least(tz_private.group_term_end(previous_start, old.term_months),
      coalesce(new.leadership_started_at, changed_at));
  else
    -- A confidence motion can already be visible to the term helper in this trigger.
    if new.presidential_term_started_at is distinct from old.presidential_term_started_at
      and new.leadership_started_at is not distinct from old.leadership_started_at then
      previous_start := coalesce(old.presidential_term_started_at, old.leadership_started_at, old.created_at);
    end if;
    previous_end := tz_private.group_term_end(previous_start, old.term_months);
    if previous_end > changed_at then return null; end if;
  end if;

  insert into tz_private.council_term_ends (group_id, started_at, ended_at)
  values (old.id, previous_start, previous_end) on conflict do nothing;
  return null;
end;
$$;

create trigger record_council_term_end
after update of model, leadership_started_at, presidential_term_started_at, term_months on public.groups
for each row when (old.model = 'presidential') execute function tz_private.record_council_term_end();

revoke all on function tz_private.record_council_term_end() from public, anon, authenticated, service_role;

create function public.tz_official_notifications_with_council_terms()
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  existing_notices jsonb := public.tz_official_notifications_with_term_settings();
begin
  return coalesce((
    with members as (
      select g as group_record, g.id, g.name, member.joined_at, tz_private.group_term_start(g) as term_start
      from public.group_members member
      join public.groups g on g.id = member.group_id and not g.archived
      where member.user_id = actor_id
    ), term_ends as (
      select member.id as group_id, member.name as group_name, member.joined_at, ended.started_at, ended.ended_at
      from members member join tz_private.council_term_ends ended on ended.group_id = member.id
      union all
      select member.id, member.name, member.joined_at, member.term_start,
        tz_private.group_term_end(member.term_start, (member.group_record).term_months)
      from members member
      where (member.group_record).model = 'presidential' and not exists (
        select 1 from tz_private.council_term_ends ended
        where ended.group_id = member.id and ended.started_at = member.term_start
      )
    ), council_notices as (
      select group_id, group_name, 'council-term-ended' as kind, extract(epoch from started_at)::text as content_id,
        'council-term' as target_id, 'Terminou a ' || to_char(ended_at at time zone 'Europe/Lisbon', 'DD/MM/YYYY') as title,
        ended_at as published_at
      from term_ends where ended_at <= statement_timestamp() and ended_at >= joined_at
      union all
      select member.id, member.name, 'council-nominations-needed', election.id::text, 'council-nominations',
        'Escolhe os titulares para votação individual', election.closed_at
      from members member
      join tz_private.group_elections election on election.group_id = member.id and election.purpose = 'leadership'
        and election.status = 'applied' and election.from_model = 'presidential'
        and election.closed_at = (member.group_record).leadership_started_at
      where tz_private.group_leader_id((member.group_record).model, (member.group_record).roles) = actor_id
        and tz_private.initial_council_nominee_count(member.group_record) is not null
    ), notices as (
      select existing.notice, (existing.notice ->> 'publishedAt')::timestamptz as published_at,
        existing.notice ->> 'contentId' as content_id
      from jsonb_array_elements(existing_notices) existing(notice)
      union all
      select jsonb_build_object('groupId', group_id, 'groupName', group_name, 'kind', kind, 'contentId', content_id,
        'targetId', target_id, 'title', title, 'publishedAt', published_at), published_at, content_id
      from council_notices
    )
    select jsonb_agg(notice order by published_at desc, content_id, notice ->> 'kind')
    from (select * from notices order by published_at desc, content_id, notice ->> 'kind' limit 100) recent
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.tz_official_notifications_with_council_terms() from public, anon, authenticated, service_role;
grant execute on function public.tz_official_notifications_with_council_terms() to authenticated;

notify pgrst, 'reload schema';

commit;
