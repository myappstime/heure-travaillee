-- Extend the tables already provisioned for Heure travaillée.
do $$
begin
  if not exists (
    select 1 from public.ht_admin a join auth.users u on u.id = a.user_id
    where lower(u.email) = 'tm--13@msn.com' and u.email_confirmed_at is not null
  ) then
    raise exception 'Le compte administrateur confirmé est introuvable';
  end if;
end;
$$;

create schema if not exists ht_private;
revoke all on schema ht_private from public, anon, authenticated;
grant usage on schema ht_private to authenticated;

create table public.ht_members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  created_at timestamptz not null default now(),
  suspended boolean not null default false
);

create table public.ht_notifications (
  id bigint generated always as identity primary key,
  recipient_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('signup', 'request', 'message', 'reply')),
  request_id uuid references public.ht_requests(id) on delete cascade,
  member_id uuid references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  read_at timestamptz
);

create table public.ht_data_backups (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  payload jsonb not null check (jsonb_typeof(payload) = 'object'),
  created_at timestamptz not null default now()
);

alter table public.ht_data add column revision bigint not null default 1;
alter table public.ht_data alter column user_id set default auth.uid();
alter table public.ht_data add constraint ht_data_payload_object
  check (jsonb_typeof(payload) = 'object') not valid;

create function ht_private.bump_revision() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.revision := old.revision + 1;
  new.updated_at := clock_timestamp();
  return new;
end;
$$;
create trigger ht_data_revision before update on public.ht_data
for each row execute function ht_private.bump_revision();

insert into public.ht_members (user_id, email, created_at)
select id, email, created_at from auth.users
where email is not null and not is_anonymous;

create function ht_private.is_admin() returns boolean language sql stable security definer
set search_path = '' as $$
  select exists (
    select 1 from public.ht_admin a join auth.users u on u.id = a.user_id
    where a.user_id = auth.uid() and lower(u.email) = 'tm--13@msn.com'
      and u.email_confirmed_at is not null
  );
$$;

create function ht_private.is_active() returns boolean language sql stable security definer
set search_path = '' as $$
  select exists (
    select 1 from public.ht_members m join auth.users u on u.id = m.user_id
    where m.user_id = auth.uid() and not m.suspended and u.email_confirmed_at is not null
  );
$$;

create function ht_private.register_member() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.email is null or new.is_anonymous then
    return new;
  end if;
  insert into public.ht_members (user_id, email, created_at)
  values (new.id, new.email, new.created_at)
  on conflict (user_id) do update set email = excluded.email;
  if tg_op = 'INSERT' then
    insert into public.ht_notifications (recipient_id, kind, member_id)
    select a.user_id, 'signup', new.id
    from public.ht_admin a join auth.users u on u.id = a.user_id
    where lower(u.email) = 'tm--13@msn.com' and u.email_confirmed_at is not null
      and a.user_id <> new.id;
  end if;
  return new;
end;
$$;
create trigger ht_auth_member after insert or update of email on auth.users
for each row execute function ht_private.register_member();

create function ht_private.notify_request() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not ht_private.is_admin() then
    insert into public.ht_notifications (recipient_id, kind, request_id, member_id)
    select a.user_id, 'request', new.id, new.user_id
    from public.ht_admin a join auth.users u on u.id = a.user_id
    where lower(u.email) = 'tm--13@msn.com' and u.email_confirmed_at is not null;
  end if;
  return new;
end;
$$;
create trigger ht_request_notification after insert on public.ht_requests
for each row execute function ht_private.notify_request();

create function ht_private.notify_message() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid;
begin
  select user_id into owner_id from public.ht_requests where id = new.request_id;
  if ht_private.is_admin() and new.sender_id <> owner_id then
    insert into public.ht_notifications (recipient_id, kind, request_id)
    values (owner_id, 'reply', new.request_id);
  elsif exists (
    select 1 from public.ht_messages where request_id = new.request_id and id <> new.id
  ) then
    insert into public.ht_notifications (recipient_id, kind, request_id, member_id)
    select a.user_id, 'message', new.request_id, owner_id
    from public.ht_admin a join auth.users u on u.id = a.user_id
    where lower(u.email) = 'tm--13@msn.com' and u.email_confirmed_at is not null
      and a.user_id <> new.sender_id;
  end if;
  return new;
end;
$$;
create trigger ht_message_notification after insert on public.ht_messages
for each row execute function ht_private.notify_message();

revoke execute on all functions in schema ht_private from public, anon, authenticated;
grant execute on function ht_private.is_admin(), ht_private.is_active() to authenticated;

alter table public.ht_members enable row level security;
alter table public.ht_notifications enable row level security;
alter table public.ht_data_backups enable row level security;

