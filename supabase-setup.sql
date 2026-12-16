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
