-- AI Customer Support Agent — full schema
-- Run in the Supabase SQL editor (or `psql $DATABASE_URL -f supabase/migrations/001_init.sql`).

create extension if not exists vector;
create extension if not exists pgcrypto;

-- ───────────────────────── Tenants ─────────────────────────
create table if not exists clients (
  id                  uuid primary key default gen_random_uuid(),
  name                text not null,
  -- Public key used by the widget (data-client-id). Separate from id so it can be rotated.
  public_key          text not null unique default ('pk_' || encode(gen_random_bytes(12), 'hex')),
  plan                text not null default 'starter',
  monthly_message_limit integer not null default 2000,
  -- Widget / branding
  bot_name            text not null default 'Support Assistant',
  brand_color         text not null default '#4f46e5',
  logo_url            text,
  welcome_message     text not null default 'Hi! 👋 How can I help you today?',
  suggested_questions jsonb not null default '[]'::jsonb,
  widget_position     text not null default 'right' check (widget_position in ('left','right')),
  show_branding       boolean not null default true,
  -- Behaviour
  tone                text not null default 'friendly and concise',
  default_language    text not null default 'auto',
  confidence_threshold real not null default 0.30,
  custom_instructions text not null default '',
  -- Lead capture: off | before_chat | on_handoff
  lead_capture_mode   text not null default 'on_handoff' check (lead_capture_mode in ('off','before_chat','on_handoff')),
  -- Handoff channels
  slack_webhook_url   text,
  handoff_emails      text[] not null default '{}',
  generic_webhook_url text,
  -- Business hours: {"tz":"Europe/London","days":{"mon":["09:00","17:00"],...}} ; null = always online
  business_hours      jsonb,
  -- Security
  allowed_domains     text[] not null default '{}',
  -- Integrations
  shopify_domain      text,
  shopify_access_token text,
  -- Privacy
  redact_pii          boolean not null default true,
  retention_days      integer not null default 365,
  created_at          timestamptz not null default now()
);

create table if not exists client_members (
  id         uuid primary key default gen_random_uuid(),
  client_id  uuid not null references clients(id) on delete cascade,
  user_id    uuid,                -- auth.users.id once the user has logged in
  email      text not null,
  role       text not null default 'admin' check (role in ('owner','admin','agent')),
  created_at timestamptz not null default now(),
  unique (client_id, email)
);
create index if not exists client_members_user_idx on client_members(user_id);
create index if not exists client_members_email_idx on client_members(lower(email));

-- ───────────────────────── Knowledge base ─────────────────────────
create table if not exists documents (
  id           uuid primary key default gen_random_uuid(),
  client_id    uuid not null references clients(id) on delete cascade,
  title        text not null,
  source_type  text not null check (source_type in ('pdf','docx','txt','md','html','url','qa')),
  source_url   text,              -- public link shown as a citation
  file_path    text,              -- local storage path for uploaded files
  content_hash text,
  status       text not null default 'pending' check (status in ('pending','processing','ready','failed')),
  error        text,
  chunk_count  integer not null default 0,
  token_count  integer not null default 0,
  crawl_depth  integer not null default 0,
  is_public    boolean not null default true,
  last_synced_at timestamptz,
  created_at   timestamptz not null default now()
);
create index if not exists documents_client_idx on documents(client_id);

create table if not exists chunks (
  id          uuid primary key default gen_random_uuid(),
  client_id   uuid not null references clients(id) on delete cascade,
  document_id uuid not null references documents(id) on delete cascade,
  chunk_index integer not null,
  content     text not null,
  source_url  text,
  page        integer,
  token_count integer not null default 0,
  embedding   vector(1536) not null,
  fts         tsvector generated always as (to_tsvector('simple', content)) stored,
  created_at  timestamptz not null default now()
);
create index if not exists chunks_client_idx on chunks(client_id);
create index if not exists chunks_doc_idx on chunks(document_id);
create index if not exists chunks_embedding_idx on chunks using hnsw (embedding vector_cosine_ops);
create index if not exists chunks_fts_idx on chunks using gin (fts);

