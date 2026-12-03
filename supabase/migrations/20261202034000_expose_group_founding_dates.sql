begin;

-- Keep the group's historical founding date separate from its creation in the application.
alter table public.groups add column if not exists founded_on date;

create or replace function public.tz_group_workspace()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  admin boolean := tz_private.is_platform_admin(actor_id);
  workspace jsonb;
begin
  with visible_groups as (
    select g.*, own.user_id is not null as is_member, application.id as own_request_id
    from public.groups g
    left join public.group_members own on own.group_id = g.id and own.user_id = actor_id
    left join lateral (
      select r.id, r.status
      from public.group_admission_requests r
      where r.group_id = g.id and r.applicant_id = actor_id
      order by r.requested_at desc, r.id desc
      limit 1
    ) application on g.visibility = 'private' and not g.archived and application.status in ('pending', 'rejected')
    where admin or (not g.archived and (own.user_id is not null or g.visibility = 'public' or application.id is not null))
  )
  select jsonb_build_object(
    'isAdmin', admin,
    'people', (
      select jsonb_agg(tz_private.profile_identity(person.user_id) order by person.user_id)
      from (
        select actor_id as user_id
        union
        select m.user_id from visible_groups g
        join public.group_members m on m.group_id = g.id where g.is_member or admin
      ) person
    ),
    'groups', coalesce((
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'id', g.id,
        'name', g.name,
        'description', g.description,
        'visibility', g.visibility,
        'model', g.model,
        'termMonths', case when g.model <> 'assembly' then g.term_months end,
        'cover', g.cover,
        'location', g.location,
        'createdAt', g.created_at,
        'foundedOn', g.founded_on,
        'archived', g.archived,
        'memberCount', (select count(*) from public.group_members m where m.group_id = g.id),
        'members', case when g.is_member or admin then coalesce((
          select jsonb_agg(tz_private.profile_identity(m.user_id) order by m.joined_at, m.user_id)
          from public.group_members m where m.group_id = g.id
        ), '[]'::jsonb) else '[]'::jsonb end,
        'roles', case when g.is_member or admin then g.roles else '[]'::jsonb end,
        'executiveRevision', case when g.is_member or admin then g.executive_revision end,
        'governance', case when g.is_member or admin then jsonb_build_object(
          'mandateId', g.id, 'executiveStartedAt', g.created_at, 'delegateId', g.delegate_id,
          'elections', '[]'::jsonb, 'history', '[]'::jsonb
        ) end,
        'code', case when g.is_member and not g.archived then g.code end,
        'photo', case when g.is_member and not g.archived then g.photo end,
        'flag', case when g.is_member and not g.archived then g.flag end,
        'anthem', case when g.is_member and not g.archived then g.anthem end,
        'rules', case when g.is_member and not g.archived then g.rules end,
        'admissionRequests', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', request.id,
            'applicant', tz_private.profile_identity(request.applicant_id),
            'requestedAt', request.requested_at,
            'status', request.status,
            'resolvedAt', request.resolved_at,
            'resolvedById', case when g.is_member then request.resolved_by_id end,
            'votes', case when g.is_member then coalesce((
              select jsonb_object_agg(vote.voter_id, vote.response)
              from public.group_admission_votes vote
              where vote.request_id = request.id
            ), '{}'::jsonb) else '{}'::jsonb end
          ) order by request.requested_at desc, request.id desc)
          from public.group_admission_requests request
          where request.group_id = g.id and ((g.is_member and not g.archived)
            or (g.own_request_id is not null and request.applicant_id = actor_id))
        ), '[]'::jsonb)
      )) order by g.created_at desc, g.id) from visible_groups g
    ), '[]'::jsonb)
  ) into workspace;
  return workspace;
end;
$$;

notify pgrst, 'reload schema';

commit;
