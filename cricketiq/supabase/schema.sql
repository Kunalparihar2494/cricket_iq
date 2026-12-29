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
