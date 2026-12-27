-- 002: agency features — client suspension, billing notes, quota alerts, weekly reports,
-- saved replies, widget privacy link. Safe to run more than once.
-- Applied automatically by the API on startup (see backend/app/migrate.py), or paste
-- into the Supabase SQL editor after 001_init.sql.

-- ───────────────────────── Clients ─────────────────────────
alter table clients add column if not exists status text not null default 'active';
do $$ begin
  alter table clients add constraint clients_status_check check (status in ('active','suspended'));
exception when duplicate_object then null; end $$;

alter table clients add column if not exists billing_email   text;          -- who gets quota/billing notices
alter table clients add column if not exists internal_notes  text not null default '';  -- platform admin only
alter table clients add column if not exists privacy_policy_url text;       -- linked from the widget
alter table clients add column if not exists weekly_report   boolean not null default true;
alter table clients add column if not exists last_report_at  timestamptz default now();  -- first report one week after signup

-- ───────────────────────── Quota alerts ─────────────────────────
-- Highest alert already sent this month (0, 80, 100) so each fires once.
alter table usage_monthly add column if not exists alerted_pct smallint not null default 0;

-- ───────────────────────── Saved replies ─────────────────────────
create table if not exists saved_replies (
  id         uuid primary key default gen_random_uuid(),
  client_id  uuid not null references clients(id) on delete cascade,
  title      text not null,
  content    text not null,
  created_by text,
  created_at timestamptz not null default now()
);
create index if not exists saved_replies_client_idx on saved_replies(client_id);

alter table saved_replies enable row level security;
drop policy if exists tenant_isolation on saved_replies;
create policy tenant_isolation on saved_replies for all using (client_id in (select public.my_client_ids()));
