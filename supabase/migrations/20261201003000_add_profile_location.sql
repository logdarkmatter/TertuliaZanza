-- Align existing hosted profiles with the optional location field used by the app.
alter table public.profiles
  add column if not exists location text;

grant select (location), update (location) on table public.profiles to authenticated;

notify pgrst, 'reload schema';
