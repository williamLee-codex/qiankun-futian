import { readFileSync } from "node:fs";
import catalog from "./sign-in-v21.json" with { type: "json" };

const template = readFileSync(
  new URL("../../docs/sql/farm-v2-signin-v21-snapshots.sql", import.meta.url),
  "utf8",
);
const marker = "/*__SIGNIN_V21_CATALOG__*/ null::jsonb";
const json = JSON.stringify(catalog);
if (template.split(marker).length !== 2 || json.includes("$reward_json$")) {
  throw new Error("Invalid sign-in SQL template or catalog");
}
process.stdout.write(template.replace(marker, () => `$reward_json$${json}$reward_json$::jsonb`));
