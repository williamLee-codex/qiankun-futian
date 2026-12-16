#!/usr/bin/env node
// Applies the registered farm batch migrations to the database in DATABASE_URL
// through the same gate the production runner uses, in dependency order.
//
//   DATABASE_URL=postgres://... node scripts/farm-v2-batch-dryrun.mjs --dry-run
//   DATABASE_URL=postgres://... node scripts/farm-v2-batch-dryrun.mjs --apply
//
// --dry-run prints the gated SQL and rolls every step back; --apply commits.
import { readFileSync } from "node:fs";
import { guard, reviewedSql } from "./farm-v2-production-authority.mjs";

const BATCH = new Set([
  "0015_farm_v2_terrace_fruit_shop", "0016_farm_v2_terrace_treasure_display",
  "0017_farm_v2_merit", "0018_farm_v2_random_pot", "0019_farm_v2_random_pot_atomic",
  "0020_farm_v2_task_events", "0021_farm_v2_mail",
]);

const apply = process.argv.includes("--apply");
const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is required");
  process.exit(2);
}
const { default: pg } = await import("pg").catch(() => {
  console.error("pg is required: npm i pg");
  process.exit(2);
});

const map = JSON.parse(readFileSync(new URL("../lib/db/production-migration-map.json", import.meta.url)));
const batch = map.migrations.filter(entry => BATCH.has(entry.name));
if (batch.length !== BATCH.size) {
  console.error("REGISTRY_INCOMPLETE", batch.map(entry => entry.name));
  process.exit(2);
}

const client = new pg.Client({ connectionString: url });
await client.connect();
let failed = false;
for (const entry of batch) {
  const source = readFileSync(new URL(`../${entry.file}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const sql = reviewedSql({ ...entry, source, prerequisites: [] });
  const gated = guard({ ...entry, prerequisites: [] }) + "\n" + sql;
  try {
    await client.query("BEGIN");
    await client.query(gated);
    await client.query(apply ? "COMMIT" : "ROLLBACK");
    console.log(`${apply ? "APPLIED" : "DRY-RUN OK"} ${entry.name}`);
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    console.error(`FAILED ${entry.name}: ${error.message}`);
    failed = true;
    break;
  }
}
await client.end();
process.exit(failed ? 1 : 0);
