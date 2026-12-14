begin;

-- Account deletion keeps a pseudonymous profile so group history survives.
-- The auth user is banned and stripped of its identifying e-mail by the
-- delete-account edge function after this migration anonymizes the database.
alter table public.profiles add column deleted_at timestamptz;

-- Gossip moderation is recorded against the platform administrator, never the
-- anonymous author. The author is not stored on the post.
alter table tz_private.gossip_posts
  add column hidden_at timestamptz,
  add column moderated_by uuid references public.profiles(id) on delete set null,
  add column moderation_reason text
    check (moderation_reason is null or char_length(moderation_reason) between 1 and 300);

create index gossip_posts_visible_recent_idx
  on tz_private.gossip_posts(group_id, published_at desc, id)
  where hidden_at is null;

create or replace function public.tz_group_shared_social(p_group_id uuid, p_section text)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare actor_id uuid := tz_private.require_actor();
begin
  if not exists (select 1 from public.groups g where g.id = p_group_id and not g.archived)
    or not tz_private.is_group_member(p_group_id, actor_id) then
    raise exception 'Só os membros do grupo podem consultar as publicações.' using errcode = '42501';
  end if;

  case p_section
    when 'agenda' then
      return jsonb_build_object('eventPosts', coalesce((
        select jsonb_object_agg(discussion.event_id, discussion.posts) from (
          select p.event_id, jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', p.id, 'text', p.body,
            'authorId', p.author_id, 'authorName', p.author_name, 'publishedAt', p.published_at, 'editedAt', p.edited_at
          )) order by p.published_at, p.id) as posts
          from tz_private.event_posts p where p.group_id = p_group_id group by p.event_id
        ) discussion
      ), '{}'::jsonb));
    when 'gossip' then
      return jsonb_build_object('gossip', coalesce((
        select jsonb_agg(jsonb_build_object('id', p.id, 'text', p.body, 'publishedAt', p.published_at, 'hidden', false)
          order by p.published_at desc, p.id) from tz_private.gossip_posts p
        where p.group_id = p_group_id and p.hidden_at is null
      ), '[]'::jsonb), 'hasGossiped', exists (
        select 1 from tz_private.gossip_daily_receipts r where r.group_id = p_group_id and r.user_id = actor_id
          and r.lisbon_day = (statement_timestamp() at time zone 'Europe/Lisbon')::date
      ));
    else raise exception 'Escolhe uma secção de publicações válida.' using errcode = '22023';
  end case;
end;
$$;

create function public.tz_admin_gossip_posts(p_group_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare actor_id uuid := tz_private.require_actor();
begin
  if not tz_private.is_platform_admin(actor_id) then
    raise exception 'A moderação está reservada à administração da plataforma.' using errcode = '42501';
  end if;

  return coalesce((
    select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'id', post.id,
      'groupId', post.group_id,
      'groupName', g.name,
      'text', post.body,
      'publishedAt', post.published_at,
      'hiddenAt', post.hidden_at,
      'moderatorName', moderator.display_name,
      'moderationReason', post.moderation_reason
    )) order by post.published_at desc, post.id)
    from tz_private.gossip_posts post
    join public.groups g on g.id = post.group_id
    left join public.profiles moderator on moderator.id = post.moderated_by
    where p_group_id is null or post.group_id = p_group_id
  ), '[]'::jsonb);
end;
$$;

create function public.tz_moderate_gossip(p_post_id uuid, p_hidden boolean, p_reason text default null)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if not tz_private.is_platform_admin(actor_id) then
    raise exception 'A moderação está reservada à administração da plataforma.' using errcode = '42501';
  end if;
  if p_post_id is null or p_hidden is null then
    raise exception 'Escolhe uma publicação para moderar.' using errcode = '22023';
  end if;
  if reason is not null and char_length(reason) > 300 then
    raise exception 'O motivo da moderação pode ter até 300 caracteres.' using errcode = '22023';
  end if;

  update tz_private.gossip_posts
  set hidden_at = case when p_hidden then clock_timestamp() else null end,
    moderated_by = case when p_hidden then actor_id else null end,
    moderation_reason = case when p_hidden then reason else null end
  where id = p_post_id;

  if not found then
    raise exception 'A publicação já não está disponível.' using errcode = '22023';
  end if;
