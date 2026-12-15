alter policy premium_read on public.ht_premium
  using (user_id = (select auth.uid()) and (select ht_private.is_active()));

drop policy premium_grant on public.ht_premium;
drop policy premium_extend on public.ht_premium;

revoke insert (user_id, premium_until), update (premium_until) on public.ht_premium from authenticated;

-- The administrator can extend a subscription without reading the member's video progress.
create function ht_private.offer_premium_month(member_id uuid)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  expires_at timestamptz;
begin
  if (select auth.uid()) is null or not ht_private.is_admin() or not exists (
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

revoke all on function ht_private.offer_premium_month(uuid) from public, anon, authenticated, service_role;
grant execute on function ht_private.offer_premium_month(uuid) to authenticated;

create or replace function public.ht_offer_premium_month(member_id uuid)
returns timestamptz
language sql
security invoker
set search_path = ''
as $$
  select ht_private.offer_premium_month(member_id);
$$;
