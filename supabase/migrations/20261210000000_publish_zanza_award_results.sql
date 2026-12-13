begin;

-- The annual award keeps the result private until the sitting leader publishes it.
-- The model and electorate are frozen when the edition opens.

alter table tz_private.zanza_award_rounds
  add column model text not null default 'assembly',
  add column electorate text not null default 'members',
  add column published_at timestamptz,
  add column published_by_id uuid,
  add column published_by_name text,
  add constraint zanza_award_model_check check (model in ('assembly', 'monarchy', 'presidential')),
  add constraint zanza_award_electorate_check check (electorate in ('members', 'councilors')),
  add constraint zanza_award_publication_fields check (
    (published_at is null and published_by_id is null and published_by_name is null)
    or (published_at is not null
      and ((published_by_id is null and published_by_name is null)
        or (published_by_id is not null and published_by_name is not null)))
  ),
  add constraint zanza_award_published_after_close check (
    published_at is null or (status = 'closed' and published_at >= closed_at)
  );

-- Historical rounds were already visible. Preserve them, and preserve the
-- accreditation stamp where one exists.
update tz_private.zanza_award_rounds r
set model = g.model,
    electorate = 'members',
    published_at = case when r.status = 'closed'
      then greatest(coalesce(r.accredited_at, r.closed_at), r.closed_at) else null end,
    published_by_id = case when r.status = 'closed' then r.accredited_by_id else null end,
    published_by_name = case when r.status = 'closed' then r.accredited_by_name else null end
from public.groups g
where g.id = r.group_id;

create index zanza_award_publication_due_idx
  on tz_private.zanza_award_rounds(group_id, award_year)
  where status = 'closed' and published_at is null;

create or replace function tz_private.zanza_award_window_for_year(p_year integer)
returns table(award_year integer, opens_at timestamptz, closes_at timestamptz)
language sql stable set search_path = ''
as $$
  select p_year,
    make_timestamptz(p_year, 12, 1, 0, 0, 0, 'Europe/Lisbon'),
    make_timestamptz(p_year, 12, 31, 23, 59, 0, 'Europe/Lisbon');
$$;

create or replace function tz_private.zanza_award_publication_at(p_model text, p_year integer)
returns timestamptz
language sql stable set search_path = ''
as $$
  select case
    when p_model = 'assembly' then make_timestamptz(p_year + 1, 1, 1, 0, 0, 0, 'Europe/Lisbon')
    else make_timestamptz(p_year + 1, 2, 1, 0, 0, 0, 'Europe/Lisbon')
  end;
$$;

create or replace function tz_private.zanza_award_eligible(p_group public.groups, p_electorate text, p_user_id uuid)
returns boolean
language sql stable set search_path = ''
as $$
  select tz_private.is_group_member(p_group.id, p_user_id) and (
    p_electorate = 'members'
    or (
      exists (
        select 1 from jsonb_array_elements(p_group.roles) office
        where office ->> 'kind' = 'councilor'
          and office ->> 'personId' = p_user_id::text
      )
      and tz_private.group_leader_id('monarchy', p_group.roles) is distinct from p_user_id
    )
  );
$$;

create function tz_private.zanza_award_everyone_voted(
  p_group public.groups,
  p_round tz_private.zanza_award_rounds
)
returns boolean
language sql stable set search_path = ''
as $$
  select exists (
    select 1 from public.group_members m
    where m.group_id = p_group.id
      and tz_private.zanza_award_eligible(p_group, p_round.electorate, m.user_id)
  ) and not exists (
    select 1 from public.group_members m
    where m.group_id = p_group.id
      and tz_private.zanza_award_eligible(p_group, p_round.electorate, m.user_id)
      and not exists (
        select 1 from tz_private.zanza_award_voters v
        where v.round_id = p_round.id and v.user_id = m.user_id and v.has_voted
      )
  );
$$;

create or replace function tz_private.zanza_award_focus_year(p_group_id uuid, p_at timestamptz)
returns integer
language sql stable set search_path = ''
as $$
  select coalesce(
    (
      select r.award_year from tz_private.zanza_award_rounds r
      where r.group_id = p_group_id and r.status = 'open'
      order by r.award_year desc limit 1
    ),
    (
      select r.award_year from tz_private.zanza_award_rounds r
      where r.group_id = p_group_id and r.status = 'closed' and r.published_at is null
      order by r.award_year desc limit 1
    ),
    extract(year from p_at at time zone 'Europe/Lisbon')::integer
  );
