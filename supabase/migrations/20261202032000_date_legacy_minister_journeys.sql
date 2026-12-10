begin;

alter table tz_private.legacy_minister_assignments add column recorded_on date;

-- Use the requested journey date for recovered records without a verified appointment date.
update tz_private.legacy_minister_assignments set recorded_on = date '2026-12-02';

alter table tz_private.legacy_minister_assignments alter column recorded_on set not null;

create or replace function public.tz_group_member_journeys_with_current_ministers(p_group_id uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_object_agg(member.id, jsonb_set(member.journey, '{events}',
    coalesce(timeline.events, '[]'::jsonb))), '{}'::jsonb)
  from jsonb_each(public.tz_group_member_journeys_with_appointments(p_group_id)) as member(id, journey)
  cross join lateral (
    select jsonb_agg(entry.event order by entry.occurred_at desc, entry.position nulls last, entry.event ->> 'id') as events
    from (
      select original.event, (original.event ->> 'occurredAt')::timestamptz as occurred_at, original.position
      from jsonb_array_elements(member.journey -> 'events') with ordinality as original(event, position)
      union all
      select jsonb_build_object('id', 'minister-baseline:' || assignment.office_id, 'kind', 'minister-recorded',
        'title', assignment.title, 'occurredAt', assignment.recorded_on),
        assignment.recorded_on::timestamp at time zone 'Europe/Lisbon', null::bigint
      from tz_private.legacy_minister_assignments assignment
      where assignment.group_id = p_group_id and assignment.member_id = member.id::uuid
    ) entry
  ) timeline;
$$;

notify pgrst, 'reload schema';

commit;
