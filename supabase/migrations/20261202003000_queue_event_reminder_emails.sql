create function public.tz_claim_event_reminders()
returns setof uuid
language sql volatile security definer set search_path = ''
as $$
  with eligible as (
    select e.id as event_id, r.user_id, e.starts_at
    from tz_private.group_events e
    join public.groups g on g.id = e.group_id and not g.archived
    join tz_private.group_event_responses r on r.event_id = e.id and r.response = 'yes'
    join auth.users u on u.id = r.user_id and u.email_confirmed_at is not null and length(u.email) > 0
    left join tz_private.event_reminder_deliveries d
      on d.event_id = e.id and d.user_id = r.user_id and d.starts_at = e.starts_at
    where not e.cancelled and e.starts_at > now() and e.starts_at <= now() + interval '24 hours'
      and (d.event_id is null or (d.sent_at is null and d.attempts < 5 and d.due_again_at <= now()))
    order by e.starts_at, e.id, r.user_id
    limit 10
  )
  insert into tz_private.event_reminder_deliveries as d
    (event_id, user_id, starts_at, claim_id, due_again_at, attempts)
  select event_id, user_id, starts_at, gen_random_uuid(), now() + interval '10 minutes', 1 from eligible
  on conflict (event_id, user_id, starts_at) do update
  set claim_id = excluded.claim_id, due_again_at = excluded.due_again_at, attempts = d.attempts + 1
  where d.sent_at is null and d.attempts < 5 and d.due_again_at <= now()
  returning claim_id;
$$;

create function public.tz_load_event_reminder(p_claim_id uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'address', u.email, 'eventId', e.id, 'groupId', g.id, 'title', e.title,
    'groupName', g.name, 'startsAt', e.starts_at, 'location', e.location,
    'messageId', concat(e.id, '.', r.user_id, '.', floor(extract(epoch from e.starts_at)))
  )
  from tz_private.event_reminder_deliveries d
  join tz_private.group_events e on e.id = d.event_id and e.starts_at = d.starts_at and not e.cancelled
  join public.groups g on g.id = e.group_id and not g.archived
  join tz_private.group_event_responses r on r.event_id = e.id and r.user_id = d.user_id and r.response = 'yes'
  join auth.users u on u.id = r.user_id and u.email_confirmed_at is not null and length(u.email) > 0
  where d.claim_id = p_claim_id and d.due_again_at > now() and d.sent_at is null
    and e.starts_at > now() and e.starts_at <= now() + interval '24 hours';
$$;

create function public.tz_complete_event_reminder(p_claim_id uuid)
returns void
language sql volatile security definer set search_path = ''
as $$
  update tz_private.event_reminder_deliveries
  set sent_at = statement_timestamp()
  where claim_id = p_claim_id and sent_at is null;
$$;

revoke all on function public.tz_claim_event_reminders(), public.tz_load_event_reminder(uuid),
  public.tz_complete_event_reminder(uuid) from public, anon, authenticated, service_role;
grant execute on function public.tz_claim_event_reminders(), public.tz_load_event_reminder(uuid),
  public.tz_complete_event_reminder(uuid) to service_role;

notify pgrst, 'reload schema';
