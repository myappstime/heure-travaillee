-- Grant only a bounded extension, preserving previously purchased Premium and video credits.
create or replace function ht_private.offer_premium_days(member_id uuid, duration_days integer)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare expires_at timestamptz;
begin
  if (select auth.uid()) is null or not ht_private.is_admin() then
    raise exception 'Accès interdit' using errcode = '42501';
  end if;
  if duration_days is null or duration_days < 1 or duration_days > 30 then
    raise exception 'Durée comprise entre 1 et 30 jours' using errcode = '22023';
  end if;
  if not exists (select 1 from public.ht_members where user_id = member_id and not suspended) then
    raise exception 'Membre indisponible' using errcode = '42501';
  end if;
  insert into public.ht_premium as access (user_id, premium_until)
    values (member_id, now() + make_interval(days => duration_days))
  on conflict (user_id) do update
    set premium_until = greatest(access.premium_until, now()) + make_interval(days => duration_days)
  returning premium_until into expires_at;
  return expires_at;
end;
$$;
revoke all on function ht_private.offer_premium_days(uuid, integer) from public, anon, authenticated;
grant execute on function ht_private.offer_premium_days(uuid, integer) to authenticated;
create or replace function public.ht_offer_premium_days(member_id uuid, duration_days integer)
returns timestamptz language sql security invoker set search_path = '' as $$
  select ht_private.offer_premium_days(member_id, duration_days);
$$;
revoke all on function public.ht_offer_premium_days(uuid, integer) from public, anon, authenticated;
grant execute on function public.ht_offer_premium_days(uuid, integer) to authenticated;
