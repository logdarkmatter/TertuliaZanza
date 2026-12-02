begin;

create table tz_private.presidential_nickname_rounds (
  handover_id uuid primary key references tz_private.group_handovers(id) on delete cascade,
  president_id uuid not null,
  nominations_end_at timestamptz not null,
  voting_end_at timestamptz not null,
  closed_at timestamptz,
  outcome text check (outcome in ('awarded', 'no-proposals', 'no-votes', 'tie')),
  winner text,
  check (voting_end_at > nominations_end_at),
  check ((closed_at is null) = (outcome is null)),
  check ((winner is not null) = (outcome is not distinct from 'awarded'))
);

create table tz_private.presidential_nickname_electors (
  handover_id uuid not null references tz_private.presidential_nickname_rounds(handover_id) on delete cascade,
  member_id uuid not null,
  nominated boolean not null default false,
  voted boolean not null default false,
  primary key (handover_id, member_id)
);

create table tz_private.presidential_nickname_options (
  id uuid primary key default gen_random_uuid(),
  handover_id uuid not null references tz_private.presidential_nickname_rounds(handover_id) on delete cascade,
  nickname text not null check (char_length(nickname) between 2 and 48),
  nickname_key text generated always as (lower(nickname)) stored,
  vote_count integer not null default 0 check (vote_count >= 0),
  unique (handover_id, nickname_key)
);

create index presidential_nickname_rounds_due on tz_private.presidential_nickname_rounds(nominations_end_at)
  where closed_at is null;
alter table tz_private.presidential_nickname_rounds enable row level security;
alter table tz_private.presidential_nickname_electors enable row level security;
alter table tz_private.presidential_nickname_options enable row level security;
revoke all on tz_private.presidential_nickname_rounds, tz_private.presidential_nickname_electors,
  tz_private.presidential_nickname_options from public, anon, authenticated, service_role;

alter table tz_private.group_member_journey_events drop constraint group_member_journey_events_kind_check;
alter table tz_private.group_member_journey_events drop constraint group_member_journey_events_check;
alter table tz_private.group_member_journey_events
  add constraint group_member_journey_events_kind_check
    check (kind in ('joined', 'left', 'office-assigned', 'office-ended', 'office-recorded', 'presidential-nickname')),
  add constraint group_member_journey_events_title_check
    check ((title is not null) = (kind in ('office-assigned', 'office-ended', 'office-recorded', 'presidential-nickname')));

create function tz_private.open_presidential_nickname_round()
returns trigger language plpgsql set search_path = ''
as $$
declare
  target public.groups;
  term_ends_at timestamptz;
  outgoing_president uuid;
  incoming_president uuid;
begin
  -- The handover is inserted before the successor takes office, in the same transaction.
  select g.* into target from public.groups g where g.id = new.group_id and not g.archived;
  term_ends_at := tz_private.group_term_end(tz_private.group_term_start(target), target.term_months);
  if term_ends_at is null or term_ends_at > new.ended_at then return null; end if;

  outgoing_president := tz_private.group_leader_id('presidential', new.snapshot -> 'roles');
  select o.candidate_id into incoming_president
  from tz_private.group_elections e join tz_private.election_options o on o.election_id = e.id and o.id = e.winner_id
  where e.group_id = new.group_id and e.purpose = 'leadership' and e.from_model = 'presidential'
    and e.status = 'applied' and e.closed_at = new.ended_at and e.origin_motion_id is null
    and e.regular_mandate_started_at is not null and e.opened_at >= term_ends_at;
  if outgoing_president is null or incoming_president is null or outgoing_president = incoming_president then return null; end if;

  insert into tz_private.presidential_nickname_rounds (handover_id, president_id, nominations_end_at, voting_end_at)
  values (new.id, outgoing_president, new.ended_at + interval '72 hours', new.ended_at + interval '120 hours');

  -- Council seats may already have been cleared by the time the successor is elected.
  with outgoing_officers as (
    select office.member_id
    from tz_private.journey_offices(new.snapshot -> 'roles', target.delegate_id, 'presidential') office
    union
    select office.member_id
    from tz_private.group_handovers previous
    cross join lateral tz_private.journey_offices(previous.snapshot -> 'roles',
      (previous.snapshot ->> 'delegateId')::uuid, 'presidential') office
    where previous.group_id = new.group_id and previous.snapshot ->> 'change' = 'council-term-ended'
      and previous.ended_at = term_ends_at
      and previous.snapshot ->> 'startedAt' = new.snapshot ->> 'startedAt'
  )
  insert into tz_private.presidential_nickname_electors (handover_id, member_id)
  select new.id, m.user_id from public.group_members m
  where m.group_id = new.group_id and m.user_id <> incoming_president and m.joined_at <= new.ended_at
    and not exists (select 1 from outgoing_officers office where office.member_id = m.user_id);

  if not found then
    update tz_private.presidential_nickname_rounds set closed_at = new.ended_at, outcome = 'no-proposals' where handover_id = new.id;
  end if;
  return null;
