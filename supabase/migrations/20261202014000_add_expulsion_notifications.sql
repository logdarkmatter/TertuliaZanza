begin;

alter table tz_private.group_publication_notices
  drop constraint group_publication_notices_kind_check,
  add constraint group_publication_notices_kind_check
    check (kind in ('communication', 'decree', 'zanza-award-open', 'zanza-award-winner', 'expulsion-result'));

create function tz_private.notify_expulsion_result()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if old.status = 'open' and new.status in ('expelled', 'rejected') then
    insert into tz_private.group_publication_notices (group_id, kind, content_id, title, published_at)
    values (new.group_id, 'expulsion-result', new.id,
      new.member_name || case when new.status = 'expelled' then ' · Expulsão aprovada' else ' · Expulsão rejeitada' end,
      new.decided_at)
    on conflict (group_id, kind, content_id) do nothing;
  end if;
  return null;
end;
$$;

create trigger notify_expulsion_result after update of status on tz_private.group_expulsions
for each row execute function tz_private.notify_expulsion_result();

create function tz_private.official_notifications(p_include_expulsions boolean)
returns jsonb language plpgsql stable set search_path = ''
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
      where p_include_expulsions or n.kind <> 'expulsion-result'
      union all
      select m.id, m.name, 'proposal', p.id, p.title, p.submitted_at
      from memberships m
      join tz_private.group_decree_proposals p on p.group_id = m.id and p.status = 'pending'
      where m.model <> 'assembly' and tz_private.can_manage_group(m.group_record, actor_id)
      union all
      select m.id, m.name, 'expulsion-open', e.id, e.member_name, e.created_at
      from memberships m
      join tz_private.group_expulsions e on e.group_id = m.id and e.model = m.model
        and e.status = 'open' and e.closes_at > statement_timestamp()
      left join tz_private.group_expulsion_voters v on v.expulsion_id = e.id and v.user_id = actor_id
      where p_include_expulsions and case e.model
        when 'assembly' then v.user_id is not null
        when 'presidential' then tz_private.group_leader_id(m.model, (m.group_record).roles) = e.president_id
          and (actor_id = e.president_id or (v.user_id is not null and
            actor_id = any(tz_private.expulsion_council_members(m.group_record, e.member_id))))
        else false
      end
    )
    select jsonb_agg(jsonb_build_object(
      'groupId', group_id, 'groupName', name, 'kind', kind, 'contentId', content_id,
      'title', title, 'publishedAt', published_at
    ) order by published_at desc, content_id)
    from (select * from notices order by published_at desc, content_id limit 100) recent
  ), '[]'::jsonb);
end;
$$;

-- Keep previously loaded clients compatible while the new app starts using the expanded feed.
create or replace function public.tz_official_notifications()
returns jsonb language sql stable security definer set search_path = ''
as $$ select tz_private.official_notifications(false); $$;

create function public.tz_official_notifications_with_expulsions()
returns jsonb language sql stable security definer set search_path = ''
as $$ select tz_private.official_notifications(true); $$;

revoke all on function tz_private.notify_expulsion_result(), tz_private.official_notifications(boolean),
  public.tz_official_notifications_with_expulsions() from public, anon, authenticated, service_role;
grant execute on function public.tz_official_notifications_with_expulsions() to authenticated;

notify pgrst, 'reload schema';
commit;
