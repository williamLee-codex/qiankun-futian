import { sql, type SQL } from "drizzle-orm";
import { createEmptyFarmWarehouse } from "../../../qiankun-farm/src/game/v2/warehouseRuntime";
import { workshopState } from "../../../qiankun-farm/src/game/v2/workshopRuntime";
import { POT_GRADES, type PotGrade } from "../../../qiankun-farm/src/game/v2/potRuntime";
import { readFieldBonusSources, calculateUnroundedFieldBonus } from "../../../qiankun-farm/src/game/v2/farmAdditiveFieldBonuses";
import { growthDurationMs, type FarmLandId } from "../../../qiankun-farm/src/game/v2/canonicalLandData";

type Reader = { execute(query: SQL): Promise<{ rows: Record<string, unknown>[] }> };

// Authentic 0030 reader and released 0051 decoder; no DDL.
const obj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const bad = () => Error("FARM_FARMER_INVALID_HARVEST_HISTORY");
const stamp = (x: unknown): x is number => typeof x === "number" && Number.isSafeInteger(x) && x > 0 && x <= 864e13;
const empty = createEmptyFarmWarehouse();
function snapshot(i: unknown) {
  if (!obj(i) || !(i.activeFormation === null || typeof i.activeFormation === "string") || !Array.isArray(i.formations) || !Array.isArray(i.pots)) throw bad();
  const formations = i.formations.map((f) => {
    if (!obj(f) || typeof f.id !== "string" || !(f.expiresAt === null || stamp(f.expiresAt))) throw bad();
    return { id: f.id, expiresAt: f.expiresAt };
  });
  const pots = i.pots.map((p) => {
    if (!obj(p) || typeof p.id !== "string" || !p.id.trim() || typeof p.species !== "number" || ![1, 2, 4, 5].includes(p.species) || !POT_GRADES.some((g) => g === p.grade) || p.displayed !== true) throw bad();
    return { id: p.id, species: p.species as FarmLandId, grade: p.grade as PotGrade, displayed: true as const, acquiredAt: 0 };
  });
  return { ...empty, workshop: { ...workshopState(empty), activeFormation: i.activeFormation, formations, pots } };
}
export function decodeFarmHarvestHistory0051(i: unknown, since: number, until: number) {
  if (!obj(i) || i.sourceVersion !== 2 || !stamp(i.epochMs) || !stamp(i.activeFromMs) || i.activeFromMs !== Math.max(i.epochMs, since) || i.activeFromMs > until || !Array.isArray(i.events)) throw bad();
  const start = i.activeFromMs, base = snapshot(i.baseline);
  let previous = start;
  const events = i.events.map((e) => {
    if (!obj(e) || !stamp(e.atMs) || e.atMs < previous || e.atMs === start || e.atMs > until) throw bad();
    previous = e.atMs;
    return { at: e.atMs, source: snapshot(e.snapshot) };
  });
  const sourceAt = (land: FarmLandId, at: number) => {
    if (!stamp(at) || at < start || at > until) return void 0;
    let l = 0, r = events.length;
    while (l < r) {
      const m = l + r >>> 1;
      if (events[m].at <= at) l = m + 1;
      else r = m;
    }
    return readFieldBonusSources(l ? events[l - 1].source : base, land, at);
  };
  return { epoch: i.epochMs, sourceAt, growthAt: (land: FarmLandId, at: number) => {
    const sources = sourceAt(land, at);
    if (!sources) return void 0;
    const ratio = calculateUnroundedFieldBonus(growthDurationMs(land), 0, sources).growthMs;
    return Math.ceil(ratio.numerator / ratio.denominator);
  } };
}
export async function readFarmHarvestHistory0051(tx: Reader, userId: string, since: number, until: number) {
  if (!stamp(since) || !stamp(until) || until < since || !userId.trim()) throw bad();
  const capable = await tx.execute(sql`SELECT EXISTS(
    SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='farm_v2_rewards' AND p.proname='read_farmer_growth_history'
    AND pg_catalog.oidvectortypes(p.proargtypes)='text, bigint, bigint'
    AND pg_catalog.has_schema_privilege(current_user,n.oid,'USAGE') AND pg_catalog.has_function_privilege(current_user,p.oid,'EXECUTE')
  ) AS available`);
  if (capable.rows[0]?.available !== true) return void 0;
  const r = await tx.execute(sql`select farm_v2_rewards.read_farmer_growth_history(${userId},${since}::bigint,${until}::bigint) AS timeline`);
  const timeline = r.rows[0]?.timeline;
  return timeline == null ? void 0 : decodeFarmHarvestHistory0051(timeline, since, until);
}
