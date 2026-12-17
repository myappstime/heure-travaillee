-- TimeCoins: optional rewarded advertising. Disabled until a trusted web provider is integrated.
-- Existing Premium entitlements and the retired video counter are not changed.
create table ht_private.timecoin_config (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default false
);
insert into ht_private.timecoin_config(singleton) values (true);

create table ht_private.timecoin_wallets (
  user_id uuid primary key references public.ht_members(user_id) on delete cascade,
  balance bigint not null default 0 check (balance >= 0)
);

create table ht_private.timecoin_ledger (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.ht_members(user_id) on delete cascade,
  delta integer not null check (delta <> 0),
  reward_day date not null,
  created_at timestamptz not null default now(),
  verified_event_id text unique check (char_length(verified_event_id) between 1 and 255),
  redemption_id uuid,
  premium_until timestamptz,
  unique (user_id, redemption_id),
  check ((delta > 0 and verified_event_id is not null and redemption_id is null and premium_until is null)
      or (delta < 0 and verified_event_id is null and redemption_id is not null and premium_until is not null))
);
create index timecoin_ledger_history on ht_private.timecoin_ledger(user_id, id desc);
create index timecoin_ledger_day on ht_private.timecoin_ledger(user_id, reward_day) where delta > 0;
alter table ht_private.timecoin_config enable row level security;
alter table ht_private.timecoin_wallets enable row level security;
alter table ht_private.timecoin_ledger enable row level security;
revoke all on ht_private.timecoin_config, ht_private.timecoin_wallets, ht_private.timecoin_ledger
  from public, anon, authenticated, service_role;

create function ht_private.timecoin_status()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  member uuid := auth.uid();
  steps integer[];
  progress integer;
  coins bigint;
  expiry timestamptz;
  available boolean;
  history jsonb;
begin
  if member is null or not ht_private.is_active() or ht_private.is_admin() then
    raise exception 'Accès interdit' using errcode = '42501';
  end if;
  steps := array[10,15,20,25,30,40,50,60];
  select enabled into available from ht_private.timecoin_config where singleton;
  select balance into coins from ht_private.timecoin_wallets where user_id=member;
  select premium_until into expiry from public.ht_premium where user_id=member;
  select count(*)::integer into progress from ht_private.timecoin_ledger
    where user_id=member and reward_day=(now() at time zone 'Europe/Paris')::date and delta>0;
  select coalesce(jsonb_agg(to_jsonb(h) order by h.created_at desc, h.id desc),'[]'::jsonb) into history
    from (select id, delta, created_at from ht_private.timecoin_ledger where user_id=member order by id desc limit 20) h;
  return jsonb_build_object('balance', coalesce(coins,0), 'progress',progress,
    'steps',steps, 'enabled',available, 'premium', coalesce(expiry>now(),false),
    'history',history, 'offers',jsonb_build_array(
      jsonb_build_object('days',1,'cost',250),
      jsonb_build_object('days',7,'cost',1250),
      jsonb_build_object('days',15,'cost',2600),
      jsonb_build_object('days',30,'cost',5000)));
end;
$$;

-- Only the service role may call this, after verifying the provider's signed completion
-- and account binding. Never expose a service key or accept browser events as proof.
create function ht_private.credit_timecoin(member_id uuid, verified_id text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  reward_date date := (now() at time zone 'Europe/Paris')::date;
  progress integer;
  reward integer;
  steps integer[] := array[10,15,20,25,30,40,50,60];
  expiry timestamptz;
begin
  if member_id is null or verified_id is null or char_length(verified_id) not between 1 and 255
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
    where user_id=member_id and reward_day=reward_date and delta>0;
  if progress>=cardinality(steps) then return false; end if;
  reward := steps[progress+1];
  insert into ht_private.timecoin_ledger(user_id, delta, reward_day, verified_event_id)
    values(member_id,reward,reward_date,verified_id) on conflict (verified_event_id) do nothing;
  if not found then return false; end if;
  update ht_private.timecoin_wallets set balance=balance+reward where user_id=member_id;
  return true;
end;
$$;

-- Atomic and idempotent redemption; the user's identity and prices are determined by the server.
create function ht_private.redeem_timecoin(duration_days integer, exchange_id uuid)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare
  member uuid := auth.uid();
  cost integer;
  coins bigint;
  expiry timestamptz;
begin
  if member is null or not ht_private.is_active() or ht_private.is_admin() then
    raise exception 'Accès interdit' using errcode = '42501';
  end if;
  cost := case duration_days when 1 then 250 when 7 then 1250 when 15 then 2600 when 30 then 5000 else null end;
  if cost is null or exchange_id is null then raise exception 'Offre invalide' using errcode = '22023'; end if;
  insert into ht_private.timecoin_wallets(user_id) values(member) on conflict do nothing;
  select balance into coins from ht_private.timecoin_wallets where user_id=member for update;
  select premium_until into expiry from ht_private.timecoin_ledger where user_id=member and redemption_id=exchange_id;
  if found then return expiry; end if;
  if coins<cost then raise exception 'Solde insuffisant' using errcode = '22023'; end if;
  insert into public.ht_premium as access(user_id,premium_until) values(member,now()+make_interval(days=>duration_days))
    on conflict (user_id) do update set premium_until=greatest(now(),access.premium_until)+make_interval(days=>duration_days)
    returning premium_until into expiry;
  update ht_private.timecoin_wallets set balance=balance-cost where user_id=member;
  insert into ht_private.timecoin_ledger(user_id,delta,reward_day,redemption_id,premium_until)
    values(member,-cost,(now() at time zone 'Europe/Paris')::date,exchange_id,expiry);
  return expiry;
end;
$$;

create function public.ht_timecoin_status()
returns jsonb language sql stable security invoker set search_path = '' as $$
  select ht_private.timecoin_status();
$$;
create function public.ht_credit_timecoin(member_id uuid, verified_id text)
returns boolean language sql security invoker set search_path = '' as $$
  select ht_private.credit_timecoin(member_id, verified_id);
$$;
create function public.ht_redeem_timecoin(duration_days integer, exchange_id uuid)
returns timestamptz language sql security invoker set search_path = '' as $$
  select ht_private.redeem_timecoin(duration_days, exchange_id);
$$;
revoke all on function ht_private.timecoin_status(), ht_private.credit_timecoin(uuid,text),
  ht_private.redeem_timecoin(integer,uuid), public.ht_timecoin_status(), public.ht_credit_timecoin(uuid,text),
  public.ht_redeem_timecoin(integer,uuid) from public, anon, authenticated, service_role;
grant usage on schema ht_private to service_role;
grant execute on function ht_private.timecoin_status(), ht_private.redeem_timecoin(integer,uuid),
  public.ht_timecoin_status(), public.ht_redeem_timecoin(integer,uuid) to authenticated;
grant execute on function ht_private.credit_timecoin(uuid,text), public.ht_credit_timecoin(uuid,text) to service_role;
