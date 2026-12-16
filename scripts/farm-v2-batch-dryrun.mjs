#!/usr/bin/env node
// Offline SQL emitter. Run the output as one block in the designated Neon SQL editor.
import { readFileSync } from "node:fs";
import { hash } from "./farm-v2-production-authority.mjs";

const args = process.argv.slice(2);
const fail = (reason) => { throw Error(reason); };
const fromRepo = (file) => readFileSync(new URL("../" + file, import.meta.url), "utf8");
try {
  if (args.includes("--apply")) fail("B10_TEST_ROLLBACK_ONLY");
  if (args[0] !== "--dry-run" || args[1] !== "--migration" ||
      (args.length !== 3 && !(args.length === 4 &&
        ["--prove-task-events", "--prove-task-events-owner"].includes(args[3])))) {
    fail("B10_EXPLICIT_MIGRATION_REQUIRED");
  }
  const id = args[2];
  if (!/^00(?:15|16|17|18|19|20)$/.test(id)) fail("B10_MIGRATION_NOT_IN_SCOPE");
  const prove = args.length === 4;
  if (prove && id !== "0020") fail("B10_PROOF_MIGRATION_MISMATCH");
  const map = JSON.parse(fromRepo("lib/db/production-migration-map.json"));
  const ids = id === "0019" ? ["0018", "0019"] : [id];
  const entries = ids.map((number) => {
    const matches = map.migrations.filter((m) => m.file.startsWith("lib/db/migrations/" + number + "_"));
    if (matches.length !== 1 || matches[0].executionAuthorized !== false) fail("B10_REGISTRY_DRIFT");
    const entry = matches[0];
    const source = fromRepo(entry.file).replace(/\r\n/g, "\n");
    if (hash(source) !== entry.sha256) fail("FARM_SOURCE_DRIFT");
    const wrapped = source.match(/^((?:(?:\s*--[^\n]*\n)|\s)*?)BEGIN;\s*([\s\S]*?)\s*COMMIT;\s*$/);
    if (!wrapped || /^(?:BEGIN|COMMIT|ROLLBACK)(?:\s+(?:WORK|TRANSACTION))?\s*;/im.test(wrapped[2])) {
      fail("UNEXPECTED_TRANSACTION_BOUNDARY");
    }
    return { ...entry, body: wrapped[1] + wrapped[2] };
  });
  const objects = entries.flatMap((m) => [
    ...m.targets.map((t) => ["to_regclass", t.includes(".") ? t : "public." + t]),
    ...(m.functions ?? []).map((f) => ["to_regprocedure", f]),
  ]);
  const checks = objects.map(([check, name]) =>
    " IF " + check + "('" + name.replaceAll("'", "''") +
    "') IS NOT NULL THEN RAISE EXCEPTION 'B10_TARGET_ALREADY_EXISTS'; END IF;"
  ).join("\n");
  const ownerProof = args[3] === "--prove-task-events-owner";
  const proof = prove ? [
    fromRepo("qa/farm-v2-b10/task-events-acl-proof.sql"),
    ownerProof ? "" : "SET LOCAL ROLE farm_v2_runtime;",
    fromRepo("qa/farm-v2-b10/task-events-native-proof.sql"),
    ownerProof ? "" : "RESET ROLE;",
    "SELECT 'B10_TASK_PROOF_" + (ownerProof ? "OWNER" : "RUNTIME") +
      "_RECEIPTS_0500_CUTOFF_PASS' AS proof;",
  ].join("\n") : "";
  process.stdout.write(`BEGIN;
SET LOCAL search_path = public;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '30s';
DO $b10_target$ BEGIN
 IF current_database() <> 'neondb'
    OR current_setting('neon.project_id', true) IS DISTINCT FROM 'cool-heart-51218275'
    OR current_setting('neon.branch_id', true) IS DISTINCT FROM 'br-billowing-star-bi0jjh9p'
    OR current_user <> 'neondb_owner'
 THEN RAISE EXCEPTION 'B10_NEON_TEST_TARGET_REQUIRED'; END IF;
${checks}
END $b10_target$;
${entries.map((e) => e.body).join("\n")}
${proof}
ROLLBACK;
`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
