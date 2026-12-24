create role anon;
create role authenticated;
create schema auth;
create table auth.users (
  id uuid primary key,
  email text,
  email_confirmed_at timestamptz,
  raw_user_meta_data jsonb not null default '{}',
  created_at timestamptz not null default now(),
  is_anonymous boolean not null default false
);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;
grant usage on schema auth to authenticated, anon;

create table public.ht_admin (
  user_id uuid primary key references auth.users on delete cascade,
  singleton boolean not null default true unique check (singleton)
);
create table public.ht_data (
  user_id uuid primary key references auth.users on delete cascade,
  payload jsonb not null default '{}',
  updated_at timestamptz not null default now()
);
create table public.ht_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  subject text not null check (length(subject) between 1 and 200),
  category text not null,
  status text not null default 'pending' check (status in ('pending','in_progress','resolved','closed')),
  created_at timestamptz not null default now()
);
create table public.ht_messages (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.ht_requests on delete cascade,
  sender_id uuid not null default auth.uid() references auth.users on delete cascade,
  body text not null check (length(body) between 1 and 10000),
  created_at timestamptz not null default now()
);
alter table public.ht_admin enable row level security;
alter table public.ht_data enable row level security;
alter table public.ht_requests enable row level security;
alter table public.ht_messages enable row level security;
create policy admin_self on public.ht_admin for select to authenticated using (user_id = auth.uid());
create policy data_owner on public.ht_data for all to authenticated
using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy request_read on public.ht_requests for select to authenticated
using (user_id = auth.uid() or exists (select 1 from public.ht_admin where user_id = auth.uid()));
create policy request_create on public.ht_requests for insert to authenticated
with check (user_id = auth.uid() and status = 'pending');
create policy request_admin_update on public.ht_requests for update to authenticated
using (exists (select 1 from public.ht_admin where user_id = auth.uid()));
create policy message_read on public.ht_messages for select to authenticated
using (exists (select 1 from public.ht_requests r where r.id = ht_messages.request_id));
create policy message_create on public.ht_messages for insert to authenticated
with check (sender_id = auth.uid() and exists (
  select 1 from public.ht_requests r where r.id = ht_messages.request_id and r.status <> 'closed'
));
grant select on public.ht_admin, public.ht_requests, public.ht_messages to authenticated;
grant select, insert, update, delete on public.ht_data to authenticated;