$$;

create or replace function tz_private.zanza_award_can_view_result(
  p_group public.groups,
  p_round tz_private.zanza_award_rounds,
  p_actor_id uuid
)
returns boolean
language sql stable set search_path = ''
as $$
  select p_round.published_at is not null
    or (p_round.model = 'presidential' and tz_private.group_leader_id('presidential', p_group.roles) = p_actor_id)
    or (p_round.model = 'monarchy' and tz_private.group_leader_id('monarchy', p_group.roles) = p_actor_id);
$$;

-- Call while holding the group lock also used by membership writes.
create or replace function tz_private.advance_zanza_award(p_group public.groups)
returns void language plpgsql set search_path = ''
as $$
declare
  at_time timestamptz := clock_timestamp();
  season record;
  ballot tz_private.zanza_award_rounds;
  candidate_list jsonb;
  next_round integer;
  maximum_votes integer;
  leaders uuid[];
  winner uuid;
  result text;
  ballot_id uuid;
  electorate_kind text;
begin
  if p_group.archived then return; end if;

  -- Close the ballots whose deadline arrived or whose electorate has voted.
  for ballot in
    select r.* from tz_private.zanza_award_rounds r
    where r.group_id = p_group.id and r.status = 'open'
      and (r.closes_at <= at_time or (r.annual and tz_private.zanza_award_everyone_voted(p_group, r)))
  loop
    winner := null;
    select max(vote.value::integer) into maximum_votes from jsonb_each_text(ballot.tally) vote;
    if maximum_votes is null or maximum_votes = 0 then
      result := 'no-votes';
    else
      select array_agg(vote.key::uuid) into leaders from jsonb_each_text(ballot.tally) vote
      where vote.value::integer = maximum_votes;
      if cardinality(leaders) > 1 then
        result := 'tie';
      elsif not tz_private.is_group_member(p_group.id, leaders[1]) then
        result := 'winner-left';
      else
        result := 'won';
        winner := leaders[1];
      end if;
    end if;
    update tz_private.zanza_award_rounds
    set status = 'closed', closed_at = at_time, outcome = result, winner_id = winner,
      -- Legacy non-annual rounds were public as soon as they closed.
      published_at = case when ballot.annual then null else at_time end
    where id = ballot.id;
  end loop;

  -- Publish the results whose announcement date has arrived. A monarchy
  -- edition uses the councilors' leading vote as its fallback.
  for ballot in
    select r.* from tz_private.zanza_award_rounds r
    where r.group_id = p_group.id and r.status = 'closed' and r.published_at is null
      and at_time >= tz_private.zanza_award_publication_at(r.model, r.award_year)
  loop
    winner := null;
    result := ballot.outcome;
    if ballot.winner_id is not null and tz_private.is_group_member(p_group.id, ballot.winner_id) then
      winner := ballot.winner_id;
      result := 'won';
    elsif ballot.outcome = 'won' then
      result := 'winner-left';
    end if;
    update tz_private.zanza_award_rounds
    set published_at = at_time, published_by_id = null, published_by_name = null,
        outcome = result, winner_id = winner
    where id = ballot.id;
  end loop;

  if not tz_private.zanza_award_can_open(p_group.id, at_time) then return; end if;
  select * into season from tz_private.zanza_award_window(at_time);
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'label', p.display_name) order by p.display_name, p.id), '[]'::jsonb)
  into candidate_list
  from public.group_members m join public.profiles p on p.id = m.user_id
  where m.group_id = p_group.id;
  if candidate_list = '[]'::jsonb then return; end if;

  select coalesce(max(r.round_number), 0) + 1 into next_round
  from tz_private.zanza_award_rounds r
  where r.group_id = p_group.id and r.award_year = season.award_year;
  -- The 2026 monarchy edition keeps the all-member electorate already in use.
  -- Councilors-only voting starts with the 2027 edition.
  electorate_kind := case
    when p_group.model = 'monarchy' and season.award_year >= 2027 then 'councilors'
    else 'members'
  end;
  if not exists (
    select 1 from public.group_members m
    where m.group_id = p_group.id
      and tz_private.zanza_award_eligible(p_group, electorate_kind, m.user_id)
  ) then return; end if;

  -- Insert as pending so the voters exist before the open trigger fires.
  insert into tz_private.zanza_award_rounds (
    group_id, award_year, round_number, duration_minutes, status, candidates, annual, model, electorate
  ) values (
    p_group.id, season.award_year, next_round,
    greatest(1, ceil(extract(epoch from season.closes_at - at_time) / 60)::integer),
    'pending', '[]'::jsonb, true, p_group.model, electorate_kind
  ) returning id into ballot_id;

  insert into tz_private.zanza_award_voters (round_id, user_id)
  select ballot_id, m.user_id
  from public.group_members m
  where m.group_id = p_group.id
    and tz_private.zanza_award_eligible(p_group, electorate_kind, m.user_id);

  update tz_private.zanza_award_rounds
  set status = 'open', candidates = candidate_list, opened_at = at_time, closes_at = season.closes_at
  where id = ballot_id;
