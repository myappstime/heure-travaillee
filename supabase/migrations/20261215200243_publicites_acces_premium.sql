create table public.ht_ad_settings (
  singleton boolean primary key default true check (singleton),
  ads_enabled boolean not null default false
);

insert into public.ht_ad_settings (singleton) values (true);

create table public.ht_premium (
  user_id uuid primary key references public.ht_members (user_id) on delete cascade,
  premium_until timestamptz,
  confirmed_videos smallint not null default 0 check (confirmed_videos between 0 and 14)
);

create table public.ht_premium_video_events (
  event_id text primary key check (char_length(event_id) between 1 and 255),
  user_id uuid not null references public.ht_members (user_id) on delete cascade,
  credited_at timestamptz not null default now()
);

alter table public.ht_ad_settings enable row level security;
alter table public.ht_premium enable row level security;
alter table public.ht_premium_video_events enable row level security;

revoke all on public.ht_ad_settings, public.ht_premium, public.ht_premium_video_events
  from public, anon, authenticated, service_role;
grant select on public.ht_ad_settings to authenticated, service_role;
grant update (ads_enabled) on public.ht_ad_settings to authenticated;
grant select on public.ht_premium to authenticated, service_role;
grant insert (user_id, premium_until), update (premium_until) on public.ht_premium to authenticated;
grant insert, update on public.ht_premium to service_role;
grant insert on public.ht_premium_video_events to service_role;
grant select on public.ht_members to service_role;

create policy ad_settings_read on public.ht_ad_settings for select to authenticated using (true);
create policy ad_settings_admin on public.ht_ad_settings for update to authenticated
  using ((select ht_private.is_admin())) with check ((select ht_private.is_admin()));

create policy premium_read on public.ht_premium for select to authenticated
  using ((select ht_private.is_admin()) or (user_id = (select auth.uid()) and (select ht_private.is_active())));
create policy premium_grant on public.ht_premium for insert to authenticated
  with check ((select ht_private.is_admin()));
create policy premium_extend on public.ht_premium for update to authenticated
  using ((select ht_private.is_admin())) with check ((select ht_private.is_admin()));

create function public.ht_offer_premium_month(member_id uuid)
returns timestamptz
language plpgsql
security invoker
set search_path = ''
as $$
declare
  expires_at timestamptz;
begin
  if not ht_private.is_admin() or not exists (
    select 1 from public.ht_members where user_id = member_id and not suspended
  ) then
    raise exception 'Accès interdit' using errcode = '42501';
  end if;

  insert into public.ht_premium as access (user_id, premium_until)
    values (member_id, now() + interval '1 month')
  on conflict (user_id) do update
    set premium_until = greatest(access.premium_until, now()) + interval '1 month'
  returning premium_until into expires_at;
  return expires_at;
end;
$$;

revoke all on function public.ht_offer_premium_month(uuid) from public, anon, authenticated, service_role;
grant execute on function public.ht_offer_premium_month(uuid) to authenticated;

-- Called only by a trusted server after it authenticates a video completion.
create function public.ht_credit_premium_video(member_id uuid, verified_event_id text)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  access public.ht_premium%rowtype;
begin
  if not exists (select 1 from public.ht_ad_settings where singleton and ads_enabled)
    or not exists (select 1 from public.ht_members where user_id = member_id and not suspended)
  then
    return false;
  end if;

  insert into public.ht_premium (user_id) values (member_id) on conflict do nothing;
  select * into access from public.ht_premium where user_id = member_id for update;
  if access.premium_until > now() then
    return false;
  end if;

  insert into public.ht_premium_video_events (event_id, user_id)
    values (verified_event_id, member_id) on conflict do nothing;
  if not found then
    return false;
  end if;

  update public.ht_premium
    set confirmed_videos = (access.confirmed_videos + 1) % 15,
        premium_until = case when access.confirmed_videos = 14 then now() + interval '1 month'
                             else access.premium_until end
    where user_id = member_id;
  return true;
end;
$$;

revoke all on function public.ht_credit_premium_video(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.ht_credit_premium_video(uuid, text) to service_role;
