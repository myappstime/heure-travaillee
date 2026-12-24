-- Tableau de bord parrainage en lecture seule : pas de modification des portefeuilles.
create function ht_private.admin_referral_stats(search_term text, page_offset integer)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  result jsonb;
  needle text := lower(left(trim(coalesce(search_term,'')),200));
  start_row integer := greatest(coalesce(page_offset,0),0);
begin
  if auth.uid() is null or not ht_private.is_admin() then
    raise exception 'Accès interdit' using errcode = '42501';
  end if;
  with rewards as (
    select user_id, count(*) as confirmed, sum(delta) as points
    from ht_private.timecoin_ledger where referral group by user_id
  ), awaiting as (
    select referrer_id, count(*) as pending
    from ht_private.referral_attributions where credited_at is null group by referrer_id
  ), members as (
    select m.user_id,m.email,m.suspended,
      coalesce(r.confirmed,0) as confirmed,coalesce(a.pending,0) as pending,coalesce(r.points,0) as points
    from public.ht_members m
    left join rewards r on r.user_id=m.user_id
    left join awaiting a on a.referrer_id=m.user_id
    where not exists(select 1 from public.ht_admin where user_id=m.user_id)
  ), matches as (
    select * from members where needle='' or strpos(lower(email),needle)>0
  ), page as (
    select email,suspended,confirmed,pending,points,user_id from matches
      order by confirmed desc,pending desc,lower(email),user_id
      limit 25 offset start_row
  )
  select jsonb_build_object(
    'member_count',(select count(*) from members),
    'active_referrers',(select count(*) from members where confirmed>0),
    'confirmed',(select coalesce(sum(confirmed),0) from members),
    'pending',(select coalesce(sum(pending),0) from members),
    'points',(select coalesce(sum(points),0) from members),
    'match_count',(select count(*) from matches),
    'page_size',25,
    'members',(select coalesce(jsonb_agg(to_jsonb(p)-'user_id' order by p.confirmed desc,p.pending desc,lower(p.email),p.user_id),'[]'::jsonb) from page p)
  ) into result;
  return result;
end;
$$;
create function public.ht_admin_referral_stats(search_term text default '', page_offset integer default 0)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select ht_private.admin_referral_stats(search_term,page_offset);
$$;
revoke all on function ht_private.admin_referral_stats(text,integer), public.ht_admin_referral_stats(text,integer) from public, anon, authenticated, service_role;
grant execute on function ht_private.admin_referral_stats(text,integer), public.ht_admin_referral_stats(text,integer) to authenticated;
