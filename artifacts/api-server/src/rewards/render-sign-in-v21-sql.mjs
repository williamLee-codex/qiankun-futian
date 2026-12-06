import { readFileSync } from "node:fs";
import catalog from "./sign-in-v21.json" with { type: "json" };

const readSql = (name) => readFileSync(new URL(`../../docs/sql/${name}`, import.meta.url), "utf8");
const rollback = process.argv.includes("--rollback");
if (rollback) {
  const snapshots = readSql("farm-v2-signin-v21-snapshots.rollback.sql");
  const grants = readSql("farm-v2-signin-v21-grants.rollback.sql");
  process.stdout.write(snapshots.replace("drop trigger farm_v2_signin_v21_record_completion", () => grants + "\n\ndrop trigger farm_v2_signin_v21_record_completion"));
  process.exit(0);
}

const template = readSql("farm-v2-signin-v21-snapshots.sql");
const marker = "/*__SIGNIN_V21_CATALOG__*/ null::jsonb";
const json = JSON.stringify(catalog);
if (template.split(marker).length !== 2 || json.includes("$reward_json$")) {
  throw new Error("Invalid sign-in SQL template or catalog");
}
const grants = readSql("farm-v2-signin-v21-grants.sql");
process.stdout.write(template
  .replace(marker, () => `$reward_json$${json}$reward_json$::jsonb`)
  .replace(/commit;\s*$/i, () => grants + "\n\ncommit;\n"));
