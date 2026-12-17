import {readFileSync,writeFileSync} from "node:fs";
import {createHash} from "node:crypto";
const root=new URL("../../../",import.meta.url);
const migration="deploy/farm-v2-api/migrations/";
const dao="lib/db/migrations/";
const [,,out,mode]=process.argv;
const live = mode==="--closed-production-base";
const guarded = mode==="--isolated-guarded-operations";
if(!out||(!live&&!guarded&&mode!=="--isolated-only")||process.argv.length!==4) {
  throw Error("Specify an output path and --isolated-only --isolated-guarded-operations or --closed-production-base");
}

const parts=[
 ...(!live?[dao+"0025_farm_v2_terrace_treasure_display_window.sql"]:[]),
 dao+"0027_farm_v2_terrace_sealed_geometry.sql",
 ...[
  "grid-read","team-seats","live-counters","private-tap-lock","sealed-team-grid",
  "mutation-receipts","personal-score-receipts","break-week-snapshot","seat-mark-law",
  "native-talisman-bag","native-chest-awards",
 ].map(x=>migration+"terrace-"+x+"-v1-up.sql"),
 "artifacts/api-server/docs/sql/farm-v2-terrace-rank-publication-private.sql",
 "artifacts/api-server/docs/sql/farm-v2-terrace-break-medals-verified-read.review.sql",
 ...[
  "native-chest-delivery","native-chest-draw","native-chest-tap-source","private-break-chest-preparation",
  "private-gonggong","private-layer-fruit","private-damage-spells","private-obstacle-events",
  "clock-safe-tap","private-mark-effects","private-amplification","private-native-interaction",
  "private-event-fruit","private-event-marks","private-primary-tap","grid-native-write-authority",
  "grid-seat-authority","grid-native-read","grid-boards","grid-native-boards","grid-seat-mark-boards",
 ].map(x=>migration+"terrace-"+x+"-v1-up.sql"),
 ...(guarded ? ["team-direct-admission", "team-create-ordinary", "event-authorized-boundary"].map(x=>migration+"terrace-"+x+"-v1-up.sql") : []),
];
const digest=v=>createHash("sha256").update(v).digest("hex");
const contents=parts.map(p=>{
 const raw=readFileSync(new URL(p,root),"utf8").replace(/\r\n/g,"\n");
 const hasWrapper=[...raw.matchAll(/^BEGIN;$/gm)].length===1 &&
   [...raw.matchAll(/^COMMIT;$/gm)].length===1 && raw.trimEnd().endsWith("COMMIT;");
 const privateSavepoint={
  "artifacts/api-server/docs/sql/farm-v2-terrace-rank-publication-private.sql":"terrace_rank_admission",
  "artifacts/api-server/docs/sql/farm-v2-terrace-break-medals-verified-read.review.sql":"terrace_break_medals_read",
 }[p];
 const privateFragment=privateSavepoint!==undefined &&
    raw.includes(`SAVEPOINT ${privateSavepoint};`) && raw.trimEnd().endsWith(`RELEASE SAVEPOINT ${privateSavepoint};`);
 if(!hasWrapper&&!privateFragment)throw Error("Unexpected transaction boundary: "+p);
 return "-- "+p+" | SHA-256 "+digest(raw)+"\n"+(hasWrapper?raw.replace(/^BEGIN;\n/m,"").replace(/\nCOMMIT;\s*$/,"\n"):raw);
});

const guard=live?readFileSync(new URL(migration+"terrace-closed-production-preflight.sql",root),"utf8").replace(/\r\n/g,"\n"):`DO $local$
BEGIN
 IF current_database()<>'farm_fruit_fulfillment_forward_pg16'
 OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
 OR current_setting('server_version_num')::int NOT BETWEEN 160000 AND 169999
 OR to_regclass('public.farm_v2_terrace_treasure_ownership') IS NULL
 OR to_regclass('public.core_wallets') IS NULL
 OR to_regprocedure('public.farm_v2_resolve_verified_wallet_owner(text)') IS NULL
 OR to_regnamespace('farm_v2_terrace') IS NOT NULL
 OR to_regnamespace('farm_v2_terrace_sealed_private') IS NOT NULL
 THEN RAISE EXCEPTION 'FARM_TERRACE_CLOSED_PACKAGE_ISOLATED_BASELINE_REQUIRED'; END IF;
END $local$;`;
const post=`DO $closed$
BEGIN
 IF (SELECT count(*) FROM farm_v2_terrace.sealed_terrain_v1)<>664
 OR EXISTS(SELECT FROM farm_v2_terrace.grid_write_control_v1 WHERE enabled)
 OR EXISTS(SELECT FROM farm_v2_terrace_chest_delivery.native_gate_v1 WHERE enabled)
 OR EXISTS(SELECT FROM farm_v2_terrace.native_event_control_v1 WHERE enabled)
 OR EXISTS(SELECT FROM farm_v2_terrace_sealed_private.break_chest_policy_v1 WHERE enabled)
 OR EXISTS(SELECT FROM farm_v2_terrace_sealed_private.talisman_pool_policy_v1)
 OR EXISTS(SELECT FROM farm_v2_terrace.board_source_epochs_v1)
 OR EXISTS(SELECT FROM farm_v2_terrace.team_seats_v1)
 OR EXISTS(SELECT FROM farm_v2_terrace.mutation_receipts_v1)
 OR EXISTS(SELECT FROM farm_v2_terrace.native_seat_mark_entries_v1)
 OR EXISTS(SELECT FROM farm_v2_terrace_sealed_private.awards)
 OR to_regprocedure('farm_v2_terrace.resolve_primary_tap_commit_authority_v1(uuid,text,uuid,date,smallint,smallint,text,timestamp with time zone)') IS NOT NULL
 OR to_regprocedure('farm_v2_terrace.resolve_verified_native_event_v2(uuid,text,uuid,date,smallint,text,timestamp with time zone)') IS NOT NULL
 THEN RAISE EXCEPTION 'FARM_TERRACE_CLOSED_PACKAGE_POSTCHECK_FAILED'; END IF;
END $closed$;`;
const packageSql=(live?["BEGIN;",guard,...contents,post,"COMMIT;"]:[guard,...contents,post]).join("\n\n")+"\n";
// Called inside one transaction by the isolation runner; never opens an event
// or a built-in scheduler and contains no synthetic fixtures or secrets.
writeFileSync(out,packageSql,{flag:"wx"});
console.log("FARM_TERRACE_CLOSED_PACKAGE_ASSEMBLED",parts.length,digest(packageSql),mode);
