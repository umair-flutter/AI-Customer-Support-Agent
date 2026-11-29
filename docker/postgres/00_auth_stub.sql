-- Local-only: plain Postgres has no Supabase `auth` schema. This stub lets the
-- RLS policies in 001_init.sql be created when running with docker-compose.
-- Do NOT run this on Supabase.
create schema if not exists auth;
create or replace function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
create or replace function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
