#!/bin/sh
# Disposable native PostgreSQL proof, never use a configured or shared database.
set -eu
repo=$(cd "$(dirname "$0")/../.." && pwd)
umask 077
tmp=$(mktemp -d)
trap 'pg_ctl -D "$tmp/pg" -m fast stop >/dev/null 2>&1 || true' EXIT
unset PGSERVICE PGSERVICEFILE PGOPTIONS PGPASSFILE PGHOST PGHOSTADDR PGPORT PGDATABASE PGUSER PGPASSWORD DATABASE_URL
export PGHOST="$tmp" PGUSER=postgres PGDATABASE=farm_core_session_proof
initdb -D "$tmp/pg" -U postgres -A trust >/dev/null
pg_ctl -D "$tmp/pg" -o "-k $tmp -c listen_addresses=''" -w start >/dev/null
createdb --maintenance-db=postgres "$PGDATABASE"
psql -X -q -v ON_ERROR_STOP=1 <<'SQL'
DO $$ BEGIN
  IF current_database() <> 'farm_core_session_proof' OR inet_server_addr() IS NOT NULL
  THEN RAISE EXCEPTION 'disposable socket database required'; END IF;
END $$;
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE farm_v2_runtime;
CREATE ROLE service_role;
CREATE SCHEMA auth;
CREATE SCHEMA core;
CREATE TABLE auth.users (id uuid PRIMARY KEY, deleted_at timestamptz, banned_until timestamptz);
CREATE TABLE core.users (auth_user_id uuid PRIMARY KEY, status text NOT NULL DEFAULT 'active', deleted_at timestamptz);
CREATE TABLE public.launch_tokens (
  token_hash text PRIMARY KEY, user_id uuid NOT NULL REFERENCES auth.users(id),
  app_id text NOT NULL, expires_at timestamptz NOT NULL, used_at timestamptz, revoked_at timestamptz
);
SQL
fixtures="$repo/artifacts/api-server/scripts/dev/platform-fixtures/supabase/migrations"
for file in 0124_farm_v2_sessions.sql 0126_farm_v2_account_revocation.sql; do
  psql -X -q -v ON_ERROR_STOP=1 -f "$fixtures/$file"
done
psql -X -q -v ON_ERROR_STOP=1 -f "$repo/qa/farm-core-session-proof/session-lifecycle.sql"
