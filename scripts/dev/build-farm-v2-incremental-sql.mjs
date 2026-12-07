#!/usr/bin/env node
// Compose lib/db/migrations/0014_farm_v2_production_incremental.sql and its
// rollback from the sources of record. The install is idempotent: it converges
// an environment that already carries the coin compensation, recovery and
// four sign-in tables to the 9f42c2c contract without changing any existing row.
//
//   node scripts/dev/build-farm-v2-incremental-sql.mjs            # install SQL
//   node scripts/dev/build-farm-v2-incremental-sql.mjs --rollback # rollback SQL
//
// The install goes to lib/db/migrations (picked up by the migration chain); the
// rollback lives in docs/sql so the *.sql glob never replays it.
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

const root = new URL("../../", import.meta.url);
const read = (relative) => readFileSync(new URL(relative, root), "utf8").replace(/\r\n/g, "\n");
const sqlFile = (name) => read(`artifacts/api-server/docs/sql/${name}`);
const migration = (name) => read(`lib/db/migrations/${name}`);

const stripTransaction = (text) =>
  text.replace(/^\s*begin;\s*$/gim, "").replace(/^\s*commit;\s*$/gim, "").trim();

const dropTriggers = (sql) =>
  sql.replace(
    /^create trigger (\w+)([\s\S]*?)\bon ([\w."]+)/gim,
    (_m, name, rest, table) => `drop trigger if exists ${name} on ${table};\ncreate trigger ${name}${rest}\non ${table}`,
  );

const dropPolicies = (sql) =>
  sql.replace(
    /^create policy (\w+) on ([\w."]+)/gim,
    (_m, name, table) => `drop policy if exists ${name} on ${table};\ncreate policy ${name} on ${table}`,
  );

const idempotent = (sql) =>
  dropPolicies(
    dropTriggers(
      sql
        .replace(/^create table (?!if not exists)/gim, "create table if not exists ")
        .replace(/^create index (?!if not exists)/gim, "create index if not exists ")
        .replace(/^create unique index (?!if not exists)/gim, "create unique index if not exists ")
        .replace(/^create function /gim, "create or replace function ")
        .replace(/^alter table ([\w."]+)\s+add column (?!if not exists)/gim, "alter table $1\n  add column if not exists ")
        .replace(/\n\s+add column (?!if not exists)/g, "\n  add column if not exists "),
    ),
  );

// The sign-in subsystem: one canonical install, then the V2.1 snapshot and grant
// layer on top. The V2.1 renderer injects the reward catalog JSON.
const foundation = idempotent(
  stripTransaction(sqlFile("farm-v2-signin-production-install.sql")),
);

const v21 = idempotent(
  stripTransaction(
    execFileSync(
      process.execPath,
      [new URL("artifacts/api-server/src/rewards/render-sign-in-v21-sql.mjs", root).pathname],
      { encoding: "utf8" },
    ),
  ),
).replace(
  // Only a cycle that has never been stamped may receive a completion time.
  "where cycle.user_id = history.user_id and cycle.cycle_number = history.cycle_number;",
  "where cycle.user_id = history.user_id and cycle.cycle_number = history.cycle_number\n  and cycle.completed_at is null;",
);

const tsc = idempotent(
  [
    "0010_farm_v2_compensation_takeover.sql",
    "0011_farm_v2_lease_and_health_fix.sql",
    "0012_farm_v2_tsc_runtime_permissions.sql",
    "0013_farm_v2_crop_reward_label_only.sql",
  ]
    .map((name) => stripTransaction(migration(name)))
    .join("\n\n"),
);

const FINGERPRINT_TABLES = [
  "public.farm_v2_signin_cycles",
  "public.farm_v2_signin_days",
  "public.farm_v2_signin_makeup_grants",
  "public.farm_v2_signin_perfect_badges",
  "public.farm_v2_coin_compensation",
  "public.farm_v2_recovery_task",
  "public.farm_v2_player_state",
  "public.core_wallets",
  "public.core_wallet_ledger",
];

// farm_v2_signin_cycles is compared on its pre-existing columns only: the one
// documented write of this migration is the completed_at backfill, and folding
// the new columns into the digest would abort a correct production run.
const CYCLE_COLUMNS =
  "(user_id, cycle_number, cycle_start_day, last_cycle_day, perfect_reward_claimed_at, created_at)::text";

const fingerprintRow = (table) =>
  table === "public.farm_v2_signin_cycles"
    ? `  select '${table}' as object, count(*)::bigint as rows,
         coalesce(md5(string_agg(${CYCLE_COLUMNS}, '' order by user_id, cycle_number)), '-') as digest
    from ${table} t`
    : `  select '${table}' as object, count(*)::bigint as rows,
         coalesce(md5(string_agg(t::text, '' order by t::text)), '-') as digest
    from ${table} t`;

const fingerprint = (name) =>
  `create temp table ${name} on commit drop as\n` +
  FINGERPRINT_TABLES.map(fingerprintRow).join("\n  union all\n") +
  ";";

const guard = `do $guard$
declare missing text;
begin
  select string_agg(name, ', ') into missing from (values
    ('public.farm_v2_player_state'),
    ('public.core_wallets'),
    ('public.farm_v2_coin_compensation'),
    ('public.farm_v2_recovery_task'),
    ('farm_v2_bank.ledger')
  ) as required(name)
  where to_regclass(name) is null;
  if missing is not null then
    raise exception 'FARM_V2_INCREMENTAL_BASE_MISSING: %', missing
      using hint = 'Apply the farm base schema and migrations 0006-0009 first.';
  end if;
end;
$guard$;`;

const verify = `do $verify$
declare missing text;
declare changed text;
begin
  select string_agg(name, ', ') into missing from (values
    ('public.farm_v2_signin_cycles'),
    ('public.farm_v2_signin_days'),
    ('public.farm_v2_signin_makeup_grants'),
    ('public.farm_v2_signin_perfect_badges')
  ) as required(name)
  where to_regclass(name) is null;
  if missing is not null then
    raise exception 'FARM_V2_INCREMENTAL_INCOMPLETE: relations %', missing;
  end if;

  select string_agg(name, ', ') into missing from (values
    ('farm_v2_rewards.signin_v21_catalog()'),
    ('farm_v2_rewards.signin_v21_progress(text,integer)'),
    ('public.farm_v2_signin_status(text)'),
    ('public.farm_v2_signin_makeup_day(text,integer,integer)'),
    ('public.farm_v2_signin_pending_perfect_cycle(text)'),
    ('public.farm_v2_signin_claim_perfect(text,integer)'),
    ('public.farm_v2_signin_claim_coin_day(text,integer,integer)'),
    ('public.farm_v2_signin_makeup_coin_day(text,integer,integer)'),
    ('public.farm_v2_finish_recovery_task(uuid,text,text,text,text,timestamptz)'),
    ('public.farm_v2_transaction_health(timestamptz,integer)')
  ) as required(name)
  where to_regprocedure(name) is null;
  if missing is not null then
    raise exception 'FARM_V2_INCREMENTAL_INCOMPLETE: functions %', missing;
  end if;

  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'farm_v2_signin_cycles'
      and column_name in ('completed_at', 'reward_snapshot')
    group by table_name having count(*) = 2
  ) then
    raise exception 'FARM_V2_INCREMENTAL_INCOMPLETE: signin cycle snapshot columns';
  end if;

  if (select count(*) from pg_trigger where tgname like 'farm_v2_signin_v21_%' and not tgisinternal) <> 2 then
    raise exception 'FARM_V2_INCREMENTAL_INCOMPLETE: signin v21 triggers';
  end if;

  if farm_v2_rewards.signin_v21_catalog() is null then
    raise exception 'FARM_V2_INCREMENTAL_INCOMPLETE: signin v21 catalog';
  end if;

  select string_agg(before.object || ' rows ' || before.rows || '->' || after.rows
                    || ' digest ' || before.digest || '->' || after.digest, ', ')
    into changed
    from _tsc_before before join _tsc_after after using (object)
   where before.rows <> after.rows or before.digest <> after.digest;
  if changed is not null then
    raise exception 'FARM_V2_INCREMENTAL_MUTATED_EXISTING_DATA: %', changed;
  end if;
end;
$verify$;`;

const install = `-- Farm V2 production incremental migration (generated).
-- Source: scripts/dev/build-farm-v2-incremental-sql.mjs
--
-- Applies only what a production database that already has the coin
-- compensation, transaction recovery and four sign-in tables is missing:
--   1. sign-in ledger, consumable and perfect-badge tables (created only when absent)
--   2. V2.1 cycle snapshots: completed_at/reward_snapshot plus the freeze and
--      record-completion triggers
--   3. V2.1 daily, makeup and perfect-attendance grants, status and dispatch
--   4. transaction safety fixes 0010-0013 (function/index/policy convergence)
-- Every statement is idempotent, so a second run is a no-op. The only write to
-- existing rows is the one-time completed_at backfill for cycles that already
-- have 30 signed days and no completion stamp. Before and after the run the
-- script fingerprints the sign-in, compensation, recovery and wallet tables and
-- aborts if a single row changed.
begin;

${guard}

-- ===== 1. sign-in subsystem (no-op where the four tables already exist) =====
create schema if not exists farm_v2_rewards;
revoke all on schema farm_v2_rewards from public, anon, authenticated;

${foundation}

-- ===== 1b. fingerprint existing rows before any snapshot work =====
${fingerprint("_tsc_before")}

-- ===== 2-3. V2.1 snapshots, daily/makeup/perfect grants, status, dispatch =====
${v21}

-- ===== 4. transaction safety convergence (0010-0013) =====
${tsc}

-- ===== 5. verification =====
${fingerprint("_tsc_after")}

${verify}

commit;
`;

const extractFunction = (file, name) => {
  const text = read(file);
  const start = text.search(new RegExp(`create or replace function public\\.${name}\\(`, "i"));
  if (start < 0) throw new Error(`function ${name} not found in ${file}`);
  const rest = text.slice(start);
  const tag = rest.match(/\bas\s+(\$[a-z_]*\$)/i)?.[1];
  if (!tag) throw new Error(`body tag for ${name} not found`);
  const end = rest.indexOf(`${tag};`);
  if (end < 0) throw new Error(`unterminated body for ${name}`);
  return rest.slice(0, end + tag.length + 1);
};

// Tier 1 restores the two bodies that 0011 replaces, so runtime behaviour goes
// back to the pre-fix contract while every V2.1 object and every row stays put.
const rollback = `-- Farm V2 production incremental migration ROLLBACK (generated).
-- Source: scripts/dev/build-farm-v2-incremental-sql.mjs --rollback
-- Kept out of lib/db/migrations so the migration chain never replays it.
--
-- Tier 1: runtime behaviour returns to the pre-fix contract.
--   * farm_v2_finish_recovery_task and farm_v2_transaction_health go back to the
--     0007 and 0008 bodies
--   * the V2.1 triggers stop stamping new cycles
-- Nothing is deleted: the four sign-in tables, the snapshot columns, the
-- claim/makeup functions and every existing row stay exactly as they are, so the
-- rollback can be followed by a re-run of the install at any time.
begin;

${extractFunction("lib/db/migrations/0007_farm_v2_recovery_task.sql", "farm_v2_finish_recovery_task")}

${extractFunction("lib/db/migrations/0008_farm_v2_transaction_health.sql", "farm_v2_transaction_health")}

drop trigger if exists farm_v2_signin_v21_freeze_cycle on public.farm_v2_signin_cycles;
drop trigger if exists farm_v2_signin_v21_record_completion on public.farm_v2_signin_days;

do $rollback_check$
begin
  if to_regprocedure('public.farm_v2_finish_recovery_task(uuid,text,text,text,text,timestamptz)') is null
     or to_regprocedure('public.farm_v2_transaction_health(timestamptz,integer)') is null then
    raise exception 'FARM_V2_ROLLBACK_INCOMPLETE: recovery functions missing';
  end if;
  if exists (select 1 from pg_trigger where tgname like 'farm_v2_signin_v21_%' and not tgisinternal) then
    raise exception 'FARM_V2_ROLLBACK_INCOMPLETE: V2.1 triggers still installed';
  end if;
end;
$rollback_check$;

commit;

-- Tier 2 (manual, after the API server is back on the pre-V2.1 build). Only run
-- when no cycle carries a reward_snapshot that is still needed:
--   drop function if exists farm_v2_rewards.signin_v21_progress(text,integer);
--   drop function if exists farm_v2_rewards.signin_v21_record_completion();
--   drop function if exists farm_v2_rewards.signin_v21_freeze_cycle();
--   drop function if exists farm_v2_rewards.signin_v21_catalog();
--   alter table public.farm_v2_signin_cycles drop column if exists reward_snapshot;
--   alter table public.farm_v2_signin_cycles drop column if exists completed_at;
--   drop table if exists public.farm_v2_signin_perfect_badges;
--   drop table if exists public.farm_v2_signin_makeup_grants;
--   drop table if exists public.farm_v2_signin_days;
--   drop table if exists public.farm_v2_signin_cycles;
`;

process.stdout.write(process.argv.includes("--rollback") ? rollback : install);
