begin;

create table tz_private.group_expulsions (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  member_id uuid not null,
  member_name text not null,
  proposed_by uuid not null,
  model text not null check (model in ('assembly', 'presidential', 'monarchy')),
  president_id uuid,
  president_approved boolean,
  yes_count integer not null default 0,
  no_count integer not null default 0,
  status text not null default 'open' check (status in ('open', 'expelled', 'rejected', 'cancelled')),
  created_at timestamptz not null default clock_timestamp(),
  closes_at timestamptz,
  decided_at timestamptz,
  check ((status = 'open') = (decided_at is null))
);
create unique index group_expulsions_one_action_idx on tz_private.group_expulsions(group_id, member_id)
  where status in ('open', 'expelled');
create index group_expulsions_feed_idx on tz_private.group_expulsions(group_id, created_at desc);
create index group_expulsions_close_idx on tz_private.group_expulsions(closes_at) where status = 'open';

create table tz_private.group_expulsion_voters (
  expulsion_id uuid not null references tz_private.group_expulsions(id) on delete cascade,
  user_id uuid not null,
  has_voted boolean not null default false,
  primary key (expulsion_id, user_id)
);

alter table tz_private.group_expulsions enable row level security;
alter table tz_private.group_expulsion_voters enable row level security;
revoke all on tz_private.group_expulsions, tz_private.group_expulsion_voters from public, anon, authenticated, service_role;

-- Membership clean-up is shared by voluntary departures and expulsions.
create function tz_private.remove_group_membership(p_group public.groups, p_member_id uuid)
returns void language plpgsql set search_path = ''
as $$
declare
  next_roles jsonb;
  next_delegate_id uuid := nullif(p_group.delegate_id, p_member_id);
begin
  delete from public.group_admission_votes v using public.group_admission_requests request
  where v.request_id = request.id and v.voter_id = p_member_id
    and request.group_id = p_group.id and request.status = 'pending';
  delete from public.group_members where group_id = p_group.id and user_id = p_member_id;

  if p_group.visibility = 'private' and p_group.model <> 'assembly' then
    update public.group_admission_requests request
    set status = 'rejected', resolved_at = clock_timestamp(), resolved_by_id = null
    where request.group_id = p_group.id and request.status = 'pending'
      and exists (select 1 from tz_private.admission_vote_counts(p_group.id, request.id) counts
        where counts.required_count > 0 and counts.no_count >= counts.required_count);
  end if;

  select coalesce(jsonb_agg(case when role ->> 'personId' = p_member_id::text then role - 'personId' else role end
    order by position), '[]'::jsonb) into next_roles
  from jsonb_array_elements(p_group.roles) with ordinality as offices(role, position);
  if p_group.roles is distinct from next_roles or p_group.delegate_id is distinct from next_delegate_id then
    update public.groups g set roles = next_roles, delegate_id = next_delegate_id, executive_revision = g.executive_revision + 1
    where g.id = p_group.id;
  end if;
end;
$$;

