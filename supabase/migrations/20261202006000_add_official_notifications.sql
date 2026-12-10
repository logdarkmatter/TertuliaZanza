begin;

create table tz_private.group_publication_notices (
  group_id uuid not null references public.groups(id) on delete cascade,
  kind text not null check (kind in ('communication', 'decree')),
  content_id uuid not null,
  title text not null,
  published_at timestamptz not null default statement_timestamp(),
  primary key (group_id, kind, content_id)
);
create index group_publication_notices_recent_idx
  on tz_private.group_publication_notices(group_id, published_at desc);
alter table tz_private.group_publication_notices enable row level security;
revoke all on tz_private.group_publication_notices from public, anon, authenticated, service_role;

create function tz_private.notify_group_communication()
returns trigger language plpgsql set search_path = ''
as $$
begin
  insert into tz_private.group_publication_notices (group_id, kind, content_id, title, published_at)
  values (new.group_id, 'communication', new.id, new.title, new.published_at);
  return null;
end;
$$;

create trigger notify_group_communication
after insert on tz_private.group_communications
for each row execute function tz_private.notify_group_communication();

-- Group creation and revisions of existing decrees do not generate publication notices.
create function tz_private.notify_new_group_decrees()
returns trigger language plpgsql set search_path = ''
as $$
begin
  insert into tz_private.group_publication_notices (group_id, kind, content_id, title)
  select new.id, 'decree', (decree ->> 'id')::uuid, decree -> 'versions' -> 0 ->> 'title'
  from jsonb_array_elements(new.rules -> 'decrees') as decree
  where not exists (
    select 1 from jsonb_array_elements(old.rules -> 'decrees') as previous
    where previous ->> 'id' = decree ->> 'id'
  )
  on conflict (group_id, kind, content_id) do nothing;
  return null;
end;
$$;

create trigger notify_new_group_decrees
after update of rules on public.groups
for each row when (new.rules is distinct from old.rules)
execute function tz_private.notify_new_group_decrees();

create function public.tz_official_notifications()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
begin
  return coalesce((
    with memberships as (
      select g as group_record, g.id, g.name, g.model, m.joined_at
      from public.group_members m
      join public.groups g on g.id = m.group_id and not g.archived
      where m.user_id = actor_id
    ), notices as (
      select m.id as group_id, m.name, n.kind, n.content_id, n.title, n.published_at
      from memberships m
      join tz_private.group_publication_notices n on n.group_id = m.id and n.published_at >= m.joined_at
      union all
      -- Use current authority so the inbox follows appointments and handovers.
      select m.id, m.name, 'proposal', p.id, p.title, p.submitted_at
      from memberships m
      join tz_private.group_decree_proposals p on p.group_id = m.id and p.status = 'pending'
      where m.model <> 'assembly' and tz_private.can_manage_group(m.group_record, actor_id)
    )
    select jsonb_agg(jsonb_build_object(
      'groupId', group_id, 'groupName', name, 'kind', kind, 'contentId', content_id,
      'title', title, 'publishedAt', published_at
    ) order by published_at desc, content_id)
    from (select * from notices order by published_at desc, content_id limit 100) recent
  ), '[]'::jsonb);
end;
$$;

revoke all on function tz_private.notify_group_communication(), tz_private.notify_new_group_decrees(),
  public.tz_official_notifications() from public, anon, authenticated, service_role;
grant execute on function public.tz_official_notifications() to authenticated;

notify pgrst, 'reload schema';
commit;
