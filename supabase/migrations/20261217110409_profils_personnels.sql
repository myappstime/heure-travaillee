-- Member-controlled profile data; independent of private timesheets, pay and credentials.
-- "Private" limits member-to-member visibility. Authorized admins may read profiles.
create table public.ht_member_profiles (
  user_id uuid primary key default auth.uid() references public.ht_members(user_id) on delete cascade,
  display_name text not null default '' check (char_length(display_name)<=100),
  pseudonym text not null default '' check (char_length(pseudonym)<=60),
  bio text not null default '' check (char_length(bio)<=500),
  instagram text not null default '' check (char_length(instagram)<=200),
  facebook text not null default '' check (char_length(facebook)<=200),
  tiktok text not null default '' check (char_length(tiktok)<=200),
  snapchat text not null default '' check (char_length(snapchat)<=200),
  linkedin text not null default '' check (char_length(linkedin)<=200),
  avatar text check (avatar is null or
    (char_length(avatar)<=180000 and avatar ~ '^data:image/jpeg;base64,[A-Za-z0-9+/]+={0,2}$')),
  is_public boolean not null default false,
  updated_at timestamptz not null default now()
);
create index ht_member_profiles_public on public.ht_member_profiles(display_name,user_id) where is_public;
alter table public.ht_member_profiles enable row level security;
revoke all on public.ht_member_profiles from public, anon, authenticated, service_role;
grant select, delete on public.ht_member_profiles to authenticated;
grant insert (user_id,display_name,pseudonym,bio,instagram,facebook,tiktok,snapchat,linkedin,avatar,is_public),
  update (user_id,display_name,pseudonym,bio,instagram,facebook,tiktok,snapchat,linkedin,avatar,is_public)
  on public.ht_member_profiles to authenticated;

-- An active requester can discover public profiles of active members only.
-- The helper checks visibility without exposing account emails or suspension details.
create function ht_private.public_profile_visible(member_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select (select auth.uid()) is not null and ht_private.is_active() and exists (
    select 1 from public.ht_member_profiles p
      join public.ht_members m on m.user_id=p.user_id
      join auth.users u on u.id=m.user_id
    where p.user_id=member_id and p.is_public and not m.suspended and u.email_confirmed_at is not null
  );
$$;
revoke all on function ht_private.public_profile_visible(uuid) from public, anon, authenticated, service_role;
grant execute on function ht_private.public_profile_visible(uuid) to authenticated;

create policy profile_read on public.ht_member_profiles for select to authenticated using (
  (select ht_private.is_admin())
  or ((select ht_private.is_active()) and user_id=(select auth.uid()))
  or (is_public and ht_private.public_profile_visible(user_id))
);
create policy profile_create on public.ht_member_profiles for insert to authenticated with check (
  (select ht_private.is_active()) and user_id=(select auth.uid())
);
create policy profile_update on public.ht_member_profiles for update to authenticated using (
  (select ht_private.is_active()) and user_id=(select auth.uid())
) with check ((select ht_private.is_active()) and user_id=(select auth.uid()));
create policy profile_delete on public.ht_member_profiles for delete to authenticated using (
  (select ht_private.is_active()) and user_id=(select auth.uid())
);
create function ht_private.profile_touch() returns trigger
language plpgsql set search_path = '' as $$
begin new.updated_at:=clock_timestamp(); return new; end;
$$;
revoke all on function ht_private.profile_touch() from public, anon, authenticated, service_role;
create trigger profile_touch before update on public.ht_member_profiles
for each row execute function ht_private.profile_touch();
