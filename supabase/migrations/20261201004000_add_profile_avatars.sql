insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('tz-avatars', 'tz-avatars', false, 98304, array['image/webp', 'image/jpeg'])
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists tz_avatars_read_own on storage.objects;
create policy tz_avatars_read_own on storage.objects
  for select to authenticated
  using (bucket_id = 'tz-avatars' and name = (select auth.uid())::text || '/avatar');

drop policy if exists tz_avatars_insert_own on storage.objects;
create policy tz_avatars_insert_own on storage.objects
  for insert to authenticated
  with check (bucket_id = 'tz-avatars' and name = (select auth.uid())::text || '/avatar');

drop policy if exists tz_avatars_update_own on storage.objects;
create policy tz_avatars_update_own on storage.objects
  for update to authenticated
  using (bucket_id = 'tz-avatars' and name = (select auth.uid())::text || '/avatar')
  with check (bucket_id = 'tz-avatars' and name = (select auth.uid())::text || '/avatar');

drop policy if exists tz_avatars_delete_own on storage.objects;
create policy tz_avatars_delete_own on storage.objects
  for delete to authenticated
  using (bucket_id = 'tz-avatars' and name = (select auth.uid())::text || '/avatar');
