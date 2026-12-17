import { readFileSync, writeFileSync } from "node:fs";
const root = new URL("../../../", import.meta.url);
const [,,output,mode] = process.argv;
if (!output || (mode !== undefined && mode !== "--isolated-only")) throw new Error("Specify output SQL path");
const text = path => readFileSync(new URL(path,root),"utf8").replace(/\r\n/g,"\n");
const stages = [
  "0015_farm_v2_terrace_fruit_shop.sql",
  "0016_farm_v2_terrace_treasure_display.sql",
  "0021_farm_v2_terrace_treasure_ownership_on_order.sql",
  "0023_farm_v2_terrace_fruit_fulfillment.sql",
  "0025_farm_v2_terrace_treasure_display_window.sql",
];
const guard = mode === "--isolated-only" ? `
DO $local$
BEGIN
 IF current_database()<>'farm_fruit_fulfillment_forward_pg16' OR
    inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet OR
    current_setting('server_version_num')::int NOT BETWEEN 160000 AND 169999
 THEN RAISE EXCEPTION 'ISOLATED_PG16_ONLY'; END IF;
END $local$;` : text("deploy/farm-v2-api/migrations/terrace-commerce-forward-preflight.sql");
const body = stages.map(stage => {
  const source = text("lib/db/migrations/"+stage);
  if ([...source.matchAll(/^BEGIN;$/gm)].length!==1 ||
      [...source.matchAll(/^COMMIT;$/gm)].length!==1 || !source.trimEnd().endsWith("COMMIT;"))
    throw new Error("Unexpected transaction boundary in "+stage);
  return source.replace(/^BEGIN;\n/m,"").replace(/\nCOMMIT;\s*$/,"\n");
}).join("\n");
const post = `
DO $post$
BEGIN
 IF (SELECT count(*) FROM public.farm_v2_terrace_fruit_catalog)<>24
 OR EXISTS (SELECT FROM public.farm_v2_terrace_fruit_orders)
 OR EXISTS (SELECT FROM public.farm_v2_terrace_treasure_ownership)
 OR EXISTS (SELECT FROM public.farm_v2_terrace_treasure_edits)
 OR has_function_privilege('anon','public.farm_v2_terrace_fruit_shop_order(uuid,uuid,text,integer)','EXECUTE')
 OR has_function_privilege('authenticated','public.farm_v2_terrace_treasure_display_edit(uuid,uuid,integer,text)','EXECUTE')
 THEN RAISE EXCEPTION 'FARM_TERRACE_COMMERCE_FORWARD_POSTCHECK'; END IF;
END $post$;`;
writeFileSync(output,[guard,body,post].join("\n\n")+"\n",{flag:"wx"});
console.log("FARM_TERRACE_COMMERCE_FORWARD_ASSEMBLED", stages.length, mode??"live-preflight");