end;
$$;

create trigger open_presidential_nickname_round after insert on tz_private.group_handovers
for each row when (new.snapshot ->> 'model' = 'presidential' and new.snapshot ->> 'change' = 'leadership-election')
execute function tz_private.open_presidential_nickname_round();

create function tz_private.can_act_on_presidential_nickname(p_roles jsonb, p_delegate uuid, p_member_id uuid)
returns boolean language sql immutable set search_path = ''
as $$
  select p_delegate is distinct from p_member_id
    and not exists (select 1 from jsonb_array_elements(p_roles) role where role ->> 'personId' = p_member_id::text);
$$;

create function tz_private.advance_presidential_nicknames(p_group_id uuid default null)
returns void language plpgsql set search_path = ''
as $$
declare
  target record;
  settled_at timestamptz := clock_timestamp();
  top_votes integer;
  top_count bigint;
  chosen text;
  result text;
begin
  for target in
    select r.*, h.group_id from tz_private.presidential_nickname_rounds r
    join tz_private.group_handovers h on h.id = r.handover_id
    join public.groups g on g.id = h.group_id and not g.archived
    where (p_group_id is null or h.group_id = p_group_id) and r.closed_at is null and r.nominations_end_at <= settled_at
      and (r.voting_end_at <= settled_at or not exists (
        select 1 from tz_private.presidential_nickname_options o where o.handover_id = r.handover_id))
    order by r.nominations_end_at, r.handover_id limit 100 for update of r skip locked
  loop
    select max(o.vote_count) into top_votes from tz_private.presidential_nickname_options o where o.handover_id = target.handover_id;
    if top_votes is not null and target.voting_end_at > settled_at then continue; end if;
    chosen := null;
    if top_votes is null then result := 'no-proposals';
    elsif top_votes = 0 then result := 'no-votes';
    else
      select count(*), min(o.nickname) into top_count, chosen from tz_private.presidential_nickname_options o
      where o.handover_id = target.handover_id and o.vote_count = top_votes;
      if top_count = 1 then result := 'awarded';
      else result := 'tie'; chosen := null; end if;
    end if;

    update tz_private.presidential_nickname_rounds set closed_at = case when result = 'no-proposals'
      then target.nominations_end_at else target.voting_end_at end, outcome = result, winner = chosen
    where handover_id = target.handover_id;

    if chosen is not null then
      insert into tz_private.group_member_journey_events (group_id, member_id, kind, title, occurred_at)
      values (target.group_id, target.president_id, 'presidential-nickname', chosen, target.voting_end_at);
    end if;
  end loop;
end;
$$;

create function tz_private.lock_presidential_nickname_action(p_group_id uuid, p_handover_id uuid, p_actor_id uuid)
returns tz_private.presidential_nickname_rounds language plpgsql set search_path = ''
as $$
declare
  target public.groups;
  round tz_private.presidential_nickname_rounds;
begin
  select * into target from public.groups g where g.id = p_group_id and not g.archived for update;
  if not found or not tz_private.can_act_on_presidential_nickname(target.roles, target.delegate_id, p_actor_id)
    or not exists (
      select 1 from tz_private.presidential_nickname_electors voter
      join tz_private.group_handovers h on h.id = voter.handover_id and h.group_id = p_group_id
      join public.group_members m on m.group_id = h.group_id and m.user_id = voter.member_id and m.joined_at <= h.ended_at
      where voter.handover_id = p_handover_id and voter.member_id = p_actor_id
    ) then
    raise exception 'Só os membros elegíveis sem cargo no executivo podem participar.' using errcode = '42501';
  end if;
  select * into strict round from tz_private.presidential_nickname_rounds r where r.handover_id = p_handover_id for update;
  return round;
