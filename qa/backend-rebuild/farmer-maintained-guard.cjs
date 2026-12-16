const assert = require("node:assert/strict");
const fs = require("node:fs");
const p = require("node:path");
const ts = require(process.env.TS ?? "typescript");
const root = p.resolve(__dirname, "../..");
const lib = p.join(root, "artifacts/api-server/src/lib");
const { env } = process;
const now = 1797000000000;
const landTable = {}, playerTable = {};
const sql = (strings, ...args) => ({ text: strings.join("?"), args });
const test = async ({ stamp, enabled = true, access = true, mature = true, entitled = true, empty = false, seeds = 0, epoch, capable = true, readback = epoch, reject, wantsWrite = !reject, queries = 0 }) => {
  const writes = [], reads = [];
  const plantedAt = now - 1000;
  const land = { landId: 1, lifecycle: empty ? "EMPTY" : "GROWING", plantedAt: empty ? null : plantedAt,
    maturesAt: empty ? null : now + (mature ? 0 : 1), accessActive: access, version: 2 };
  const rows = [land, ...Array.from({length: 5}, (_, j) => ({landId: j + 2, lifecycle: "EMPTY", plantedAt: null, maturesAt: null, version: 2, accessActive: false}))];
  const player = { effectivePaidCrystals: entitled ? 999 : 998, farmerState: {enabledByLand:{1:enabled}},
    firstFarmEnteredAt: new Date(now - 1000000000), warehouseState: { seeds: { 1: seeds },
      ...(stamp ? { harvestSettlementV1: { batchByLand: { 1: { plantedAt: stamp === "match" ? plantedAt : plantedAt - 1 } } } } : {}) } };
  const tx = { select: () => ({ from: table => { const q = { where: () => q, orderBy: () => q,
      for: async lock => {assert.equal(lock, "update"); return table === playerTable ? [player] : rows; } }; return q; } }),
    execute: async q => {reads.push(q.text); return {rows:[q.text.includes("capability") || q.text.includes("pg_catalog") ? {available: capable} : {epoch: String(readback)}]}; },
    update: table => ({set: values => ({where: async () => {writes.push({table,values});}})}) };
  const mod = {exports:{}};
  const policy = {exports:{}};
  const guard = {exports:{}};
  const run = (module, name, req, env) => new Function("module","exports","require","process",
    ts.transpileModule(fs.readFileSync(p.join(lib,name+".ts"),"utf8"), {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(module,module.exports,req,{env});
  const flags = epoch ? { FARM_V2_ADDITIVE_HARVEST_ENABLED:"1", FARM_V2_ADDITIVE_HARVEST_FROM_MS:String(epoch) } : {};
  run(policy, "farm-v2-harvest-carry-policy", () => ({sql}), flags);
  run(guard, "farm-v2-farmer-write-guard-0051", () => policy.exports, flags);
  let legacyCalls = 0;
  run(mod, "farm-v2-gameplay", n => {
    const mapped = {
      drizzle: {and: () => 0, eq: () => 0},
      db: {farmV2PlayerStateTable:playerTable,farmV2LandTable:landTable},
      idempotency: {runFarmV2IdempotentMutation: ({execute}) => execute(tx)},
      context: {farmAuthorityContext:{getStore:()=>undefined}},
      mappers: {farmV2LandRowToEntity:x=>x,farmV2LandEntityToPersistence:x=>x},
      attendance: {recordFarmAttendance: w=>({...w,testAttendance:true})},
      legacy: {executeFarmerLandTransaction: ({land,warehouse})=>{legacyCalls++;return {land,warehouse,creditedHarvestQuantity:0};}},
      lands: {FARM_V2_LANDS:[{capacity:20}]},
    };
    const tags = {"drizzle-orm":"drizzle","@workspace/db":"db","./farm-v2-idempotency":"idempotency","./farm-v2-authority-context":"context","./farm-v2-mappers":"mappers",formationSourcesRuntime:"attendance",farmerLandTransaction:"legacy",canonicalLandData:"lands"};
    if(n.endsWith("carry-policy"))return policy.exports;
    if(n.endsWith("write-guard-0051"))return guard.exports;
    return mapped[tags[n]??tags[n.split("/").at(-1)]] ?? {};
  }, flags);
  const call = () => mod.exports.settleFarmV2Farmer({userId:"subject",requestId:"request",now});
  if(reject) await assert.rejects(call, { message:reject });
  else await call();
  assert.equal(legacyCalls, reject ? 0 : 6);
  assert.equal(writes.length, wantsWrite ? 1 : 0);
  assert.equal(reads.length, queries);
};
(async()=>{
  const missing = "FARM_FARMER_HARVEST_SNAPSHOT_MISSING";
  for(const f of [
    {stamp:"match",reject:missing}, {stamp:"stale"}, {}, {stamp:"match",mature:false},
    {stamp:"match",entitled:false}, {stamp:"match",enabled:false}, {stamp:"match",access:false},
    {empty:true,seeds:19,epoch:now-1}, {empty:true,seeds:20,epoch:now-1,reject:missing,queries:2},
    {epoch:now-1,capable:false,reject:"FARM_HARVEST_CARRY_NOT_READY",queries:1},
    {epoch:now-1,readback:now-2,reject:"FARM_HARVEST_CARRY_NOT_READY",queries:2},
    {epoch:now+1}, {epoch:now,reject:missing,queries:2},
  ]) await test(f);
  console.log("13 maintained dedicated farmer guard transaction fixtures passed");
})().catch(e=>{console.error(e);process.exitCode=1});
