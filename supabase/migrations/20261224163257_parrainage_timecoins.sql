-- Parrainage : 5 TimeCoins par nouvelle inscription confirmée, sans toucher aux étapes publicitaires.
create table ht_private.referral_codes (
  user_id uuid primary key references public.ht_members(user_id) on delete cascade,
  code uuid not null unique default gen_random_uuid()
);
create table ht_private.referral_attributions (
  invitee_id uuid primary key references auth.users(id) on delete cascade,
  referrer_id uuid not null references public.ht_members(user_id) on delete cascade,
  credited_at timestamptz,
  check (invitee_id <> referrer_id)
);
create index referral_attributions_referrer on ht_private.referral_attributions(referrer_id);
alter table ht_private.referral_codes enable row level security;
alter table ht_private.referral_attributions enable row level security;
revoke all on ht_private.referral_codes, ht_private.referral_attributions from public, anon, authenticated, service_role;
alter table ht_private.timecoin_ledger add column referral boolean not null default false;
alter table ht_private.timecoin_ledger add constraint timecoin_referral_event check (
  (not referral and (verified_event_id is null or verified_event_id not like 'referral:%'))
  or (referral and delta=5 and verified_event_id is not null and verified_event_id like 'referral:%')
);

-- L'attribution est figée à la création du compte, jamais à partir de métadonnées modifiées après inscription.
create function ht_private.capture_referral()
returns trigger language plpgsql security definer set search_path = '' as $$
declare inviter uuid;
begin
  if new.email is null or new.is_anonymous then return new; end if;
  if tg_op='INSERT' and coalesce(new.raw_user_meta_data->>'chronova_referral','') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    select c.user_id into inviter from ht_private.referral_codes c
      join public.ht_members m on m.user_id=c.user_id
      join auth.users u on u.id=m.user_id
      where c.code=(new.raw_user_meta_data->>'chronova_referral')::uuid
        and c.user_id<>new.id and not m.suspended and u.email_confirmed_at is not null
        and not exists(select 1 from public.ht_admin where user_id=c.user_id);
    if inviter is not null then
      insert into ht_private.referral_attributions(invitee_id,referrer_id)
        values (new.id,inviter) on conflict (invitee_id) do nothing;
    end if;
  end if;
  if new.email_confirmed_at is null then return new; end if;
  select referrer_id into inviter from ht_private.referral_attributions
    where invitee_id=new.id and credited_at is null for update;
  if inviter is null or not exists(select 1 from public.ht_members m join auth.users u on u.id=m.user_id
    where m.user_id=inviter and not m.suspended and u.email_confirmed_at is not null)
    or exists(select 1 from public.ht_admin where user_id=inviter or user_id=new.id)
    or not exists(select 1 from public.ht_members where user_id=new.id and not suspended) then
    return new;
  end if;
  insert into ht_private.timecoin_wallets(user_id) values(inviter) on conflict do nothing;
  perform 1 from ht_private.timecoin_wallets where user_id=inviter for update;
  insert into ht_private.timecoin_ledger(user_id,delta,reward_day,verified_event_id,referral)
    values(inviter,5,(now() at time zone 'Europe/Paris')::date,'referral:'||new.id::text,true)
    on conflict (verified_event_id) do nothing;
  if found then
    update ht_private.timecoin_wallets set balance=balance+5 where user_id=inviter;
  end if;
  update ht_private.referral_attributions set credited_at=now() where invitee_id=new.id;
  return new;
end;
$$;
revoke all on function ht_private.capture_referral() from public, anon, authenticated, service_role;
-- Le déclencheur ht_auth_member existant s'exécute avant celui-ci.
create trigger ht_zz_referral after insert or update of email_confirmed_at on auth.users
  for each row execute function ht_private.capture_referral();

create or replace function ht_private.timecoin_status()
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  member uuid := auth.uid();
  steps integer[];
  progress integer;
  coins bigint;
  expiry timestamptz;
  available boolean;
  history jsonb;
  invite_code uuid;
  referral_count bigint;
begin
  if member is null or not ht_private.is_active() or ht_private.is_admin() then
    raise exception 'Accès interdit' using errcode = '42501';
  end if;
  if not exists (select 1 from auth.users where id=member and email_confirmed_at is not null and not is_anonymous) then
    raise exception 'Accès interdit' using errcode = '42501';
  end if;
  insert into ht_private.referral_codes(user_id) values(member) on conflict (user_id) do nothing;
  select code into invite_code from ht_private.referral_codes where user_id=member;
  select count(*) into referral_count from ht_private.timecoin_ledger where user_id=member and referral;
  steps := array[10,15,20,25,30,40,50,60];
  select enabled into available from ht_private.timecoin_config where singleton;
  select balance into coins from ht_private.timecoin_wallets where user_id=member;
  select premium_until into expiry from public.ht_premium where user_id=member;
  select count(*)::integer into progress from ht_private.timecoin_ledger
    where user_id=member and reward_day=(now() at time zone 'Europe/Paris')::date and delta>0 and not referral;
  select coalesce(jsonb_agg(to_jsonb(h) order by h.created_at desc, h.id desc),'[]'::jsonb) into history
    from (select id, delta, created_at, referral from ht_private.timecoin_ledger where user_id=member order by id desc limit 20) h;
  return jsonb_build_object('balance', coalesce(coins,0), 'progress',progress,
    'steps',steps, 'enabled',available, 'premium', coalesce(expiry>now(),false),
    'history',history, 'referral_code',invite_code, 'referral_count',referral_count, 'referral_points',referral_count*5, 'offers',jsonb_build_array(
      jsonb_build_object('days',1,'cost',250),
      jsonb_build_object('days',7,'cost',1250),
      jsonb_build_object('days',15,'cost',2600),
      jsonb_build_object('days',30,'cost',5000)));
end;
$$;
create or replace function ht_private.credit_timecoin(member_id uuid, verified_id text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  reward_date date := (now() at time zone 'Europe/Paris')::date;
  progress integer;
  reward integer;
  steps integer[] := array[10,15,20,25,30,40,50,60];
  expiry timestamptz;
begin
  if member_id is null or verified_id is null or char_length(verified_id) not between 1 and 255 or verified_id like 'referral:%'
      or not exists(select 1 from ht_private.timecoin_config where singleton and enabled)
      or not exists(select 1 from public.ht_members m join auth.users u on u.id=m.user_id
        where m.user_id=member_id and not m.suspended and u.email_confirmed_at is not null)
      or exists(select 1 from public.ht_admin where user_id=member_id) then return false; end if;
  insert into ht_private.timecoin_wallets(user_id) values(member_id) on conflict do nothing;
  perform 1 from ht_private.timecoin_wallets where user_id=member_id for update;
  insert into public.ht_premium(user_id) values(member_id) on conflict do nothing;
  select premium_until into expiry from public.ht_premium where user_id=member_id for update;
  if expiry>now() then return false; end if;
  select count(*)::integer into progress from ht_private.timecoin_ledger
    where user_id=member_id and reward_day=reward_date and delta>0 and not referral;
  if progress>=cardinality(steps) then return false; end if;
  reward := steps[progress+1];
  insert into ht_private.timecoin_ledger(user_id, delta, reward_day, verified_event_id)
    values(member_id,reward,reward_date,verified_id) on conflict (verified_event_id) do nothing;
  if not found then return false; end if;
  update ht_private.timecoin_wallets set balance=balance+reward where user_id=member_id;
  return true;
end;
$$;
create or replace function public.ht_timecoin_status()
returns jsonb language sql volatile security invoker set search_path = '' as $$
  select ht_private.timecoin_status();
$$;