end;
$$;

-- Deletes the personal account while keeping a pseudonymous identity in the
-- historical record. It is called by the delete-account edge function with the
-- service role after that function validates the member's JWT, then the auth
-- user is banned and its e-mail is replaced.
create function public.tz_delete_account(p_user_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := p_user_id;
  old_name text;
  target_group public.groups;
  next_roles jsonb;
  next_delegate_id uuid;
begin
  if p_user_id is null then
    raise exception 'Escolhe uma conta para eliminar.' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(actor_id::text, 0));

  select p.display_name into old_name from public.profiles p where p.id = actor_id for update;
  if not found then
    raise exception 'Inicia sessão para continuares.' using errcode = '42501';
  end if;

  if exists (
    select 1 from public.groups g
    join public.group_members m on m.group_id = g.id and m.user_id = actor_id
    where not g.archived
      and (tz_private.group_leader_id(g.model, g.roles) = actor_id or g.delegate_id = actor_id)
  ) then
    raise exception 'Passa primeiro o cargo de titular a outro membro antes de eliminares a conta.' using errcode = '22023';
  end if;

  -- Leave every group and clear any remaining office held by the account.
  for target_group in
    select g.* from public.groups g
    join public.group_members m on m.group_id = g.id
    where m.user_id = actor_id
    order by g.id
    for update of g
  loop
    select coalesce(jsonb_agg(case when role ->> 'personId' = actor_id::text
        then role - 'personId' else role end order by position), '[]'::jsonb)
    into next_roles
    from jsonb_array_elements(target_group.roles) with ordinality as original(role, position);

    next_delegate_id := nullif(target_group.delegate_id, actor_id);
    if target_group.roles is distinct from next_roles or target_group.delegate_id is distinct from next_delegate_id then
      update public.groups g
      set roles = next_roles, delegate_id = next_delegate_id,
        executive_revision = g.executive_revision + 1
      where g.id = target_group.id;
    end if;

    delete from tz_private.group_direct_admission_notices
    where group_id = target_group.id and member_id = actor_id;
  end loop;

  delete from public.group_members where user_id = actor_id;
  delete from public.group_admission_votes where voter_id = actor_id;
  delete from public.group_admission_requests where applicant_id = actor_id;
  delete from public.platform_admins where user_id = actor_id;
  delete from tz_private.group_event_responses where user_id = actor_id;
  delete from tz_private.event_reminder_deliveries where user_id = actor_id;
  delete from tz_private.communication_email_deliveries where user_id = actor_id;
  delete from tz_private.zanza_award_email_deliveries where user_id = actor_id;
  delete from tz_private.gossip_daily_receipts where user_id = actor_id;
  delete from tz_private.agenda_poll_voters where user_id = actor_id;
  delete from tz_private.constitution_voters where user_id = actor_id;
  delete from tz_private.council_voters where user_id = actor_id;
  delete from tz_private.election_endorsements where user_id = actor_id;
  delete from tz_private.election_voters where user_id = actor_id;
  delete from tz_private.zanza_award_voters where user_id = actor_id;
  delete from tz_private.group_expulsion_voters where user_id = actor_id;
  delete from tz_private.group_motion_voters where user_id = actor_id;
  delete from tz_private.presidential_nickname_electors where member_id = actor_id;
  delete from tz_private.council_terms where member_id = actor_id;
  delete from tz_private.presidential_drafts where created_by = actor_id;
  update tz_private.presidential_drafts set nominee_id = null where nominee_id = actor_id;

  update tz_private.zanza_award_rounds set supporters = array_remove(supporters, actor_id)
  where actor_id = any(supporters);
  update tz_private.group_motions set support_ids = array_remove(support_ids, actor_id)
  where actor_id = any(support_ids);

  update public.groups set created_by = null where created_by = actor_id;
  update tz_private.group_elections set proposed_leader_id = null where proposed_leader_id = actor_id;

  update tz_private.event_posts set author_name = 'Membro eliminado' where author_id = actor_id;
  update tz_private.group_decree_proposals set author_name = 'Membro eliminado' where author_id = actor_id;
  update tz_private.group_communications set author_name = 'Membro eliminado' where author_id = actor_id;
  update tz_private.constitution_ballots set proposer_name = 'Membro eliminado' where proposer_id = actor_id;
  update tz_private.group_motions set subject_name = 'Membro eliminado' where subject_id = actor_id;
  update tz_private.group_expulsions set member_name = 'Membro eliminado' where member_id = actor_id;
  update tz_private.council_nominees set member_name = 'Membro eliminado' where member_id = actor_id;
  update tz_private.zanza_award_rounds set published_by_name = 'Membro eliminado'
  where published_by_id = actor_id;
  update tz_private.election_options set label = 'Membro eliminado' where candidate_id = actor_id;

  update tz_private.zanza_award_rounds r
  set candidates = (
    select coalesce(jsonb_agg(
      case when candidate ->> 'id' = actor_id::text
        then jsonb_set(candidate, '{label}', to_jsonb('Membro eliminado'::text))
        else candidate end order by position), '[]'::jsonb)
    from jsonb_array_elements(r.candidates) with ordinality as entries(candidate, position)
  )
  where exists (
    select 1 from jsonb_array_elements(r.candidates) candidate
    where candidate ->> 'id' = actor_id::text
  );

  -- Rules store a denormalized author name inside each decree and constitution
  -- version. Replace it so the group history no longer shows the old name.
  update public.groups g
  set rules = jsonb_set(
    jsonb_set(g.rules, '{decrees}', coalesce((
      select jsonb_agg(jsonb_set(decree, '{versions}', coalesce((
        select jsonb_agg(case when version ->> 'authorId' = actor_id::text
          then jsonb_set(version, '{authorName}', to_jsonb('Membro eliminado'::text))
          else version end order by version_position)
        from jsonb_array_elements(decree -> 'versions') with ordinality as versions(version, version_position)
      ), '[]'::jsonb)) order by decree_position)
      from jsonb_array_elements(g.rules -> 'decrees') with ordinality as decrees(decree, decree_position)
    ), '[]'::jsonb)),
    '{constitution}', coalesce((
      select jsonb_agg(case when version ->> 'authorId' = actor_id::text
        then jsonb_set(version, '{authorName}', to_jsonb('Membro eliminado'::text))
        else version end order by version_position)
      from jsonb_array_elements(g.rules -> 'constitution') with ordinality as versions(version, version_position)
    ), '[]'::jsonb)
  )
  where g.rules is not null
    and (
      exists (
        select 1 from jsonb_array_elements(g.rules -> 'decrees') decree,
          jsonb_array_elements(decree -> 'versions') version
        where version ->> 'authorId' = actor_id::text
      )
      or exists (
        select 1 from jsonb_array_elements(g.rules -> 'constitution') version
        where version ->> 'authorId' = actor_id::text
      )
    );

  update tz_private.group_handovers h
  set snapshot = jsonb_set(h.snapshot, '{memberNames}', (
    select coalesce(jsonb_object_agg(key,
      case when key = actor_id::text then 'Membro eliminado' else value end), '{}'::jsonb)
    from jsonb_each_text(h.snapshot -> 'memberNames')
  ))
  where h.snapshot -> 'memberNames' ? actor_id::text;

  if old_name is not null and old_name <> 'Membro eliminado' then
    update tz_private.group_publication_notices
    set title = replace(title, old_name, 'Membro eliminado')
    where position(old_name in title) > 0;
  end if;

  update public.profiles
  set display_name = 'Membro eliminado',
    avatar_initials = 'ME',
    bio = null,
    birth_date = date '1900-01-01',
    gender = 'prefer_not_to_say',
    nationality = 'PT',
    deleted_at = clock_timestamp()
  where id = actor_id;
end;
$$;

revoke all on function public.tz_group_shared_social(uuid, text),
  public.tz_admin_gossip_posts(uuid), public.tz_moderate_gossip(uuid, boolean, text),
  public.tz_delete_account(uuid)
from public, anon, authenticated, service_role;
grant execute on function public.tz_group_shared_social(uuid, text),
  public.tz_admin_gossip_posts(uuid), public.tz_moderate_gossip(uuid, boolean, text)
to authenticated;
grant execute on function public.tz_delete_account(uuid) to service_role;

notify pgrst, 'reload schema';

commit;
