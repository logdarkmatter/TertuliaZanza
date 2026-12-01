create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null,
  birth_date date not null,
  gender text not null,
  nationality text not null,
  location text,
  bio text,

  constraint profiles_display_name_not_blank check (display_name ~ '[^[:space:]]'),
  constraint profiles_birth_date_valid check (
    birth_date between date '0001-01-01' and (current_timestamp at time zone 'Europe/Lisbon')::date
  ),
  constraint profiles_gender_valid check (gender in ('male', 'female', 'other', 'prefer_not_to_say')),
  -- Keep these ISO 3166-1 alpha-2 codes and XK in sync with src/nationalities.ts.
  constraint profiles_nationality_valid check (nationality in (
    'AD', 'AE', 'AF', 'AG', 'AI', 'AL', 'AM', 'AO', 'AQ', 'AR', 'AS', 'AT', 'AU', 'AW', 'AX', 'AZ', 'BA', 'BB',
    'BD', 'BE', 'BF', 'BG', 'BH', 'BI', 'BJ', 'BL', 'BM', 'BN', 'BO', 'BQ', 'BR', 'BS', 'BT', 'BV', 'BW', 'BY',
    'BZ', 'CA', 'CC', 'CD', 'CF', 'CG', 'CH', 'CI', 'CK', 'CL', 'CM', 'CN', 'CO', 'CR', 'CU', 'CV', 'CW', 'CX',
    'CY', 'CZ', 'DE', 'DJ', 'DK', 'DM', 'DO', 'DZ', 'EC', 'EE', 'EG', 'EH', 'ER', 'ES', 'ET', 'FI', 'FJ', 'FK',
    'FM', 'FO', 'FR', 'GA', 'GB', 'GD', 'GE', 'GF', 'GG', 'GH', 'GI', 'GL', 'GM', 'GN', 'GP', 'GQ', 'GR', 'GS',
    'GT', 'GU', 'GW', 'GY', 'HK', 'HM', 'HN', 'HR', 'HT', 'HU', 'ID', 'IE', 'IL', 'IM', 'IN', 'IO', 'IQ', 'IR',
    'IS', 'IT', 'JE', 'JM', 'JO', 'JP', 'KE', 'KG', 'KH', 'KI', 'KM', 'KN', 'KP', 'KR', 'KW', 'KY', 'KZ', 'LA',
    'LB', 'LC', 'LI', 'LK', 'LR', 'LS', 'LT', 'LU', 'LV', 'LY', 'MA', 'MC', 'MD', 'ME', 'MF', 'MG', 'MH', 'MK',
    'ML', 'MM', 'MN', 'MO', 'MP', 'MQ', 'MR', 'MS', 'MT', 'MU', 'MV', 'MW', 'MX', 'MY', 'MZ', 'NA', 'NC', 'NE',
    'NF', 'NG', 'NI', 'NL', 'NO', 'NP', 'NR', 'NU', 'NZ', 'OM', 'PA', 'PE', 'PF', 'PG', 'PH', 'PK', 'PL', 'PM',
    'PN', 'PR', 'PS', 'PT', 'PW', 'PY', 'QA', 'RE', 'RO', 'RS', 'RU', 'RW', 'SA', 'SB', 'SC', 'SD', 'SE', 'SG',
    'SH', 'SI', 'SJ', 'SK', 'SL', 'SM', 'SN', 'SO', 'SR', 'SS', 'ST', 'SV', 'SX', 'SY', 'SZ', 'TC', 'TD', 'TF',
    'TG', 'TH', 'TJ', 'TK', 'TL', 'TM', 'TN', 'TO', 'TR', 'TT', 'TV', 'TW', 'TZ', 'UA', 'UG', 'UM', 'US', 'UY',
    'UZ', 'VA', 'VC', 'VE', 'VG', 'VI', 'VN', 'VU', 'WF', 'WS', 'XK', 'YE', 'YT', 'ZA', 'ZM', 'ZW'
  ))
);

alter table public.profiles enable row level security;

revoke all on table public.profiles from public, anon, authenticated;
grant select (id, display_name, birth_date, gender, nationality, location, bio) on table public.profiles to authenticated;
grant update (display_name, birth_date, gender, nationality, location, bio) on table public.profiles to authenticated;

create policy profiles_select_own on public.profiles
  for select to authenticated
  using (id = (select auth.uid()));

create policy profiles_update_own on public.profiles
  for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

create function public.create_profile_for_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  profile_data jsonb := new.raw_user_meta_data;
begin
  if jsonb_typeof(profile_data -> 'display_name') is distinct from 'string'
    or jsonb_typeof(profile_data -> 'birth_date') is distinct from 'string'
    or jsonb_typeof(profile_data -> 'gender') is distinct from 'string'
    or jsonb_typeof(profile_data -> 'nationality') is distinct from 'string'
    or coalesce(jsonb_typeof(profile_data -> 'bio'), 'null') not in ('string', 'null')
    or (profile_data ->> 'birth_date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    raise exception 'Invalid signup profile fields' using errcode = '22023';
  end if;

  insert into public.profiles (id, display_name, birth_date, gender, nationality, bio)
  values (
    new.id,
    btrim(profile_data ->> 'display_name'),
    (profile_data ->> 'birth_date')::date,
    profile_data ->> 'gender',
    profile_data ->> 'nationality',
    nullif(btrim(profile_data ->> 'bio'), '')
  );

  return new;
end;
$$;

revoke all on function public.create_profile_for_new_user() from public, anon, authenticated, service_role;

create trigger on_tz_auth_user_created
  after insert on auth.users
  for each row execute function public.create_profile_for_new_user();