create or replace function public.tz_leave_group(p_group_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  target public.groups;
begin
  select * into target from public.groups g where g.id = p_group_id for update;
  if not found or not tz_private.is_group_member(p_group_id, actor_id) then return; end if;
  if tz_private.group_leader_id(target.model, target.roles) = actor_id then
    raise exception 'O titular em funções tem de passar o cargo antes de sair.' using errcode = '22023';
  end if;
  perform tz_private.remove_group_membership(target, actor_id);
end;
$$;

-- Enforce the group-specific ban across direct entry, invite requests and admission decisions.
create function tz_private.reject_expelled_membership()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  entrant uuid := coalesce(to_jsonb(new) ->> 'user_id', to_jsonb(new) ->> 'applicant_id')::uuid;
begin
  if exists (select 1 from tz_private.group_expulsions e
    where e.group_id = new.group_id and e.member_id = entrant and e.status = 'expelled') then
    raise exception 'A tua conta foi expulsa deste grupo.' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger reject_expelled_group_member before insert on public.group_members
for each row execute function tz_private.reject_expelled_membership();
create trigger reject_expelled_admission before insert on public.group_admission_requests
for each row execute function tz_private.reject_expelled_membership();

create function tz_private.expulsion_council_members(p_group public.groups, p_member_id uuid)
returns uuid[] language sql stable set search_path = ''
as $$
  select coalesce(array_agg(distinct m.user_id order by m.user_id), '{}'::uuid[])
  from jsonb_array_elements(p_group.roles) r
  join public.group_members m on m.group_id = p_group.id and m.user_id::text = r ->> 'personId'
  where r ->> 'kind' = 'minister'
    and m.user_id is distinct from p_member_id
    and m.user_id is distinct from tz_private.group_leader_id(p_group.model, p_group.roles);
$$;

create function tz_private.enforce_group_expulsion(p_group public.groups, p_member_id uuid)
returns void language plpgsql set search_path = ''
as $$
begin
  update public.group_admission_requests set status = 'rejected', resolved_at = clock_timestamp(), resolved_by_id = null
  where group_id = p_group.id and applicant_id = p_member_id and status = 'pending';
  perform tz_private.remove_group_membership(p_group, p_member_id);
end;
$$;

-- All callers serialize with membership changes using the common group row lock.
create function tz_private.advance_group_expulsions(p_group_id uuid)
returns void language plpgsql set search_path = ''
as $$
declare
  request tz_private.group_expulsions;
  target public.groups;
  voter_ids uuid[];
  approved boolean;
begin
  for request in select e.* from tz_private.group_expulsions e
    where e.group_id = p_group_id and e.status = 'open' order by e.created_at, e.id
  loop
    select * into target from public.groups g where g.id = p_group_id and not g.archived;
    if not found then return; end if;
    select coalesce(array_agg(v.user_id order by v.user_id), '{}'::uuid[]) into voter_ids
    from tz_private.group_expulsion_voters v where v.expulsion_id = request.id;

    if target.model <> request.model or (request.model = 'presidential' and (
      tz_private.group_leader_id(target.model, target.roles) is distinct from request.president_id
      or voter_ids is distinct from tz_private.expulsion_council_members(target, request.member_id)
    )) then
      update tz_private.group_expulsions set status = 'cancelled', decided_at = clock_timestamp() where id = request.id;
    elsif request.closes_at <= clock_timestamp() then
      approved := case request.model
        when 'assembly' then request.yes_count > request.no_count
        else request.president_approved is true and request.yes_count::bigint * 2 > cardinality(voter_ids)
      end;
      update tz_private.group_expulsions set status = case when approved then 'expelled' else 'rejected' end,
        decided_at = clock_timestamp() where id = request.id;
      if approved then perform tz_private.enforce_group_expulsion(target, request.member_id); end if;
    end if;
  end loop;
end;
$$;

create function public.tz_start_group_expulsion(p_group_id uuid, p_member_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  target public.groups;
  leader_id uuid;
  council uuid[];
  request_id uuid;
  member_name text;
begin
  target := tz_private.lock_election_group(p_group_id, actor_id);
  leader_id := tz_private.group_leader_id(target.model, target.roles);
  if p_member_id is null or p_member_id = actor_id or p_member_id = leader_id
    or not tz_private.is_group_member(p_group_id, p_member_id) then
    raise exception 'Escolhe outro membro do grupo que possa ser expulso.' using errcode = '22023';
  end if;
  if target.model = 'monarchy' and leader_id is distinct from actor_id then
    raise exception 'Só o rei em funções pode expulsar membros.' using errcode = '42501';
  end if;
  if target.model = 'presidential' then
    council := tz_private.expulsion_council_members(target, p_member_id);
    if leader_id is distinct from actor_id and not (actor_id = any(council)) then
      raise exception 'Só o presidente titular e o Conselho podem propor esta expulsão.' using errcode = '42501';
    end if;
    if leader_id is null or cardinality(council) = 0 then
      raise exception 'É preciso um presidente titular e membros do Conselho elegíveis para votar.' using errcode = '22023';
    end if;
  end if;

  select display_name into member_name from public.profiles where id = p_member_id;
  if target.model = 'monarchy' then
    insert into tz_private.group_expulsions (group_id, member_id, member_name, proposed_by, model, status, decided_at)
    values (p_group_id, p_member_id, member_name, actor_id, target.model, 'expelled', clock_timestamp());
    perform tz_private.enforce_group_expulsion(target, p_member_id);
    return;
  end if;

  insert into tz_private.group_expulsions (group_id, member_id, member_name, proposed_by, model, president_id, closes_at)
  values (p_group_id, p_member_id, member_name, actor_id, target.model,
    case when target.model = 'presidential' then leader_id end, clock_timestamp() + interval '24 hours')
  returning id into request_id;
  insert into tz_private.group_expulsion_voters (expulsion_id, user_id)
  select request_id, m.user_id from public.group_members m
  where m.group_id = p_group_id and m.user_id <> p_member_id
    and (target.model = 'assembly' or m.user_id = any(council));
exception when unique_violation then
  raise exception 'Já há uma proposta de expulsão para este membro.' using errcode = '22023';
end;
$$;

create function public.tz_vote_group_expulsion(p_group_id uuid, p_expulsion_id uuid, p_approved boolean)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  target public.groups;
  request tz_private.group_expulsions;
begin
  target := tz_private.lock_election_group(p_group_id, actor_id);
  select * into request from tz_private.group_expulsions e where e.id = p_expulsion_id
    and e.group_id = p_group_id and e.status = 'open' and e.model = target.model;
  if not found or request.closes_at <= clock_timestamp() or p_approved is null then
    raise exception 'A votação terminou ou a opção é inválida.' using errcode = '22023';
  end if;
  if request.model = 'presidential' then
    if tz_private.group_leader_id(target.model, target.roles) is distinct from request.president_id then
      raise exception 'O executivo mudou entretanto. Atualiza as votações.' using errcode = '22023';
    end if;
    if actor_id = request.president_id then
      update tz_private.group_expulsions set president_approved = p_approved
      where id = p_expulsion_id and president_approved is null;
      if not found then raise exception 'O teu voto já foi registado.' using errcode = '22023'; end if;
      return;
    end if;
    if not (actor_id = any(tz_private.expulsion_council_members(target, request.member_id))) then
      raise exception 'O teu perfil não pertence ao eleitorado desta votação.' using errcode = '42501';
    end if;
  end if;
  update tz_private.group_expulsion_voters v set has_voted = true
  where v.expulsion_id = p_expulsion_id and v.user_id = actor_id and not v.has_voted;
  if not found then
    if exists (select 1 from tz_private.group_expulsion_voters v where v.expulsion_id = p_expulsion_id and v.user_id = actor_id) then
      raise exception 'O teu voto já foi registado.' using errcode = '22023';
    end if;
    raise exception 'O teu perfil não pertence ao eleitorado desta votação.' using errcode = '42501';
  end if;
  update tz_private.group_expulsions e set yes_count = e.yes_count + p_approved::integer,
    no_count = e.no_count + (not p_approved)::integer where e.id = p_expulsion_id;
end;
$$;

create function public.tz_group_expulsions(p_group_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  target public.groups;
  result jsonb;
begin
  select * into target from public.groups g where g.id = p_group_id and not g.archived;
  if not found or not tz_private.is_group_member(p_group_id, actor_id) then
    raise exception 'A gestão de membros está reservada aos membros do grupo.' using errcode = '42501';
  end if;
  if exists (select 1 from tz_private.group_expulsions e where e.group_id = p_group_id and e.status = 'open') then
    perform tz_private.lock_election_group(p_group_id, actor_id);
    perform tz_private.advance_group_expulsions(p_group_id);
  end if;

  select jsonb_strip_nulls(jsonb_build_object(
    'memberCount', (select count(*) from public.group_members m where m.group_id = g.id),
    'mode', case
      when g.model = 'assembly' then 'vote'
      when g.model = 'monarchy' and tz_private.group_leader_id(g.model, g.roles) = actor_id then 'direct'
      when g.model = 'presidential' and (tz_private.group_leader_id(g.model, g.roles) = actor_id
        or actor_id = any(tz_private.expulsion_council_members(g, null))) then 'vote'
    end,
    'requests', coalesce((
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'id', e.id, 'memberId', e.member_id, 'memberName', e.member_name, 'model', e.model, 'status', e.status,
        'closesAt', e.closes_at, 'decidedAt', e.decided_at,
        'canVote', e.status = 'open' and (v.user_id is not null or actor_id = e.president_id),
        'hasVoted', case when actor_id = e.president_id then e.president_approved is not null else v.has_voted end,
        'yes', case when e.status in ('expelled', 'rejected') and e.model <> 'monarchy' then e.yes_count end,
        'no', case when e.status in ('expelled', 'rejected') and e.model <> 'monarchy' then e.no_count end
      )) order by e.created_at desc, e.id)
      from tz_private.group_expulsions e
      left join tz_private.group_expulsion_voters v on v.expulsion_id = e.id and v.user_id = actor_id
      where e.group_id = g.id), '[]'::jsonb)
  )) into result from public.groups g where g.id = p_group_id and not g.archived and tz_private.is_group_member(g.id, actor_id);
  -- The refresh may itself settle an approved expulsion of the requester.
  return result;
