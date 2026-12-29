-- CricketIQ / Cricverse365 Supabase Schema
-- Paste this entire file into Supabase -> SQL Editor -> New Query -> Run.

-- 1. Global app settings (hidden leagues & hidden matches synced across all visitors)
create table if not exists public.app_settings (
  key text primary key,
  value jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.app_settings enable row level security;

insert into public.app_settings (key, value)
values ('visibility', '{"hiddenLeagues": [], "hiddenMatchIds": []}'::jsonb)
on conflict (key) do nothing;

-- 2. Custom uploaded PDF metadata (files stored privately in Storage bucket 'match-reports')
create table if not exists public.match_pdfs (
  match_id text primary key,
  file_name text not null,
  file_size bigint not null,
  storage_path text not null,
  updated_at timestamptz not null default now()
);

alter table public.match_pdfs enable row level security;

-- 3. Cashfree payment orders (single source of truth for paid unlocks & revenue)
create table if not exists public.report_orders (
  order_id text primary key,
  match_id text not null,
  match_title text not null,
  league text not null default 'CRICKET',
  format text not null default 'T20',
  amount_inr numeric(10, 2) not null default 29,
  currency text not null default 'INR',
  status text not null default 'ACTIVE',
  customer_name text,
  customer_phone text,
  customer_email text,
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.report_orders enable row level security;

create index if not exists idx_report_orders_match_id on public.report_orders (match_id);
create index if not exists idx_report_orders_status on public.report_orders (status);
create index if not exists idx_report_orders_created_at on public.report_orders (created_at desc);

-- 4. PDF download events (real cross-device counters for admin analytics)
create table if not exists public.report_downloads (
  id uuid primary key default gen_random_uuid(),
  match_id text not null,
  match_title text not null,
  league text not null default 'CRICKET',
  format text not null default 'T20',
  order_id text,
  created_at timestamptz not null default now()
);

alter table public.report_downloads enable row level security;

create index if not exists idx_report_downloads_match_id on public.report_downloads (match_id);
create index if not exists idx_report_downloads_created_at on public.report_downloads (created_at desc);

-- 5. Private Storage bucket for uploaded match PDF reports (max 15 MB per file)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('match-reports', 'match-reports', false, 15728640, array['application/pdf'])
on conflict (id) do update
set public = false,
    file_size_limit = 15728640,
    allowed_mime_types = array['application/pdf'];

-- 6. Live SQL summary views (view revenue & PDF download counts directly in Supabase Table Editor)
create or replace view public.match_analytics_summary
with (security_invoker = true) as
with order_totals as (
  select
    match_id,
    max(match_title) as match_title,
    max(league) as league,
    max(format) as format,
    count(*)::bigint as paid_orders,
    coalesce(sum(amount_inr), 0)::numeric(12, 2) as revenue_inr,
    max(coalesce(paid_at, created_at)) as last_order_at
  from public.report_orders
  where status = 'PAID'
  group by match_id
),
download_totals as (
  select
    match_id,
    max(match_title) as match_title,
    max(league) as league,
    max(format) as format,
    count(*)::bigint as downloads,
    max(created_at) as last_download_at
  from public.report_downloads
  group by match_id
)
select
  coalesce(o.match_id, d.match_id) as match_id,
  coalesce(o.match_title, d.match_title) as match_title,
  coalesce(o.league, d.league) as league,
  coalesce(o.format, d.format) as format,
  coalesce(d.downloads, 0)::bigint as downloads,
  coalesce(o.paid_orders, 0)::bigint as paid_orders,
  coalesce(o.revenue_inr, 0)::numeric(12, 2) as revenue_inr,
  greatest(o.last_order_at, d.last_download_at) as last_activity_at
from order_totals o
full outer join download_totals d on d.match_id = o.match_id
order by downloads desc, revenue_inr desc;

create or replace view public.overall_revenue_summary
with (security_invoker = true) as
select
  (select count(*)::bigint from public.report_downloads) as total_downloads,
  (select count(*)::bigint from public.report_orders where status = 'PAID') as total_paid_orders,
  (select coalesce(sum(amount_inr), 0)::numeric(12, 2) from public.report_orders where status = 'PAID') as total_revenue_inr,
  (select coalesce(sum(amount_inr), 0)::numeric(12, 2) from public.report_orders where status = 'PAID' and coalesce(paid_at, created_at) >= date_trunc('day', now())) as today_revenue_inr;

-- 7. Explicit server-only table & view grants (keeps anon/public browsers locked out)
grant usage on schema public to service_role;
grant all on table public.app_settings to service_role;
grant all on table public.match_pdfs to service_role;
grant all on table public.report_orders to service_role;
grant all on table public.report_downloads to service_role;
grant select on public.match_analytics_summary to service_role;
grant select on public.overall_revenue_summary to service_role;
