-- Create this table in Supabase → SQL Editor → New query → Run.
create table if not exists public.kgk_push_subscriptions (
  endpoint text primary key,
  group_name text not null,
  subscription jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Browser clients never access this table directly. Only the server uses the service-role key.
alter table public.kgk_push_subscriptions enable row level security;
revoke all on table public.kgk_push_subscriptions from anon, authenticated;
grant select, insert, update, delete on table public.kgk_push_subscriptions to service_role;

-- Shared security state for every serverless instance. No browser access.
create table if not exists public.kgk_rate_limits (
  rate_key text primary key,
  attempts integer not null check (attempts > 0),
  expires_at timestamptz not null
);
create index if not exists kgk_rate_limits_expiry on public.kgk_rate_limits(expires_at);

create table if not exists public.kgk_teacher_sessions (
  token_hash text primary key,
  teacher text not null,
  code_version text not null,
  expires_at timestamptz not null
);
create index if not exists kgk_teacher_sessions_expiry on public.kgk_teacher_sessions(expires_at);
create index if not exists kgk_push_subscriptions_group on public.kgk_push_subscriptions(group_name);

alter table public.kgk_rate_limits enable row level security;
alter table public.kgk_teacher_sessions enable row level security;
revoke all on public.kgk_rate_limits, public.kgk_teacher_sessions, public.kgk_push_subscriptions from public, anon, authenticated;
grant select, insert, update, delete on public.kgk_rate_limits, public.kgk_teacher_sessions, public.kgk_push_subscriptions to service_role;

create or replace function public.kgk_consume_limit(p_key text, p_limit integer, p_seconds integer)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare
  allowed integer;
  v_now timestamptz := clock_timestamp();
begin
  if p_key !~ '^[a-f0-9]{64}$' or p_limit < 1 or p_limit > 1000 or p_seconds < 1 or p_seconds > 86400 then
    return false;
  end if;
  -- Remove expired rows in small batches without waiting on active requests.
  delete from public.kgk_rate_limits where rate_key in (
    select rate_key from public.kgk_rate_limits where expires_at <= v_now
    order by expires_at limit 100 for update skip locked
  );
  delete from public.kgk_teacher_sessions where token_hash in (
    select token_hash from public.kgk_teacher_sessions where expires_at <= v_now
    order by expires_at limit 100 for update skip locked
  );
  insert into public.kgk_rate_limits as limits (rate_key, attempts, expires_at)
  values (p_key, 1, v_now + make_interval(secs => p_seconds))
  on conflict (rate_key) do update set
    attempts = case when limits.expires_at <= v_now then 1 else limits.attempts + 1 end,
    expires_at = case when limits.expires_at <= v_now then excluded.expires_at else limits.expires_at end
  where limits.expires_at <= v_now or limits.attempts < p_limit
  returning attempts into allowed;
  return allowed is not null;
end;
$$;
revoke execute on function public.kgk_consume_limit(text, integer, integer) from public, anon, authenticated;
grant execute on function public.kgk_consume_limit(text, integer, integer) to service_role;

-- An existing endpoint may be moved to another group only with its original keys.
-- Cap active subscriptions per group to bound storage and fan-out.
create or replace function public.kgk_save_subscription(p_endpoint text, p_group text, p_subscription jsonb)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare
  saved integer;
begin
  if p_endpoint is null or length(p_endpoint) > 2048 or p_group is null or length(p_group) > 60
     or p_subscription is null or p_subscription->>'endpoint' is distinct from p_endpoint then
    return false;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_group, 0));
  if (select count(*) from public.kgk_push_subscriptions where group_name = p_group and endpoint <> p_endpoint) >= 300 then
    return false;
  end if;
  insert into public.kgk_push_subscriptions as subs(endpoint, group_name, subscription)
  values (p_endpoint, p_group, p_subscription)
  on conflict (endpoint) do update set group_name = excluded.group_name,
    subscription = excluded.subscription, updated_at = clock_timestamp()
  where subs.subscription->'keys' = excluded.subscription->'keys'
  returning 1 into saved;
  return saved is not null;
end;
$$;
revoke execute on function public.kgk_save_subscription(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.kgk_save_subscription(text, text, jsonb) to service_role;
