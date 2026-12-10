create or replace function public.tz_publish_communication(p_group_id uuid, p_title text, p_text text)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := tz_private.require_actor();
  target public.groups;
  title text := regexp_replace(p_title, '^[[:space:]]+|[[:space:]]+$', '', 'g');
  body text := regexp_replace(p_text, '^[[:space:]]+|[[:space:]]+$', '', 'g');
begin
  select * into target from public.groups g where g.id = p_group_id and not g.archived for update;
  if not found or not tz_private.can_manage_group_operations(target, actor_id) then
    raise exception 'O teu cargo não permite publicar comunicados.' using errcode = '42501';
  end if;
  perform tz_private.validate_official_content(title, body);
  insert into tz_private.group_communications (group_id, author_id, author_name, title, body)
  select target.id, actor_id, p.display_name, title, body from public.profiles p where p.id = actor_id;
end;
$$;
