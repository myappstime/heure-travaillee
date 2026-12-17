-- Keep the member's existing row-level policy and their video progress private.
create function ht_private.member_premium_status(member_ids uuid[])
returns table (user_id uuid, premium_until timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null or not ht_private.is_admin() then
    raise exception 'Accès interdit' using errcode = '42501';
  end if;
  if member_ids is null or cardinality(member_ids) > 250 then
    raise exception 'Liste de membres invalide' using errcode = '22023';
  end if;

  return query
    select m.user_id, p.premium_until
    from public.ht_members m
    left join public.ht_premium p on p.user_id = m.user_id
    where m.user_id = any(member_ids);
end;
$$;

create function ht_private.remove_premium_days(member_id uuid, duration_days integer)
returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare
  expires_at timestamptz;
begin
  if (select auth.uid()) is null or not ht_private.is_admin() then
    raise exception 'Accès interdit' using errcode = '42501';
  end if;
  if duration_days is null or duration_days < 1 or duration_days > 30 then
    raise exception 'Durée comprise entre 1 et 30 jours' using errcode = '22023';
  end if;
  if member_id is null or member_id = (select auth.uid()) or not exists (
    select 1 from public.ht_members where user_id = member_id
  ) then
    raise exception 'Membre indisponible' using errcode = '42501';
  end if;

  update public.ht_premium
     set premium_until = greatest(now(), premium_until - make_interval(days => duration_days))
   where user_id = member_id and premium_until > now()
   returning premium_until into expires_at;
  return expires_at;
end;
$$;

create function public.ht_member_premium_status(member_ids uuid[])
returns table (user_id uuid, premium_until timestamptz)
language sql stable security invoker set search_path = '' as $$
  select * from ht_private.member_premium_status(member_ids);
$$;

create function public.ht_remove_premium_days(member_id uuid, duration_days integer)
returns timestamptz
language sql security invoker set search_path = '' as $$
  select ht_private.remove_premium_days(member_id, duration_days);
$$;

revoke all on function ht_private.member_premium_status(uuid[]), ht_private.remove_premium_days(uuid, integer),
  public.ht_member_premium_status(uuid[]), public.ht_remove_premium_days(uuid, integer) from public, anon, authenticated, service_role;
grant execute on function ht_private.member_premium_status(uuid[]), ht_private.remove_premium_days(uuid, integer),
  public.ht_member_premium_status(uuid[]), public.ht_remove_premium_days(uuid, integer) to authenticated;