end;
$$;

create or replace function tz_private.zanza_award_needs_advance(p_group_id uuid, p_at timestamptz)
returns boolean
language sql stable set search_path = ''
as $$
  select tz_private.zanza_award_can_open(p_group_id, p_at)
    or exists (
      select 1 from tz_private.zanza_award_rounds r
      join public.groups g on g.id = r.group_id
      where r.group_id = p_group_id and r.status = 'open'
        and (r.closes_at <= p_at or (r.annual and tz_private.zanza_award_everyone_voted(g, r)))
    )
    or exists (
      select 1 from tz_private.zanza_award_rounds r
      where r.group_id = p_group_id and r.status = 'closed' and r.published_at is null
        and p_at >= tz_private.zanza_award_publication_at(r.model, r.award_year)
    );
$$;

-- The old signature counted all current members and is no longer referenced.
drop function if exists tz_private.zanza_award_everyone_voted(uuid, uuid);

create or replace function public.tz_vote_zanza_award(p_group_id uuid, p_round_id uuid, p_candidate_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  target public.groups;
  ballot tz_private.zanza_award_rounds;
begin
  target := tz_private.lock_election_group(p_group_id, actor_id);
  select * into ballot from tz_private.zanza_award_rounds r
  where r.id = p_round_id and r.group_id = p_group_id and r.status = 'open';
  if not found or ballot.closes_at <= clock_timestamp() then
    raise exception 'A votação ainda não abriu ou o prazo já terminou.' using errcode = '22023';
  end if;
  if not tz_private.zanza_award_eligible(target, ballot.electorate, actor_id) then
    raise exception '%', case when ballot.electorate = 'councilors'
      then 'Só os conselheiros podem votar nesta edição.'
      else 'O teu perfil não pertence ao eleitorado desta votação.' end
      using errcode = '42501';
  end if;
  if not exists (select 1 from jsonb_array_elements(ballot.candidates) c
    where c ->> 'id' = p_candidate_id::text) then
    raise exception 'Escolhe um membro que esteja no boletim.' using errcode = '22023';
  end if;

  if ballot.annual then
    -- Members admitted while an annual ballot is open may also vote. The
    -- candidate list stays stable.
    insert into tz_private.zanza_award_voters (round_id, user_id)
    values (ballot.id, actor_id) on conflict do nothing;
  end if;

  update tz_private.zanza_award_voters v set has_voted = true
  where v.round_id = ballot.id and v.user_id = actor_id and not v.has_voted;
  if not found then
    if exists (select 1 from tz_private.zanza_award_voters v
      where v.round_id = ballot.id and v.user_id = actor_id) then
      raise exception 'O teu voto já foi registado.' using errcode = '22023';
    end if;
    raise exception 'O teu perfil não pertence ao eleitorado desta votação.' using errcode = '42501';
  end if;
  update tz_private.zanza_award_rounds
  set tally = jsonb_set(tally, array[p_candidate_id::text], to_jsonb(coalesce((tally ->> p_candidate_id::text)::integer, 0) + 1))
  where id = ballot.id;
  perform tz_private.advance_zanza_award(target);
end;
$$;

create function public.tz_publish_zanza_award(p_group_id uuid, p_round_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  target public.groups;
  ballot tz_private.zanza_award_rounds;
  publisher_name text;
begin
  target := tz_private.lock_election_group(p_group_id, actor_id);
  perform tz_private.advance_zanza_award(target);
  select * into ballot from tz_private.zanza_award_rounds r
  where r.id = p_round_id and r.group_id = p_group_id and r.annual;
  if not found or ballot.status <> 'closed' then
    raise exception 'A divulgação está disponível depois de a votação fechar.' using errcode = '22023';
  end if;
  if ballot.model <> 'presidential'
    or tz_private.group_leader_id('presidential', target.roles) is distinct from actor_id then
    raise exception 'Só o presidente titular pode divulgar o resultado.' using errcode = '42501';
  end if;
  if ballot.published_at is not null then return; end if;

  select display_name into publisher_name from public.profiles where id = actor_id;
  if publisher_name is null then publisher_name := 'Presidente'; end if;
  update tz_private.zanza_award_rounds r
  set outcome = case when r.winner_id is not null
        and not tz_private.is_group_member(p_group_id, r.winner_id)
      then 'winner-left' else r.outcome end,
    winner_id = case when r.winner_id is not null
        and not tz_private.is_group_member(p_group_id, r.winner_id)
      then null else r.winner_id end,
    published_at = clock_timestamp(), published_by_id = actor_id, published_by_name = publisher_name
  where r.id = ballot.id;
end;
$$;

create function public.tz_decide_zanza_award(p_group_id uuid, p_round_id uuid, p_candidate_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  target public.groups;
  ballot tz_private.zanza_award_rounds;
  publisher_name text;
begin
  target := tz_private.lock_election_group(p_group_id, actor_id);
  perform tz_private.advance_zanza_award(target);
  select * into ballot from tz_private.zanza_award_rounds r
  where r.id = p_round_id and r.group_id = p_group_id and r.annual;
  if not found or ballot.status <> 'closed' then
    raise exception 'O voto final está disponível depois do fecho da votação.' using errcode = '22023';
  end if;
  if ballot.model <> 'monarchy'
    or tz_private.group_leader_id('monarchy', target.roles) is distinct from actor_id then
    raise exception 'Só o rei titular pode fazer o voto final.' using errcode = '42501';
  end if;
  if ballot.published_at is not null then return; end if;
  -- The king may choose any current member, including someone who joined
  -- after the councilors' ballot opened.
  if p_candidate_id is null or not tz_private.is_group_member(p_group_id, p_candidate_id) then
    raise exception 'Escolhe um membro atual do grupo.' using errcode = '22023';
  end if;

  select display_name into publisher_name from public.profiles where id = actor_id;
  if publisher_name is null then publisher_name := 'Rei'; end if;
  update tz_private.zanza_award_rounds r
  set winner_id = p_candidate_id, outcome = 'won',
      published_at = clock_timestamp(), published_by_id = actor_id, published_by_name = publisher_name
  where r.id = ballot.id;
end;
$$;

-- Older clients still call the accreditation RPC. Publication is now the
-- single act that reveals the result, so keep the old name as an alias.
create or replace function public.tz_accredit_zanza_award(p_group_id uuid, p_round_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  perform public.tz_publish_zanza_award(p_group_id, p_round_id);
end;
$$;

create or replace function public.tz_group_zanza_awards(p_group_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  target public.groups;
  result jsonb;
  focus_year integer;
  season record;
  actor_is_leader boolean;
begin
  select * into target from public.groups g where g.id = p_group_id and not g.archived;
  if not found or not tz_private.is_group_member(p_group_id, actor_id) then
    raise exception 'O Zanza de Ouro está reservado aos membros do grupo.' using errcode = '42501';
  end if;
  if tz_private.zanza_award_needs_advance(p_group_id, clock_timestamp()) then
    target := tz_private.lock_election_group(p_group_id, actor_id);
    perform tz_private.advance_zanza_award(target);
  end if;
  focus_year := tz_private.zanza_award_focus_year(p_group_id, statement_timestamp());
  select * into season from tz_private.zanza_award_window_for_year(focus_year);
  actor_is_leader := tz_private.group_leader_id(target.model, target.roles) = actor_id;

  select jsonb_build_object(
    'awardYear', focus_year,
    'opensAt', season.opens_at, 'closesAt', season.closes_at,
    'model', target.model, 'isLeader', actor_is_leader, 'canStart', false,
    'rounds', coalesce((
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'id', r.id, 'year', r.award_year, 'roundNumber', r.round_number, 'status', r.status,
        'model', r.model, 'electorate', r.electorate,
        'durationMinutes', r.duration_minutes, 'openedAt', r.opened_at,
        'closesAt', r.closes_at, 'closedAt', r.closed_at, 'annual', r.annual,
        'eligible', case when r.status = 'open' then
          case when r.annual then tz_private.zanza_award_eligible(target, r.electorate, actor_id)
            else v.user_id is not null end end,
        'hasVoted', v.has_voted,
        'candidates', r.candidates,
        'canViewResult', tz_private.zanza_award_can_view_result(target, r, actor_id),
        'tally', case when tz_private.zanza_award_can_view_result(target, r, actor_id) then r.tally end,
        'outcome', case when tz_private.zanza_award_can_view_result(target, r, actor_id) then r.outcome end,
        'winnerId', case when tz_private.zanza_award_can_view_result(target, r, actor_id) then r.winner_id end,
        'winnerName', case when tz_private.zanza_award_can_view_result(target, r, actor_id) then coalesce(
          (select candidate ->> 'label' from jsonb_array_elements(r.candidates) candidate
            where candidate ->> 'id' = r.winner_id::text),
          (select display_name from public.profiles where id = r.winner_id)
        ) end,
        'canPublish', r.annual and r.model = 'presidential' and r.status = 'closed' and r.published_at is null
          and tz_private.group_leader_id('presidential', target.roles) = actor_id,
        'canDecide', r.annual and r.model = 'monarchy' and r.status = 'closed' and r.published_at is null
          and tz_private.group_leader_id('monarchy', target.roles) = actor_id,
        'automaticPublicationAt', tz_private.zanza_award_publication_at(r.model, r.award_year),
        'publishedAt', r.published_at, 'publishedByName', r.published_by_name,
        -- Older clients still read the accreditation fields; publication is
        -- the successor state.
        'canAccredit', r.annual and r.status = 'closed' and r.winner_id is not null
          and r.published_at is null and r.model = 'presidential'
          and tz_private.group_leader_id('presidential', target.roles) = actor_id,
        'accreditedAt', r.published_at, 'accreditedByName', r.published_by_name
      )) order by r.award_year desc, r.round_number desc)
      from tz_private.zanza_award_rounds r
      left join tz_private.zanza_award_voters v on v.round_id = r.id and v.user_id = actor_id
      where r.group_id = target.id and r.status <> 'pending'
    ), '[]'::jsonb)
  ) into result;

  return result;
end;
$$;

create or replace function tz_private.notify_zanza_award()
returns trigger language plpgsql set search_path = ''
as $$
declare
  phase text;
  occurred_at timestamptz;
  notice_kind text;
  notice_title text := format('Zanza de Ouro %s', new.award_year);
  winner_name text;
  outcome_label text;
begin
  if tg_op = 'INSERT' then
    phase := case
      when new.status = 'open' then 'open'
      when new.published_at is not null then 'published'
    end;
  else
    phase := case
      when new.status = 'open' and old.status is distinct from 'open' then 'open'
      when new.published_at is not null and old.published_at is null then 'published'
    end;
  end if;
  if phase is null then return null; end if;

  if phase = 'open' then
    occurred_at := new.opened_at;
    notice_kind := 'zanza-award-open';
    notice_title := notice_title || case
      when new.electorate = 'councilors' then ' · conselheiros a votar'
      else ' · votação aberta' end;
    -- A councilor electorate receives a synthesized per-voter notice. A
    -- member-wide electorate gets the usual group-wide notice.
    if new.electorate = 'members' then
      insert into tz_private.group_publication_notices (group_id, kind, content_id, title, published_at)
      values (new.group_id, notice_kind, new.id, notice_title, occurred_at)
      on conflict (group_id, kind, content_id) do nothing;
    end if;

    insert into tz_private.zanza_award_email_deliveries (round_id, user_id, phase)
    select new.id, voter.user_id, 'open'
    from tz_private.zanza_award_voters voter
    join auth.users account on account.id = voter.user_id
    where voter.round_id = new.id
      and account.email_confirmed_at is not null and length(btrim(account.email)) > 0
    on conflict do nothing;
  else
    occurred_at := new.published_at;
    notice_kind := case when new.winner_id is not null then 'zanza-award-winner' else 'zanza-award-closed' end;
    select candidate ->> 'label' into winner_name
    from jsonb_array_elements(new.candidates) candidate
    where candidate ->> 'id' = new.winner_id::text;
    if winner_name is null and new.winner_id is not null then
      select display_name into winner_name from public.profiles where id = new.winner_id;
    end if;
    if winner_name is not null then
      notice_title := notice_title || ' · ' || winner_name;
    else
      outcome_label := case new.outcome
        when 'tie' then 'empate'
        when 'winner-left' then 'sem atribuição'
        when 'no-votes' then 'sem votos'
        else 'resultado publicado' end;
      notice_title := notice_title || ' · ' || outcome_label;
    end if;
    insert into tz_private.group_publication_notices (group_id, kind, content_id, title, published_at)
    values (new.group_id, notice_kind, new.id, notice_title, occurred_at)
    on conflict (group_id, kind, content_id) do nothing;

    insert into tz_private.zanza_award_email_deliveries (round_id, user_id, phase)
    select new.id, member.user_id, 'closed'
    from public.group_members member
    join auth.users account on account.id = member.user_id
    where member.group_id = new.group_id and member.joined_at <= occurred_at
      and account.email_confirmed_at is not null and length(btrim(account.email)) > 0
    on conflict do nothing;
  end if;
  return null;
end;
$$;

drop trigger if exists notify_zanza_award on tz_private.zanza_award_rounds;
create trigger notify_zanza_award
after insert or update of status, published_at on tz_private.zanza_award_rounds
for each row execute function tz_private.notify_zanza_award();

create or replace function public.tz_load_zanza_award_email(p_claim_id uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'address', btrim(account.email), 'roundId', r.id, 'groupId', g.id, 'groupName', g.name,
    'title', format('Zanza de Ouro %s', r.award_year), 'phase', delivery.phase,
    'closesAt', r.closes_at, 'annual', r.annual, 'outcome', r.outcome,
    'model', r.model, 'electorate', r.electorate,
    'isOpen', r.status = 'open' and r.closes_at > statement_timestamp(),
    'publishedAt', r.published_at, 'publishedByName', r.published_by_name,
    'winnerName', coalesce(
      (select candidate ->> 'label' from jsonb_array_elements(r.candidates) candidate
        where candidate ->> 'id' = r.winner_id::text),
      (select display_name from public.profiles where id = r.winner_id)
    ),
    'messageId', concat('zanza-award.', r.id, '.', delivery.phase, '.', delivery.user_id)
  )
  from tz_private.zanza_award_email_deliveries delivery
  join tz_private.zanza_award_rounds r on r.id = delivery.round_id
  join public.groups g on g.id = r.group_id and not g.archived
  join public.group_members m on m.group_id = g.id and m.user_id = delivery.user_id
    and m.joined_at <= case when delivery.phase = 'open' then r.opened_at else r.published_at end
  join auth.users account on account.id = delivery.user_id
    and account.email_confirmed_at is not null and length(btrim(account.email)) > 0
  where delivery.claim_id = p_claim_id and delivery.sent_at is null
    and delivery.due_again_at > statement_timestamp()
    and (delivery.phase = 'open' or r.published_at is not null);
$$;

create or replace function public.tz_claim_zanza_award_emails()
returns setof uuid language sql volatile security definer set search_path = ''
as $$
  with pending as (
    select delivery.round_id, delivery.user_id, delivery.phase
    from tz_private.zanza_award_email_deliveries delivery
    join tz_private.zanza_award_rounds r on r.id = delivery.round_id
    join public.groups g on g.id = r.group_id and not g.archived
    join public.group_members m on m.group_id = g.id and m.user_id = delivery.user_id
      and m.joined_at <= case when delivery.phase = 'open' then r.opened_at else r.published_at end
    join auth.users account on account.id = delivery.user_id
      and account.email_confirmed_at is not null and length(btrim(account.email)) > 0
    where delivery.sent_at is null and delivery.attempts < 5
      and delivery.due_again_at <= statement_timestamp()
      and (delivery.phase = 'open' or r.published_at is not null)
    order by delivery.due_again_at, delivery.round_id, delivery.user_id
    limit 10 for update of delivery skip locked
  )
  update tz_private.zanza_award_email_deliveries delivery
  set claim_id = gen_random_uuid(), attempts = delivery.attempts + 1,
    due_again_at = statement_timestamp() + interval '10 minutes'
  from pending
  where delivery.round_id = pending.round_id
    and delivery.user_id = pending.user_id
    and delivery.phase = pending.phase
  returning delivery.claim_id;
$$;

create function public.tz_official_notifications_with_zanza_awards()
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  existing_notices jsonb := public.tz_official_notifications_with_presidential_nicknames();
begin
  return coalesce((
    with award_notices as (
      select g.id as group_id, g.name as group_name, r.id, r.closed_at,
        case r.model
          when 'monarchy' then format('Zanza de Ouro %s · escolhe o vencedor', r.award_year)
          else format('Zanza de Ouro %s · resultado pronto a divulgar', r.award_year)
        end as title
      from public.group_members m
      join public.groups g on g.id = m.group_id and not g.archived
      join tz_private.zanza_award_rounds r on r.group_id = g.id and r.annual
        and r.status = 'closed' and r.published_at is null
      where m.user_id = actor_id
        and (
          (r.model = 'presidential' and tz_private.group_leader_id('presidential', g.roles) = actor_id)
          or (r.model = 'monarchy' and tz_private.group_leader_id('monarchy', g.roles) = actor_id)
        )
    ), open_notices as (
      select g.id as group_id, g.name as group_name, r.id, r.opened_at,
        format('Zanza de Ouro %s · conselheiros a votar', r.award_year) as title
      from public.group_members m
      join public.groups g on g.id = m.group_id and not g.archived
      join tz_private.zanza_award_rounds r on r.group_id = g.id and r.annual
        and r.status = 'open' and r.electorate = 'councilors'
      where m.user_id = actor_id
        and tz_private.zanza_award_eligible(g, r.electorate, actor_id)
        and not exists (
          select 1 from tz_private.group_publication_notices n
          where n.group_id = g.id and n.kind = 'zanza-award-open' and n.content_id = r.id
        )
    ), notices as (
      select existing.notice,
        (existing.notice ->> 'publishedAt')::timestamptz as published_at,
        existing.notice ->> 'contentId' as content_id,
        case
          when existing.notice ->> 'kind' in ('admission-vote', 'admission-president', 'admission-king') then 2
          when existing.notice ->> 'ownAdmissionResult' = 'true' then 1
          else 0
        end as priority
      from jsonb_array_elements(existing_notices) existing(notice)
      union all
      select jsonb_build_object(
        'groupId', group_id, 'groupName', group_name, 'contentId', id,
        'kind', 'zanza-award-decide', 'title', title, 'publishedAt', closed_at
      ), closed_at, id::text, 2
      from award_notices
      union all
      select jsonb_build_object(
        'groupId', group_id, 'groupName', group_name, 'contentId', id,
        'kind', 'zanza-award-open', 'title', title, 'publishedAt', opened_at
      ), opened_at, id::text, 1
      from open_notices
    )
    select jsonb_agg(notice order by priority desc, published_at desc, content_id, notice ->> 'kind')
    from (
      select * from notices
      order by priority desc, published_at desc, content_id, notice ->> 'kind'
      limit 100
    ) recent
  ), '[]'::jsonb);
end;
$$;

revoke all on function tz_private.zanza_award_window_for_year(integer),
  tz_private.zanza_award_publication_at(text, integer),
  tz_private.zanza_award_eligible(public.groups, text, uuid),
  tz_private.zanza_award_everyone_voted(public.groups, tz_private.zanza_award_rounds),
  tz_private.zanza_award_focus_year(uuid, timestamptz),
  tz_private.zanza_award_can_view_result(public.groups, tz_private.zanza_award_rounds, uuid),
  public.tz_publish_zanza_award(uuid, uuid), public.tz_decide_zanza_award(uuid, uuid, uuid),
  public.tz_accredit_zanza_award(uuid, uuid),
  public.tz_official_notifications_with_zanza_awards()
from public, anon, authenticated, service_role;

grant execute on function public.tz_group_zanza_awards(uuid), public.tz_vote_zanza_award(uuid, uuid, uuid),
  public.tz_publish_zanza_award(uuid, uuid), public.tz_decide_zanza_award(uuid, uuid, uuid),
  public.tz_accredit_zanza_award(uuid, uuid),
  public.tz_official_notifications_with_zanza_awards()
to authenticated;

do $$
begin
  if to_regprocedure('cron.schedule(text,text,text)') is not null then
    perform cron.schedule('tz-close-zanza-awards', '* * * * *', 'select tz_private.advance_due_zanza_awards()');
  end if;
end;
$$;

select tz_private.advance_due_zanza_awards();
notify pgrst, 'reload schema';
commit;