-- ───────────────────────── Conversations ─────────────────────────
create table if not exists conversations (
  id            uuid primary key default gen_random_uuid(),
  client_id     uuid not null references clients(id) on delete cascade,
  session_id    text not null,
  -- bot: AI answering | handoff: waiting for a human | human: agent is replying | resolved
  status        text not null default 'bot' check (status in ('bot','handoff','human','resolved')),
  handoff_reason text,
  customer_name  text,
  customer_email text,
  language       text,
  page_url       text,
  user_agent     text,
  rating         smallint,        -- 1 = thumbs up, -1 = thumbs down (whole chat CSAT)
  message_count  integer not null default 0,
  has_unanswered boolean not null default false,
  assigned_to    text,
  created_at     timestamptz not null default now(),
  last_message_at timestamptz not null default now(),
  unique (client_id, session_id)
);
create index if not exists conversations_client_idx on conversations(client_id, last_message_at desc);
create index if not exists conversations_status_idx on conversations(client_id, status);

create table if not exists messages (
  id              uuid primary key default gen_random_uuid(),
  client_id       uuid not null references clients(id) on delete cascade,
  conversation_id uuid not null references conversations(id) on delete cascade,
  role            text not null check (role in ('user','assistant','agent','system')),
  content         text not null,
  sources         jsonb not null default '[]'::jsonb,
  confidence      real,
  answered        boolean,        -- false = bot could not answer ("unanswered question")
  feedback        smallint,       -- customer thumbs: 1 / -1
  admin_rating    smallint,       -- admin review: 1 good / -1 bad
  admin_note      text,
  tokens_in       integer not null default 0,
  tokens_out      integer not null default 0,
  model           text,
  latency_ms      integer,
  agent_email     text,
  kb_fixed        boolean not null default false, -- admin added the answer to the knowledge base
  created_at      timestamptz not null default now()
);
create index if not exists messages_conv_idx on messages(conversation_id, created_at);
create index if not exists messages_client_idx on messages(client_id, created_at desc);
create index if not exists messages_unanswered_idx on messages(client_id) where answered = false;

-- ───────────────────────── Leads ─────────────────────────
create table if not exists leads (
  id              uuid primary key default gen_random_uuid(),
  client_id       uuid not null references clients(id) on delete cascade,
  conversation_id uuid references conversations(id) on delete set null,
  name            text,
  email           text not null,
  phone           text,
  source          text not null default 'widget',
  created_at      timestamptz not null default now(),
  unique (client_id, email)
);

-- ───────────────────────── Usage (billing) ─────────────────────────
create table if not exists usage_monthly (
  client_id   uuid not null references clients(id) on delete cascade,
  month       date not null,
  messages    integer not null default 0,
  tokens_in   bigint not null default 0,
  tokens_out  bigint not null default 0,
  embed_tokens bigint not null default 0,
  primary key (client_id, month)
);

-- ───────────────────────── Audit log ─────────────────────────
create table if not exists audit_log (
  id         bigserial primary key,
  client_id  uuid references clients(id) on delete cascade,
  actor      text,
  action     text not null,
  detail     jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- ───────────────────────── Row Level Security ─────────────────────────
-- The FastAPI backend connects with the service role and enforces tenant
-- isolation in every query. RLS is defense-in-depth: if anyone ever queries
-- Supabase directly with a user's JWT, they only see their own tenant.
create or replace function public.my_client_ids() returns setof uuid
language sql stable security definer set search_path = public as $$
  select client_id from client_members
  where user_id = auth.uid() or lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
$$;

do $$
declare t text;
begin
  foreach t in array array['documents','chunks','conversations','messages','leads','usage_monthly','audit_log','client_members']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists tenant_isolation on %I', t);
    execute format('create policy tenant_isolation on %I for all using (client_id in (select public.my_client_ids()))', t);
  end loop;
end $$;

alter table clients enable row level security;
drop policy if exists tenant_isolation on clients;
create policy tenant_isolation on clients for all using (id in (select public.my_client_ids()));
