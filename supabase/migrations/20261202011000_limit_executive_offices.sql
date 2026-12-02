begin;

create function tz_private.limit_group_offices()
returns trigger language plpgsql set search_path = ''
as $$
declare
  office_kind text := case new.model when 'presidential' then 'minister' when 'monarchy' then 'councilor' end;
  office_count integer;
  previous_count integer := 0;
begin
  if office_kind is null then return new; end if;
  select count(*) into office_count from jsonb_array_elements(new.roles) as office
  where office ->> 'kind' = office_kind;

  if tg_op = 'UPDATE' then
    if old.model = new.model then
      select count(*) into previous_count from jsonb_array_elements(old.roles) as office
      where office ->> 'kind' = office_kind;
    end if;
  end if;

  -- Existing executives can retain and reduce their legacy offices as members choose.
  if office_count > greatest(4, previous_count) then
    raise exception '%', case new.model when 'presidential' then 'O grupo pode ter até 4 ministérios.'
      else 'O rei pode ter até 4 conselheiros.' end using errcode = '22023';
  end if;
  return new;
end;
$$;

create trigger limit_group_offices before insert or update of roles, model on public.groups
for each row execute function tz_private.limit_group_offices();

create function tz_private.limit_presidential_draft_offices()
returns trigger language plpgsql set search_path = ''
as $$
declare office_count integer;
begin
  select count(*) into office_count
  from jsonb_array_elements_text(coalesce(new.input -> 'offices', '[]'::jsonb)) as office(name)
  where name ~ '[^[:space:]]';
  if office_count > 4 then
    raise exception 'O grupo pode ter até 4 ministérios.' using errcode = '22023';
  end if;
  return new;
end;
$$;

create trigger limit_presidential_draft_offices before insert or update of input on tz_private.presidential_drafts
for each row execute function tz_private.limit_presidential_draft_offices();

revoke all on function tz_private.limit_group_offices(), tz_private.limit_presidential_draft_offices()
from public, anon, authenticated, service_role;

commit;
