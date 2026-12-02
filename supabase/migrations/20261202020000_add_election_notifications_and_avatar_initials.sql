begin;

alter table public.profiles add column avatar_initials text
  check (avatar_initials is null or avatar_initials ~ '^[[:alpha:]]{1,4}$');
grant select (avatar_initials), update (avatar_initials) on table public.profiles to authenticated;

create or replace function tz_private.profile_identity(profile_id uuid)
returns jsonb language sql stable set search_path = ''
as $$
  select jsonb_build_object(
    'id', person.id,
    'name', person.display_name,
    'initials', coalesce(person.avatar_initials,
      upper(left(names.parts[1], 1) || case when cardinality(names.parts) > 1 then left(names.parts[cardinality(names.parts)], 1) else '' end)),
    'color', '#d7e3ca'
  )
  from public.profiles person
  cross join lateral (select regexp_split_to_array(btrim(person.display_name), '[[:space:]]+') as parts) names
  where person.id = $1;
$$;

-- Existing open rounds start showing in the bell when this migration is applied.
alter table tz_private.council_elections add column opened_at timestamptz not null default statement_timestamp();

create function public.tz_official_notifications_with_elections()
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  existing_notices jsonb := public.tz_official_notifications_with_admissions();
  target public.groups;
  presidential_deadline timestamptz;
  council_deadline timestamptz;
  checked_at timestamptz := statement_timestamp();
begin
  -- Cron settles rounds as usual. The bell can also settle a member's overdue rounds.
  for target in
    select g.* from public.group_members member
    join public.groups g on g.id = member.group_id and not g.archived
    where member.user_id = actor_id and (
      exists (select 1 from tz_private.group_elections e
        where e.group_id = g.id and e.purpose = 'leadership' and e.from_model = 'presidential' and (
          (e.status = 'open' and e.closes_at <= checked_at) or (
            e.status = 'pending' and (tz_private.group_leader_id(g.model, g.roles) is null or
              tz_private.presidential_term_end(tz_private.presidential_term_start(g)) <= checked_at)
            and exists (select 1 from tz_private.election_support(g.id, e.id) counts
              where counts.member_count > 0 and counts.support_count::bigint * 4 >= counts.member_count::bigint * 3)
          )
        )
      ) or exists (select 1 from tz_private.council_elections e
        where e.group_id = g.id and e.closed_at is null and e.closes_at <= checked_at)
    )
    order by g.id limit 100 for update of g skip locked
  loop
    select e.closes_at into presidential_deadline from tz_private.group_elections e
    where e.group_id = target.id and e.purpose = 'leadership' and e.from_model = 'presidential' and e.status = 'open';
    select e.closes_at into council_deadline from tz_private.council_elections e
    where e.group_id = target.id and e.closed_at is null and e.closes_at <= checked_at;

    if council_deadline is not null and (presidential_deadline is null or council_deadline <= presidential_deadline) then
      perform tz_private.advance_zanza_council(target);
      select * into target from public.groups g where g.id = target.id;
      council_deadline := null;
    end if;
    if exists (select 1 from tz_private.group_elections e
      where e.group_id = target.id and e.purpose = 'leadership' and e.from_model = 'presidential' and e.status in ('pending', 'open')) then
      perform tz_private.advance_group_election(target);
    end if;
    if council_deadline is not null then
      select * into target from public.groups g where g.id = target.id;
      perform tz_private.advance_zanza_council(target);
    end if;
  end loop;

  return coalesce((
    with members as (
      select g as group_record, g.id, g.name, member.joined_at
      from public.group_members member
      join public.groups g on g.id = member.group_id and not g.archived
      where member.user_id = actor_id
    ), term_notices as (
      select member.id as group_id, member.name as group_name, extract(epoch from term.started_at)::text as content_id,
        'presidential-term' as target_id, 'presidential-term-ending' as kind,
        'Termina a ' || to_char(dates.ends_at at time zone 'Europe/Lisbon', 'DD/MM/YYYY') as title,
        greatest(reminder.starts_at, member.joined_at) as published_at
      from members member
      cross join lateral (select tz_private.presidential_term_start(member.group_record) as started_at) term
      cross join lateral (select tz_private.presidential_term_end(term.started_at) as ends_at) dates
      cross join lateral (select ((dates.ends_at at time zone 'Europe/Lisbon') - interval '30 days') at time zone 'Europe/Lisbon' as starts_at) reminder
      where checked_at >= reminder.starts_at and checked_at < dates.ends_at
    ), presidential_notices as (
      select member.id, member.name, election.id::text, null::text,
        case when election.status = 'open' then 'presidential-election-open' else 'presidential-election-result' end,
        case when election.status = 'applied' then coalesce(winner.label, 'Presidente eleito')
          when election.status = 'rejected' then 'Sem novo titular'
          when election.regular_mandate_started_at is not null then 'Eleição presidencial regular'
          else 'Eleição presidencial' end,
        coalesce(election.closed_at, election.opened_at)
      from members member
      join tz_private.group_elections election on election.group_id = member.id
        and election.purpose = 'leadership' and election.from_model = 'presidential'
      left join tz_private.election_options winner on winner.election_id = election.id and winner.id = election.winner_id
      where (election.status = 'open' and election.closes_at > checked_at and exists (
        select 1 from tz_private.election_voters voter where voter.election_id = election.id and voter.user_id = actor_id
      )) or election.closed_at >= member.joined_at
    ), council_notices as (
      select member.id, member.name, election.id::text, null::text,
        case when election.closed_at is null then 'council-election-open' else 'council-election-result' end,
        case when election.closed_at is null then 'Votações individuais' else 'Resultados dos titulares' end,
        coalesce(election.closed_at, greatest(election.opened_at, member.joined_at))
      from members member
      join tz_private.council_elections election on election.group_id = member.id
      where (election.closed_at is null and election.closes_at > checked_at
        and (member.group_record).model = 'presidential'
        and election.president_id = tz_private.group_leader_id('presidential', (member.group_record).roles)
        and election.mandate_started_at = coalesce((member.group_record).leadership_started_at, (member.group_record).created_at)
        and exists (
          select 1 from tz_private.council_voters voter where voter.election_id = election.id and voter.user_id = actor_id
        )
      ) or election.closed_at >= member.joined_at
    ), group_notices as (
      select * from term_notices
      union all select * from presidential_notices
      union all select * from council_notices
    ), notices as (
      select existing.notice, (existing.notice ->> 'publishedAt')::timestamptz as published_at, existing.notice ->> 'contentId' as content_id
      from jsonb_array_elements(existing_notices) existing(notice)
      union all
      select jsonb_strip_nulls(jsonb_build_object(
        'groupId', group_id, 'groupName', group_name, 'kind', kind, 'contentId', content_id,
        'targetId', target_id, 'title', title, 'publishedAt', published_at
      )), published_at, content_id
      from group_notices
    )
    select jsonb_agg(notice order by published_at desc, content_id, notice ->> 'kind')
    from (select * from notices order by published_at desc, content_id, notice ->> 'kind' limit 100) recent
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.tz_official_notifications_with_elections() from public, anon, authenticated, service_role;
grant execute on function public.tz_official_notifications_with_elections() to authenticated;

notify pgrst, 'reload schema';
commit;
