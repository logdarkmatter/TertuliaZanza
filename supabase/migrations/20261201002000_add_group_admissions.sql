create function tz_private.admission_vote_counts(target_group_id uuid, target_request_id uuid)
returns table (required_count bigint, yes_count bigint, no_count bigint)
language sql
stable
set search_path = ''
as $$
  select
    ceil(count(*)::numeric * 51 / 100)::bigint,
    count(*) filter (where vote.response = 'yes'),
    count(*) filter (where vote.response = 'no')
  from public.group_members as member
  left join public.group_admission_votes as vote
    on vote.request_id = target_request_id and vote.voter_id = member.user_id
  where member.group_id = target_group_id;
$$;

revoke all on function tz_private.admission_vote_counts(uuid, uuid) from public, anon, authenticated, service_role;

create function public.tz_join_group(p_group_id uuid default null, p_code text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  target_group public.groups%rowtype;
begin
  -- Join, voting and decisions lock the same group row before changing membership.
  if p_code is not null then
    select candidate.* into target_group
    from public.groups as candidate
    where candidate.code = upper(btrim(p_code))
      and (p_group_id is null or candidate.id = p_group_id)
      and not candidate.archived
    for update;

    if not found then
      raise exception 'Código de convite inválido ou grupo indisponível.' using errcode = '22023';
    end if;
  else
    select candidate.* into target_group
    from public.groups as candidate
    where candidate.id = p_group_id
      and candidate.visibility = 'public'
      and not candidate.archived
    for update;

    if not found then
      raise exception 'Grupo indisponível.' using errcode = '22023';
    end if;
  end if;

  if tz_private.is_group_member(target_group.id, actor_id) then
    return jsonb_build_object('groupId', target_group.id, 'status', 'joined');
  end if;

  if target_group.visibility = 'public' or target_group.model = 'assembly' then
    insert into public.group_members (group_id, user_id)
    values (target_group.id, actor_id)
    on conflict (group_id, user_id) do nothing;

    update public.group_admission_requests
    set status = 'approved', resolved_at = statement_timestamp(), resolved_by_id = null
    where group_id = target_group.id and applicant_id = actor_id and status = 'pending';

    return jsonb_build_object('groupId', target_group.id, 'status', 'joined');
  end if;

  insert into public.group_admission_requests (group_id, applicant_id, status)
  values (target_group.id, actor_id, 'pending')
  on conflict (group_id, applicant_id) where status = 'pending' do nothing;

  return jsonb_build_object('groupId', target_group.id, 'status', 'requested');
end;
$$;

create function public.tz_vote_on_admission(p_group_id uuid, p_request_id uuid, p_vote text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  target_group public.groups%rowtype;
  target_request public.group_admission_requests%rowtype;
  required_count bigint;
  no_count bigint;
begin
  if p_vote is null or p_vote not in ('yes', 'no') then
    raise exception 'Escolhe um voto válido.' using errcode = '22023';
  end if;

  select candidate.* into target_group
  from public.groups as candidate
  where candidate.id = p_group_id and not candidate.archived
  for update;

  if not found or not tz_private.is_group_member(p_group_id, actor_id) then
    raise exception 'Grupo indisponível.' using errcode = '42501';
  end if;
  if target_group.visibility <> 'private' or target_group.model = 'assembly' then
    raise exception 'A entrada neste grupo é direta.' using errcode = '22023';
  end if;

  select request.* into target_request
  from public.group_admission_requests as request
  where request.id = p_request_id and request.group_id = p_group_id and request.status = 'pending';

  if not found then
    raise exception 'Este pedido já não está pendente.' using errcode = '22023';
  end if;
  if target_request.applicant_id = actor_id then
    raise exception 'Não podes votar no teu próprio pedido.' using errcode = '42501';
  end if;

  insert into public.group_admission_votes (request_id, voter_id, response)
  values (p_request_id, actor_id, p_vote)
  on conflict (request_id, voter_id) do update set response = excluded.response;

  select counts.required_count, counts.no_count into required_count, no_count
  from tz_private.admission_vote_counts(p_group_id, p_request_id) as counts;

  if no_count >= required_count then
    update public.group_admission_requests
    set status = 'rejected', resolved_at = statement_timestamp(), resolved_by_id = null
    where id = p_request_id;
  end if;
end;
$$;

create function public.tz_decide_admission(p_group_id uuid, p_request_id uuid, p_approved boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  target_group public.groups%rowtype;
  target_request public.group_admission_requests%rowtype;
  required_count bigint;
  yes_count bigint;
begin
  if p_approved is null then
    raise exception 'Escolhe uma decisão válida.' using errcode = '22023';
  end if;

  select candidate.* into target_group
  from public.groups as candidate
  where candidate.id = p_group_id and not candidate.archived
  for update;

  if not found or not tz_private.is_group_member(p_group_id, actor_id) then
    raise exception 'Grupo indisponível.' using errcode = '42501';
  end if;
  if target_group.visibility <> 'private' or target_group.model = 'assembly' then
    raise exception 'A entrada neste grupo é direta.' using errcode = '22023';
  end if;
  if tz_private.group_leader_id(target_group.model, target_group.roles) is distinct from actor_id then
    raise exception 'A decisão final cabe ao titular em funções.' using errcode = '42501';
  end if;

  select request.* into target_request
  from public.group_admission_requests as request
  where request.id = p_request_id and request.group_id = p_group_id and request.status = 'pending';

  if not found then
    raise exception 'Este pedido já não está pendente.' using errcode = '22023';
  end if;

  select counts.required_count, counts.yes_count into required_count, yes_count
  from tz_private.admission_vote_counts(p_group_id, p_request_id) as counts;

  if yes_count < required_count then
    raise exception 'O pedido precisa do apoio de pelo menos 51%% dos membros.' using errcode = '22023';
  end if;

  update public.group_admission_requests
  set status = case when p_approved then 'approved' else 'rejected' end,
      resolved_at = statement_timestamp(),
      resolved_by_id = actor_id
  where id = p_request_id;

  if p_approved then
    insert into public.group_members (group_id, user_id)
    values (p_group_id, target_request.applicant_id)
    on conflict (group_id, user_id) do nothing;
  end if;
end;
$$;

revoke all on function public.tz_join_group(uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.tz_vote_on_admission(uuid, uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.tz_decide_admission(uuid, uuid, boolean) from public, anon, authenticated, service_role;

grant execute on function public.tz_join_group(uuid, text) to authenticated;
grant execute on function public.tz_vote_on_admission(uuid, uuid, text) to authenticated;
grant execute on function public.tz_decide_admission(uuid, uuid, boolean) to authenticated;
