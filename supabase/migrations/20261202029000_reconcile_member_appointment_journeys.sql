begin;

create function public.tz_group_member_journeys_with_appointments(p_group_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  target public.groups;
begin
  select g.* into target from public.groups g where g.id = p_group_id and not g.archived;
  if not found or not tz_private.is_group_member(p_group_id, actor_id) then
    raise exception 'O percurso está reservado aos membros do grupo.' using errcode = '42501';
  end if;

  return coalesce((
    with activated_nomination as (
      select d.id, d.created_by, d.nominee_id
      from tz_private.presidential_drafts d where d.activated_group_id = p_group_id and d.status = 'activated'
    ), presidential_starts as (
      select h.snapshot ->> 'startedAt' as started_at, tz_private.group_leader_id('presidential', h.snapshot -> 'roles') as member_id
      from tz_private.group_handovers h where h.group_id = p_group_id and h.snapshot ->> 'model' = 'presidential'
      union
      select coalesce(target.leadership_started_at, target.created_at)::text,
        tz_private.group_leader_id(target.model, target.roles) where target.model = 'presidential'
    ), appointments as (
      select 'draft:' || draft.id as id, draft.nominee_id as member_id, 'first-president-confirmed' as kind,
        'Presidente' as title, target.created_at as occurred_at
      from activated_nomination draft where draft.nominee_id is not null
      union all
      select distinct 'founding:' || target.id, s.member_id, 'founding-president', 'Presidente', target.created_at
      from presidential_starts s where s.started_at::timestamptz = target.created_at and s.member_id is not null
        and not exists (select 1 from activated_nomination)
      union all
      select 'presidential-election:' || e.id, case e.purpose when 'model' then e.proposed_leader_id else o.candidate_id end,
        case e.purpose when 'model' then 'president-model-election' else 'president-elected' end, 'Presidente', e.closed_at
      from tz_private.group_elections e left join tz_private.election_options o on o.election_id = e.id and o.id = e.winner_id
      where e.group_id = p_group_id and e.status = 'applied' and e.closed_at is not null
        and ((e.purpose = 'leadership' and e.from_model = 'presidential' and o.candidate_id is not null)
          or (e.purpose = 'model' and e.proposed_model = 'presidential' and e.proposed_leader_id is not null))
      union all
      select distinct 'handover:' || h.id, s.member_id, 'president-handover', 'Presidente', h.ended_at
      from tz_private.group_handovers h join presidential_starts s on s.started_at::timestamptz = h.ended_at
      where h.group_id = p_group_id and h.snapshot ->> 'change' = 'handover' and h.snapshot ->> 'model' = 'presidential'
        and s.member_id is not null
      union all
      select 'council-nominee:' || nominee.id, nominee.member_id, 'minister-approved', nominee.office_title, election.closed_at
      from tz_private.council_elections election join tz_private.council_nominees nominee on nominee.election_id = election.id
      where election.group_id = p_group_id and election.closed_at is not null and nominee.outcome = 'approved'
    ), placeholder_offices as (
      -- Draft activation creates the group with the founder before swapping to the confirmed nominee in the same transaction.
      select initial.id as started_id, finished.id as ended_id
      from activated_nomination draft join tz_private.group_member_journey_events initial
        on initial.group_id = p_group_id and initial.member_id = draft.created_by and initial.kind = 'office-assigned'
        and initial.title = 'Presidente' and initial.occurred_at = target.created_at
      left join lateral (
        select e.id from tz_private.group_member_journey_events e
        where e.group_id = p_group_id and e.member_id = draft.created_by and e.kind = 'office-ended'
          and e.title = 'Presidente' and e.occurred_at >= initial.occurred_at
        order by e.occurred_at, e.id limit 1
      ) finished on true
    ), replaced_assignments as (
      -- Elections record the closing time. The ledger records the same workflow a little later when the offices are written.
      select nearby.id from appointments appointment cross join lateral (
        select e.id from tz_private.group_member_journey_events e
        where e.group_id = p_group_id and e.member_id = appointment.member_id and e.kind = 'office-assigned'
          and e.title = appointment.title and e.occurred_at between appointment.occurred_at and appointment.occurred_at + interval '30 seconds'
        order by e.occurred_at, e.id limit 1
      ) nearby
    ), timeline as (
      select e.id::text as id, e.member_id, e.kind, e.title, e.occurred_at, e.id as ledger_order
      from tz_private.group_member_journey_events e where e.group_id = p_group_id
        and not exists (select 1 from placeholder_offices p where e.id = p.started_id or e.id = p.ended_id)
        and not exists (select 1 from replaced_assignments r where e.id = r.id)
      union all
      select a.id, a.member_id, a.kind, a.title, a.occurred_at, null::bigint from appointments a
    )
    select jsonb_object_agg(m.user_id, jsonb_build_object('joinedAt', m.joined_at, 'events', coalesce((
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', e.id, 'kind', e.kind,
        'title', e.title, 'occurredAt', e.occurred_at)) order by e.occurred_at desc, e.ledger_order desc nulls last, e.id)
      from timeline e where e.member_id = m.user_id
    ), '[]'::jsonb)))
    from public.group_members m where m.group_id = p_group_id
  ), '{}'::jsonb);
end;
$$;

revoke all on function public.tz_group_member_journeys_with_appointments(uuid) from public, anon, authenticated, service_role;
grant execute on function public.tz_group_member_journeys_with_appointments(uuid) to authenticated;

notify pgrst, 'reload schema';

commit;
