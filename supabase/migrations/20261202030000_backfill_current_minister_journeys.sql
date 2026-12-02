begin;

create table tz_private.legacy_minister_assignments (
  group_id uuid not null references public.groups(id) on delete cascade,
  member_id uuid not null,
  office_id text not null,
  title text not null,
  primary key (group_id, member_id, office_id)
);

alter table tz_private.legacy_minister_assignments enable row level security;
revoke all on tz_private.legacy_minister_assignments from public, anon, authenticated, service_role;

-- Earlier executives stored the holder on the office without recording a nomination date.
-- Capture those seats once so they stay in the journey after the holders leave office.
insert into tz_private.legacy_minister_assignments (group_id, member_id, office_id, title)
select g.id, member.user_id, role ->> 'id', role ->> 'title'
from public.groups g
cross join lateral jsonb_array_elements(g.roles) role
join public.group_members member on member.group_id = g.id and member.user_id::text = role ->> 'personId'
left join lateral (
  select event.kind
  from tz_private.group_member_journey_events event
  where event.group_id = g.id and event.member_id = member.user_id and event.title = role ->> 'title'
    and event.kind in ('office-assigned', 'office-ended')
  order by event.occurred_at desc, event.id desc
  limit 1
) last_change on true
where g.model = 'presidential' and not g.archived and role ->> 'kind' = 'minister'
  and role ->> 'id' is not null and role ->> 'title' is not null
  and last_change.kind is distinct from 'office-assigned'
  and not exists (
    select 1
    from tz_private.council_terms term
    join tz_private.council_elections election on election.id = term.election_id and election.closed_at is not null
    join tz_private.council_nominees nominee on nominee.election_id = election.id
      and nominee.role_id = term.role_id and nominee.member_id = term.member_id and nominee.outcome = 'approved'
    where term.group_id = g.id and term.member_id = member.user_id and term.role_id::text = role ->> 'id'
  );

create function public.tz_group_member_journeys_with_current_ministers(p_group_id uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_object_agg(member.id, jsonb_set(member.journey, '{events}',
    coalesce(legacy.events, '[]'::jsonb) || (member.journey -> 'events'))), '{}'::jsonb)
  from jsonb_each(public.tz_group_member_journeys_with_appointments(p_group_id)) as member(id, journey)
  left join lateral (
    select jsonb_agg(jsonb_build_object('id', 'minister-baseline:' || assignment.office_id,
      'kind', 'minister-recorded', 'title', assignment.title) order by assignment.title, assignment.office_id) as events
    from tz_private.legacy_minister_assignments assignment
    where assignment.group_id = p_group_id and assignment.member_id = member.id::uuid
  ) legacy on true;
$$;

revoke all on function public.tz_group_member_journeys_with_current_ministers(uuid) from public, anon, authenticated, service_role;
grant execute on function public.tz_group_member_journeys_with_current_ministers(uuid) to authenticated;

notify pgrst, 'reload schema';

commit;

select count(distinct group_id) as groups_updated, count(*) as minister_assignments_backfilled
from tz_private.legacy_minister_assignments;