revoke all on public.ht_admin, public.ht_data, public.ht_requests, public.ht_messages,
  public.ht_members, public.ht_notifications, public.ht_data_backups from public, anon, authenticated;
grant select on public.ht_admin, public.ht_data, public.ht_requests, public.ht_messages,
  public.ht_members, public.ht_notifications, public.ht_data_backups to authenticated;
grant insert (user_id, payload), update (payload) on public.ht_data to authenticated;
grant insert (id, user_id, subject, category), update (status) on public.ht_requests to authenticated;
grant insert (id, request_id, sender_id, body) on public.ht_messages to authenticated;
grant update (suspended) on public.ht_members to authenticated;
grant update (read_at) on public.ht_notifications to authenticated;
grant insert (id, user_id, payload) on public.ht_data_backups to authenticated;

drop policy admin_self on public.ht_admin;
create policy admin_self on public.ht_admin for select to authenticated
using (user_id = (select auth.uid()) and (select ht_private.is_admin()));

drop policy data_owner on public.ht_data;
create policy data_owner on public.ht_data for all to authenticated
using (user_id = (select auth.uid()) and (select ht_private.is_active()))
with check (user_id = (select auth.uid()) and (select ht_private.is_active()));

create policy backup_owner on public.ht_data_backups for all to authenticated
using (user_id = (select auth.uid()) and (select ht_private.is_active()))
with check (user_id = (select auth.uid()) and (select ht_private.is_active()));

create policy members_read on public.ht_members for select to authenticated
using (user_id = (select auth.uid()) or (select ht_private.is_admin()));
create policy members_admin_suspend on public.ht_members for update to authenticated
using ((select ht_private.is_admin()) and user_id <> (select auth.uid()))
with check ((select ht_private.is_admin()) and user_id <> (select auth.uid()));

create policy notifications_recipient on public.ht_notifications for select to authenticated
using (recipient_id = (select auth.uid()));
create policy notifications_mark_read on public.ht_notifications for update to authenticated
using (recipient_id = (select auth.uid()))
with check (recipient_id = (select auth.uid()));

drop policy request_read on public.ht_requests;
create policy request_read on public.ht_requests for select to authenticated
using ((select ht_private.is_admin())
       or (user_id = (select auth.uid()) and (select ht_private.is_active())));
drop policy request_create on public.ht_requests;
create policy request_create on public.ht_requests for insert to authenticated
with check (
  status = 'pending' and length(trim(subject)) > 0
  and category in ('request', 'bug', 'suggestion', 'message')
  and ((user_id = (select auth.uid()) and (select ht_private.is_active())
        and not (select ht_private.is_admin()))
       or ((select ht_private.is_admin()) and category = 'message'
           and user_id <> (select auth.uid()) and exists (
             select 1 from public.ht_members m where m.user_id = ht_requests.user_id and not m.suspended
           )))
);
drop policy request_admin_update on public.ht_requests;
create policy request_admin_update on public.ht_requests for update to authenticated
using ((select ht_private.is_admin())) with check ((select ht_private.is_admin()));

-- Request RLS already limits each conversation to its member and the administrator.
drop policy message_create on public.ht_messages;
create policy message_create on public.ht_messages for insert to authenticated
with check (sender_id = (select auth.uid()) and length(trim(body)) > 0 and exists (
  select 1 from public.ht_requests r where r.id = request_id and r.status <> 'closed'
));

create index ht_requests_owner_date on public.ht_requests (user_id, created_at desc);
create index ht_messages_request_date on public.ht_messages (request_id, created_at, id);
create index ht_notifications_unread on public.ht_notifications (recipient_id, created_at desc)
  where read_at is null;
create index ht_notifications_request on public.ht_notifications (request_id);
create index ht_notifications_member on public.ht_notifications (member_id);
create index ht_data_backups_owner_date on public.ht_data_backups (user_id, created_at desc);

create function public.ht_open_request(
  actor_id uuid, request_id uuid, message_id uuid, subject text, category text, body text, member_id uuid default null
) returns uuid language plpgsql security invoker set search_path = '' as $$
begin
  if actor_id is distinct from auth.uid() then
    raise insufficient_privilege;
  end if;
  insert into public.ht_requests (id, user_id, subject, category)
  values (request_id, coalesce(member_id, actor_id), trim(subject), category);
  insert into public.ht_messages (id, request_id, body)
  values (message_id, request_id, trim(body));
  return request_id;
end;
$$;
revoke execute on function public.ht_open_request(uuid, uuid, uuid, text, text, text, uuid) from public, anon;
grant execute on function public.ht_open_request(uuid, uuid, uuid, text, text, text, uuid) to authenticated;