end;
$$;

create function public.tz_propose_presidential_nickname(p_group_id uuid, p_handover_id uuid, p_nickname text)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  nickname text := btrim(regexp_replace(p_nickname, '[[:space:]]+', ' ', 'g'));
  round tz_private.presidential_nickname_rounds;
begin
  if nickname is null or char_length(nickname) not between 2 and 48 or nickname ~ '[[:cntrl:]]' then
    raise exception 'Escreve uma alcunha com 2 a 48 caracteres.' using errcode = '22023';
  end if;
  round := tz_private.lock_presidential_nickname_action(p_group_id, p_handover_id, actor_id);
  if round.closed_at is not null or clock_timestamp() >= round.nominations_end_at then
    raise exception 'O prazo para propor alcunhas já terminou.' using errcode = '22023';
  end if;
  update tz_private.presidential_nickname_electors set nominated = true
  where handover_id = p_handover_id and member_id = actor_id and not nominated;
  if not found then raise exception 'Já sugeriste uma alcunha para este mandato.' using errcode = '22023'; end if;

  insert into tz_private.presidential_nickname_options (handover_id, nickname)
  values (p_handover_id, nickname) on conflict (handover_id, nickname_key) do nothing;
  if not found then raise exception 'Essa alcunha já foi proposta. Escolhe outra.' using errcode = '22023'; end if;
end;
$$;

create function public.tz_vote_presidential_nickname(p_group_id uuid, p_handover_id uuid, p_option_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  round tz_private.presidential_nickname_rounds := tz_private.lock_presidential_nickname_action(p_group_id, p_handover_id, actor_id);
  checked_at timestamptz := clock_timestamp();
begin
  if round.closed_at is not null or checked_at < round.nominations_end_at or checked_at >= round.voting_end_at then
    raise exception 'A votação da alcunha não está aberta.' using errcode = '22023';
  end if;
  -- Store the fact of participation separately from the aggregate count.
  update tz_private.presidential_nickname_electors set voted = true
  where handover_id = p_handover_id and member_id = actor_id and not voted;
  if not found then raise exception 'Já votaste na alcunha deste mandato.' using errcode = '22023'; end if;

  update tz_private.presidential_nickname_options set vote_count = vote_count + 1
  where handover_id = p_handover_id and id = p_option_id;
  if not found then raise exception 'Escolhe uma alcunha desta votação.' using errcode = '22023'; end if;
end;
$$;

create function public.tz_group_presidential_nicknames(p_group_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  is_member boolean := tz_private.is_group_member(p_group_id, actor_id);
begin
  if not (is_member or tz_private.is_platform_admin(actor_id)) then
    raise exception 'O histórico está reservado aos membros.' using errcode = '42501';
  end if;
  if is_member then perform tz_private.advance_presidential_nicknames(p_group_id); end if;
  return coalesce((
    select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'handoverId', h.id, 'nominationsEndAt', r.nominations_end_at, 'votingEndAt', r.voting_end_at,
      'closedAt', r.closed_at, 'winner', r.winner, 'outcome', r.outcome,
      'phase', case when r.closed_at is not null then 'closed'
        when statement_timestamp() < r.nominations_end_at then 'nominations' else 'voting' end,
      'canParticipate', coalesce(voter.member_id is not null and m.joined_at <= h.ended_at and not g.archived
        and tz_private.can_act_on_presidential_nickname(g.roles, g.delegate_id, actor_id), false),
      'hasProposed', coalesce(voter.nominated, false), 'hasVoted', coalesce(voter.voted, false),
      'options', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'nickname', o.nickname)
        || case when r.closed_at is not null then jsonb_build_object('votes', o.vote_count) else '{}'::jsonb end
        order by case when r.closed_at is not null then o.vote_count end desc, o.nickname, o.id)
        from tz_private.presidential_nickname_options o where o.handover_id = h.id), '[]'::jsonb)
    )) order by h.ended_at desc, h.id)
    from tz_private.group_handovers h join tz_private.presidential_nickname_rounds r on r.handover_id = h.id
    join public.groups g on g.id = h.group_id
    left join tz_private.presidential_nickname_electors voter on voter.handover_id = h.id and voter.member_id = actor_id
    left join public.group_members m on m.group_id = h.group_id and m.user_id = actor_id
    where h.group_id = p_group_id
  ), '[]'::jsonb);