end;
$$;

create function tz_private.advance_due_group_expulsions()
returns void language plpgsql set search_path = ''
as $$
declare target_id uuid;
begin
  for target_id in select g.id from public.groups g where not g.archived and exists (
    select 1 from tz_private.group_expulsions e where e.group_id = g.id and e.status = 'open' and e.closes_at <= clock_timestamp()
  ) order by g.id limit 100 for update of g skip locked loop
    perform tz_private.advance_group_expulsions(target_id);
  end loop;
end;
$$;

revoke all on function tz_private.remove_group_membership(public.groups, uuid), tz_private.reject_expelled_membership(),
  tz_private.expulsion_council_members(public.groups, uuid), tz_private.enforce_group_expulsion(public.groups, uuid),
  tz_private.advance_group_expulsions(uuid), tz_private.advance_due_group_expulsions()
from public, anon, authenticated, service_role;
revoke all on function public.tz_start_group_expulsion(uuid, uuid), public.tz_vote_group_expulsion(uuid, uuid, boolean),
  public.tz_group_expulsions(uuid) from public, anon, authenticated, service_role;
grant execute on function public.tz_start_group_expulsion(uuid, uuid), public.tz_vote_group_expulsion(uuid, uuid, boolean),
  public.tz_group_expulsions(uuid) to authenticated;

do $$
begin
  if to_regprocedure('cron.schedule(text,text,text)') is not null then
    perform cron.schedule('tz-close-group-expulsions', '* * * * *', 'select tz_private.advance_due_group_expulsions()');
  end if;
end;
$$;

notify pgrst, 'reload schema';
commit;
