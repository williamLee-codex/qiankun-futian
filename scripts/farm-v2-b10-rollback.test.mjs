import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
const run = (...args) => spawnSync(process.execPath,
  ["scripts/farm-v2-batch-dryrun.mjs", ...args], { encoding: "utf8", env: {} });

test("B10 never opens a connection or emits persistent apply SQL", () => {
  const result = run("--apply");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /B10_TEST_ROLLBACK_ONLY/);
  assert.equal(result.stdout, "");
});

test("B10 renders the task event migration in one isolated Neon rollback transaction", () => {
  const result = run("--dry-run", "--migration", "0020", "--prove-task-events");
  assert.equal(result.status, 0, result.stderr);
  const sql = result.stdout.trim();
  assert.match(sql, /^BEGIN;/);
  assert.match(sql, /ROLLBACK;$/);
  assert.equal([...sql.matchAll(/^(?:BEGIN|COMMIT|ROLLBACK);/gm)].length, 2);
  assert.ok(sql.indexOf("neon.project_id") < sql.indexOf("CREATE TABLE"));
  assert.match(sql, /cool-heart-51218275/);
  assert.match(sql, /br-billowing-star-bi0jjh9p/);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.farm_v2_task_events/);
  assert.match(sql, /SET LOCAL ROLE farm_v2_runtime/);
  assert.doesNotMatch(sql, /farm_v2_mail_letters|farm_v2_warehouse\.grant_item|INSERT INTO supabase_migrations/);
});

test("B10 excludes the archived non-canonical mailbox", () => {
  const result = run("--dry-run", "--migration", "0021");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /B10_MIGRATION_NOT_IN_SCOPE/);
});