end;
$$;

create function public.tz_official_notifications_with_presidential_nicknames()
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  existing_notices jsonb := public.tz_official_notifications_with_admission_inbox();
begin
  return coalesce((
    with nickname_notices as (
      select g.id as group_id, g.name as group_name, h.id, phase.kind, phase.published_at,
        coalesce(h.snapshot -> 'memberNames' ->> r.president_id::text, 'Presidente cessante') as title
      from public.group_members m join public.groups g on g.id = m.group_id and not g.archived
      join tz_private.group_handovers h on h.group_id = g.id
      join tz_private.presidential_nickname_rounds r on r.handover_id = h.id
      left join tz_private.presidential_nickname_electors voter on voter.handover_id = h.id and voter.member_id = actor_id
      cross join lateral (select case
        when r.closed_at is not null and r.closed_at > h.ended_at and r.closed_at >= m.joined_at then 'nickname-result'
        when r.closed_at is null and voter.member_id is not null and m.joined_at <= h.ended_at
          and tz_private.can_act_on_presidential_nickname(g.roles, g.delegate_id, actor_id) then
          case when statement_timestamp() < r.nominations_end_at and not voter.nominated then 'nickname-nominations'
            when statement_timestamp() >= r.nominations_end_at and statement_timestamp() < r.voting_end_at and not voter.voted
              and exists (select 1 from tz_private.presidential_nickname_options o where o.handover_id = h.id) then 'nickname-vote' end
        end as kind) notice
      cross join lateral (select notice.kind, case notice.kind when 'nickname-result' then r.closed_at
        when 'nickname-vote' then r.nominations_end_at else h.ended_at end as published_at) phase
      where m.user_id = actor_id and phase.kind is not null
    ), notices as (
      select existing.notice, (existing.notice ->> 'publishedAt')::timestamptz as published_at,
        existing.notice ->> 'contentId' as content_id, case
          when existing.notice ->> 'kind' in ('admission-vote', 'admission-president', 'admission-king') then 2
          when existing.notice ->> 'ownAdmissionResult' = 'true' then 1 else 0 end as priority
      from jsonb_array_elements(existing_notices) existing(notice)
      union all
      select jsonb_build_object('groupId', group_id, 'groupName', group_name, 'contentId', id,
        'kind', kind, 'title', title, 'publishedAt', published_at), published_at, id::text,
        case when kind = 'nickname-result' then 0 else 1 end
      from nickname_notices
    )
    select jsonb_agg(notice order by priority desc, published_at desc, content_id, notice ->> 'kind')
    from (select * from notices order by priority desc, published_at desc, content_id, notice ->> 'kind' limit 100) recent
  ), '[]'::jsonb);
end;
$$;

revoke all on function tz_private.open_presidential_nickname_round(), tz_private.can_act_on_presidential_nickname(jsonb, uuid, uuid),
  tz_private.advance_presidential_nicknames(uuid), tz_private.lock_presidential_nickname_action(uuid, uuid, uuid),
  public.tz_group_presidential_nicknames(uuid), public.tz_propose_presidential_nickname(uuid, uuid, text),
  public.tz_vote_presidential_nickname(uuid, uuid, uuid), public.tz_official_notifications_with_presidential_nicknames()
from public, anon, authenticated, service_role;
grant execute on function public.tz_group_presidential_nicknames(uuid), public.tz_propose_presidential_nickname(uuid, uuid, text),
  public.tz_vote_presidential_nickname(uuid, uuid, uuid), public.tz_official_notifications_with_presidential_nicknames()
to authenticated;

do $$
begin
  if to_regprocedure('cron.schedule(text,text,text)') is not null then
    perform cron.schedule('tz-close-presidential-nicknames', '* * * * *', 'select tz_private.advance_presidential_nicknames()');
  end if;
end;
$$;

notify pgrst, 'reload schema';
commit;
