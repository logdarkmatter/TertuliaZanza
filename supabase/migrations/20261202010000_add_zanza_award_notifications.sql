begin;

alter table tz_private.group_publication_notices
  drop constraint group_publication_notices_kind_check,
  add constraint group_publication_notices_kind_check
    check (kind in ('communication', 'decree', 'zanza-award-open', 'zanza-award-winner'));

create function tz_private.notify_zanza_award()
returns trigger language plpgsql set search_path = ''
as $$
declare
  winner_name text;
begin
  if new.status = 'open' then
    insert into tz_private.group_publication_notices (group_id, kind, content_id, title, published_at)
    values (new.group_id, 'zanza-award-open', new.id,
      format('Zanza de Ouro %s · %s.ª ronda', new.award_year, new.round_number), new.opened_at)
    on conflict (group_id, kind, content_id) do nothing;
  elsif new.status = 'closed' and new.outcome = 'won' then
    select candidate ->> 'label' into winner_name
    from jsonb_array_elements(new.candidates) as candidate
    where candidate ->> 'id' = new.winner_id::text;

    insert into tz_private.group_publication_notices (group_id, kind, content_id, title, published_at)
    values (new.group_id, 'zanza-award-winner', new.id,
      format('Zanza de Ouro %s · %s', new.award_year, winner_name), new.closed_at)
    on conflict (group_id, kind, content_id) do nothing;
  end if;
  return null;
end;
$$;

create trigger notify_zanza_award
after insert or update of status on tz_private.zanza_award_rounds
for each row execute function tz_private.notify_zanza_award();

revoke all on function tz_private.notify_zanza_award() from public, anon, authenticated, service_role;

commit;
