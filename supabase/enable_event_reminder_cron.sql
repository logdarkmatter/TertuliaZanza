create extension if not exists pg_cron;
create extension if not exists pg_net;

do $$
begin
  if (select count(distinct name) from vault.decrypted_secrets
      where name in ('event_reminder_project_url', 'event_reminder_secret')
        and length(decrypted_secret) > 0) <> 2 then
    raise exception 'Add event_reminder_project_url and event_reminder_secret to Supabase Vault first.';
  end if;
end;
$$;

select cron.schedule('tz-event-reminders', '*/5 * * * *', $job$
  select net.http_post(
    url := rtrim((select decrypted_secret from vault.decrypted_secrets where name = 'event_reminder_project_url'), '/')
      || '/functions/v1/send-event-reminders',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-reminder-secret',
      (select decrypted_secret from vault.decrypted_secrets where name = 'event_reminder_secret')),
    body := '{}'::jsonb,
    timeout_milliseconds := 90000
  );
$job$);
