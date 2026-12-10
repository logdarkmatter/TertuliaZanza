insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('tz-anthems', 'tz-anthems', false, 25000000, array['video/mp4'])
on conflict (id) do update set public = false,
  file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create function public.tz_can_read_group_anthem(p_path text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select auth.uid() is not null and (
    split_part(p_path, '/', 1) = auth.uid()::text
    or exists (
      select 1 from public.groups g
      where g.anthem = 'storage:tz-anthems/' || p_path and not g.archived
        and tz_private.is_group_member(g.id, auth.uid())
    )
  );
$$;

revoke all on function public.tz_can_read_group_anthem(text) from public, anon, authenticated, service_role;
grant execute on function public.tz_can_read_group_anthem(text) to authenticated;

create policy tz_anthems_upload_own on storage.objects
  for insert to authenticated with check (
    bucket_id = 'tz-anthems'
    and split_part(name, '/', 1) = (select auth.uid())::text
    and name ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.mp4$'
  );

create policy tz_anthems_read_member on storage.objects
  for select to authenticated using (bucket_id = 'tz-anthems' and public.tz_can_read_group_anthem(name));

create or replace function tz_private.validate_identity(photo text, flag text, anthem text)
returns void
language plpgsql stable set search_path = ''
as $$
declare
  inline_anthem text := anthem;
  anthem_path text;
begin
  if anthem ~ '^storage:tz-anthems/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.mp4$' then
    anthem_path := substring(anthem from char_length('storage:tz-anthems/') + 1);
    if not coalesce(public.tz_can_read_group_anthem(anthem_path), false) or not exists (
      select 1 from storage.objects where bucket_id = 'tz-anthems' and name = anthem_path
    ) then
      raise exception 'O ficheiro do hino está indisponível. Volta a selecionar o vídeo.' using errcode = '22023';
    end if;
    inline_anthem := null;
  end if;
  if coalesce(length(photo), 0) + coalesce(length(flag), 0) + coalesce(length(inline_anthem), 0) > 2000256 then
    raise exception 'Os ficheiros de imagem e áudio podem ocupar até 1,5 MB no total.' using errcode = '22023';
  end if;
  if (photo is not null and photo !~ '^data:image/[a-z0-9.+-]+;base64,[A-Za-z0-9+/]+={0,2}$')
    or (flag is not null and flag !~ '^data:image/[a-z0-9.+-]+;base64,[A-Za-z0-9+/]+={0,2}$')
    or (inline_anthem is not null and inline_anthem !~ '^data:(audio/[a-z0-9.+-]+|video/mp4);base64,[A-Za-z0-9+/]+={0,2}$') then
    raise exception 'Escolhe uma imagem, um ficheiro de áudio ou um vídeo MP4 válido.' using errcode = '22023';
  end if;
  if coalesce(octet_length(decode(split_part(photo, ',', 2), 'base64')), 0)
    + coalesce(octet_length(decode(split_part(flag, ',', 2), 'base64')), 0)
    + coalesce(octet_length(decode(split_part(inline_anthem, ',', 2), 'base64')), 0) > 1500000 then
    raise exception 'Os ficheiros enviados diretamente podem ocupar até 1,5 MB no total.' using errcode = '22023';
  end if;
end;
$$;

create or replace function tz_private.initial_group_rules(p_input jsonb, actor_id uuid, actor_name text)
returns jsonb
language plpgsql set search_path = ''
as $$
declare
  initial_decrees jsonb := coalesce(p_input -> 'initialDecrees', '[]'::jsonb);
  initial_constitution text := btrim(p_input ->> 'initialConstitution');
  author jsonb := jsonb_build_object('version', 1, 'publishedAt', now(), 'authorId', actor_id, 'authorName', actor_name);
  decrees jsonb := '[]'::jsonb;
  constitution jsonb := '[]'::jsonb;
  draft jsonb;
  decree_title text;
  decree_text text;
begin
  if jsonb_typeof(initial_decrees) <> 'array' then
    raise exception 'Os decretos iniciais são inválidos.' using errcode = '22023';
  end if;
  for draft in select value from jsonb_array_elements(initial_decrees)
  loop
    decree_title := btrim(draft ->> 'title');
    decree_text := btrim(draft ->> 'text');
    if jsonb_typeof(draft -> 'title') is distinct from 'string' or jsonb_typeof(draft -> 'text') is distinct from 'string'
      or decree_title !~ '[^[:space:]]' or length(decree_title) > 120
      or decree_text !~ '[^[:space:]]' or length(decree_text) > 3000 then
      raise exception 'Cada decreto inicial precisa de um título e de um texto válidos.' using errcode = '22023';
    end if;
    decrees := decrees || jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'versions',
      jsonb_build_array(author || jsonb_build_object('title', decree_title, 'text', decree_text))));
  end loop;

  if coalesce(jsonb_typeof(p_input -> 'initialConstitution'), 'null') not in ('string', 'null')
    or length(initial_constitution) > 8000 then
    raise exception 'Escreve uma constituição com até 8000 caracteres.' using errcode = '22023';
  end if;
  if initial_constitution ~ '[^[:space:]]' then
    constitution := jsonb_build_array(author || jsonb_build_object('text', initial_constitution));
  end if;
  if decrees = '[]'::jsonb and constitution = '[]'::jsonb then return null; end if;
  return jsonb_build_object('decrees', decrees, 'constitution', constitution);
end;
$$;

notify pgrst, 'reload schema';
