begin;

create table tz_private.communication_email_deliveries (
  communication_id uuid not null references tz_private.group_communications(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  claim_id uuid unique,
  due_again_at timestamptz not null default statement_timestamp(),
  attempts integer not null default 0,
  sent_at timestamptz,
  primary key (communication_id, user_id)
);

create index communication_email_deliveries_pending_idx
  on tz_private.communication_email_deliveries(due_again_at, communication_id, user_id)
  where sent_at is null and attempts < 5;

alter table tz_private.communication_email_deliveries enable row level security;
revoke all on tz_private.communication_email_deliveries from public, anon, authenticated, service_role;

create or replace function tz_private.notify_group_communication()
returns trigger language plpgsql set search_path = ''
as $$
begin
  insert into tz_private.group_publication_notices (group_id, kind, content_id, title, published_at)
  values (new.group_id, 'communication', new.id, new.title, new.published_at);

  insert into tz_private.communication_email_deliveries (communication_id, user_id)
  select new.id, member.user_id
  from public.group_members member
  join auth.users account on account.id = member.user_id
  where member.group_id = new.group_id and member.joined_at <= new.published_at
    and account.email_confirmed_at is not null and length(btrim(account.email)) > 0;

  return null;
end;
$$;

create function public.tz_claim_communication_emails()
returns setof uuid language sql volatile security definer set search_path = ''
as $$
  with pending as (
    select delivery.communication_id, delivery.user_id
    from tz_private.communication_email_deliveries delivery
    join tz_private.group_communications communication on communication.id = delivery.communication_id
    join public.groups g on g.id = communication.group_id and not g.archived
    join public.group_members member on member.group_id = g.id and member.user_id = delivery.user_id
      and member.joined_at <= communication.published_at
    join auth.users account on account.id = delivery.user_id
      and account.email_confirmed_at is not null and length(btrim(account.email)) > 0
    where delivery.sent_at is null and delivery.attempts < 5 and delivery.due_again_at <= statement_timestamp()
    order by delivery.due_again_at, delivery.communication_id, delivery.user_id
    limit 10 for update of delivery skip locked
  )
  update tz_private.communication_email_deliveries delivery
  set claim_id = gen_random_uuid(), attempts = delivery.attempts + 1,
    due_again_at = statement_timestamp() + interval '10 minutes'
  from pending
  where delivery.communication_id = pending.communication_id and delivery.user_id = pending.user_id
  returning delivery.claim_id;
$$;

create function public.tz_load_communication_email(p_claim_id uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'address', btrim(account.email), 'communicationId', communication.id, 'groupId', g.id,
    'title', communication.title, 'body', communication.body, 'authorName', communication.author_name,
    'groupName', g.name, 'messageId', concat('state-communication.', communication.id, '.', delivery.user_id)
  )
  from tz_private.communication_email_deliveries delivery
  join tz_private.group_communications communication on communication.id = delivery.communication_id
  join public.groups g on g.id = communication.group_id and not g.archived
  join public.group_members member on member.group_id = g.id and member.user_id = delivery.user_id
    and member.joined_at <= communication.published_at
  join auth.users account on account.id = delivery.user_id
    and account.email_confirmed_at is not null and length(btrim(account.email)) > 0
  where delivery.claim_id = p_claim_id and delivery.sent_at is null and delivery.due_again_at > statement_timestamp();
$$;

create function public.tz_complete_communication_email(p_claim_id uuid)
returns void language sql volatile security definer set search_path = ''
as $$
  update tz_private.communication_email_deliveries
  set sent_at = statement_timestamp()
  where claim_id = p_claim_id and sent_at is null;
$$;

revoke all on function public.tz_claim_communication_emails(), public.tz_load_communication_email(uuid),
  public.tz_complete_communication_email(uuid) from public, anon, authenticated, service_role;
grant execute on function public.tz_claim_communication_emails(), public.tz_load_communication_email(uuid),
  public.tz_complete_communication_email(uuid) to service_role;

notify pgrst, 'reload schema';

commit;
