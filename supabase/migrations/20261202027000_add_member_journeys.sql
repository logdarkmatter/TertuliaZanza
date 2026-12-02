begin;

create table tz_private.group_member_journey_events (
  id bigint generated always as identity primary key,
  group_id uuid not null references public.groups(id) on delete cascade,
  member_id uuid not null,
  kind text not null check (kind in ('joined', 'left', 'office-assigned', 'office-ended', 'office-recorded')),
  title text,
  occurred_at timestamptz not null,
  check ((title is not null) = (kind in ('office-assigned', 'office-ended', 'office-recorded')))
);

create index group_member_journey_lookup
  on tz_private.group_member_journey_events(group_id, member_id, occurred_at desc, id desc);
alter table tz_private.group_member_journey_events enable row level security;
revoke all on tz_private.group_member_journey_events from public, anon, authenticated, service_role;

-- Keep the role key stable while a holder serves in the same office.
create function tz_private.journey_offices(p_roles jsonb, p_delegate uuid, p_model text)
returns table(office_key text, member_id uuid, title text)
language sql immutable set search_path = ''
as $$
  select coalesce(role ->> 'id', (role ->> 'kind') || ':' || (role ->> 'title')),
    (role ->> 'personId')::uuid, role ->> 'title'
  from jsonb_array_elements(p_roles) role where role ->> 'personId' is not null and role ->> 'title' is not null
  union all
  select 'delegate', p_delegate, case when p_model = 'monarchy' then 'Regente' else 'Presidente interino' end
  where p_delegate is not null and p_model in ('presidential', 'monarchy');
$$;

insert into tz_private.group_member_journey_events (group_id, member_id, kind, occurred_at)
select m.group_id, m.user_id, 'joined', m.joined_at from public.group_members m;

-- A historical snapshot establishes that a person appears in the outgoing executive.
insert into tz_private.group_member_journey_events (group_id, member_id, kind, title, occurred_at)
select h.group_id, office.member_id, 'office-recorded', office.title, h.ended_at
from tz_private.group_handovers h
cross join lateral tz_private.journey_offices(h.snapshot -> 'roles', (h.snapshot ->> 'delegateId')::uuid, h.snapshot ->> 'model') office;

create function tz_private.record_member_journey_membership()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    insert into tz_private.group_member_journey_events (group_id, member_id, kind, occurred_at)
    values (new.group_id, new.user_id, 'joined', new.joined_at);
  elsif exists (select 1 from public.groups g where g.id = old.group_id) then
    insert into tz_private.group_member_journey_events (group_id, member_id, kind, occurred_at)
    values (old.group_id, old.user_id, 'left', clock_timestamp());
  end if;
  return null;
end;
$$;

create trigger record_member_journey_membership after insert or delete on public.group_members
for each row execute function tz_private.record_member_journey_membership();

create function tz_private.record_member_journey_offices()
returns trigger language plpgsql set search_path = ''
as $$
declare changed_at timestamptz := clock_timestamp();
begin
  if tg_op = 'INSERT' then
    insert into tz_private.group_member_journey_events (group_id, member_id, kind, title, occurred_at)
    select new.id, office.member_id, 'office-assigned', office.title, new.created_at
    from tz_private.journey_offices(new.roles, new.delegate_id, new.model) office;
    return null;
  end if;

  with previous_offices as (
    select * from tz_private.journey_offices(old.roles, old.delegate_id, old.model)
  ), current_offices as (
    select * from tz_private.journey_offices(new.roles, new.delegate_id, new.model)
  ), changes as (
    select before.member_id, before.title, 'office-ended'::text as kind
    from previous_offices before left join current_offices after using (office_key, member_id)
    where after.member_id is null
    union all
    select after.member_id, after.title, 'office-assigned'
    from current_offices after left join previous_offices before using (office_key, member_id)
    where before.member_id is null
  )
  insert into tz_private.group_member_journey_events (group_id, member_id, kind, title, occurred_at)
  select new.id, change.member_id, change.kind, change.title, changed_at from changes change;
  return null;
end;
$$;

create trigger record_member_journey_offices after insert or update of roles, delegate_id, model on public.groups
for each row execute function tz_private.record_member_journey_offices();

create function public.tz_group_member_journeys(p_group_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare actor_id uuid := tz_private.require_actor();
begin
  if not exists (select 1 from public.groups g where g.id = p_group_id and not g.archived)
    or not tz_private.is_group_member(p_group_id, actor_id) then
    raise exception 'O percurso está reservado aos membros do grupo.' using errcode = '42501';
  end if;

  return coalesce((
    select jsonb_object_agg(m.user_id, jsonb_build_object('joinedAt', m.joined_at, 'events', coalesce((
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', e.id::text, 'kind', e.kind,
        'title', e.title, 'occurredAt', e.occurred_at)) order by e.occurred_at desc, e.id desc)
      from tz_private.group_member_journey_events e where e.group_id = m.group_id and e.member_id = m.user_id
    ), '[]'::jsonb)))
    from public.group_members m where m.group_id = p_group_id
  ), '{}'::jsonb);
end;
$$;

revoke all on function tz_private.journey_offices(jsonb, uuid, text), tz_private.record_member_journey_membership(),
  tz_private.record_member_journey_offices(), public.tz_group_member_journeys(uuid) from public, anon, authenticated, service_role;
grant execute on function public.tz_group_member_journeys(uuid) to authenticated;

notify pgrst, 'reload schema';

commit;
