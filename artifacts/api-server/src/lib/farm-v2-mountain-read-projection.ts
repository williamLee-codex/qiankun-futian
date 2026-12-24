/** Read projection only. Callers must independently verify owner and snapshot completeness.
 * Pot rows: farm_v2_player_state.warehouse_state.workshop.pots (0014).
 * The 0017 per-species mountain flags are intentionally not an eligible source.
 * Planting values: reviewed Drive 1F-4pO-KfQPGr84-WpZZCFTWtr2bRKqYy.
 */
const meritBySpecies = [500, 600, 750, 1000, 1500, 3000] as const;
const auraBySpecies = [12, 12, 12, 24, 24, 36] as const;
const grades = new Set(["\u9ec3","\u7384","\u5730","\u5929","\u4ed9","\u795e"]);
const divine = "\u795e";
const maxEpoch = 8_640_000_000_000_000;
const record = (v: unknown) => v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : null;
const positive = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0;
const timestamp = (v: unknown): v is number => positive(v) && v <= maxEpoch;
const speciesId = (v: unknown): v is number => positive(v) && v <= 6;
const id = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(v);
const potId = (v: unknown): v is string => id(v) || (typeof v === "string" &&
  /^redemption:[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}:farm\.pot\.[1-6]\.[1-6]:[1-9][0-9]{0,7}$/.test(v));
const unavailable = () => ({ status: "unavailable" as const });

/** The private snapshot marker is not authentication; no public caller may assert it.
 * plantInstances must come from an actual complete immutable per-pot ledger, not
 * synthetic empty history or the legacy (owner, species) boolean table.
 */
export function projectMountainReadOnly(input: unknown) {
  const x = record(input), workshop = record(record(x?.warehouseState)?.workshop);
  if (x?.authority !== "verified-complete-mountain-snapshot-v1" ||
      !Array.isArray(workshop?.pots) || !Array.isArray(x.plantInstances) || !Array.isArray(x.donations))
    return unavailable();

  const inventory = new Set<string>();
  const shown = new Set<number>();
  const held = Array<number>(6).fill(0);
  const displayed = Array<boolean>(6).fill(false);
  const planted = Array<bigint>(6).fill(0n);
  for (const raw of workshop.pots) {
    const p = record(raw);
    if (!p || !potId(p.id) || inventory.has(p.id) || !speciesId(p.species) ||
        typeof p.grade !== "string" || !grades.has(p.grade) ||
        typeof p.displayed !== "boolean" || !timestamp(p.acquiredAt)) return unavailable();
    inventory.add(p.id);
    if (p.displayed) {
      if (shown.has(p.species)) return unavailable();
      shown.add(p.species);
    }
    if (p.grade === divine) {
      held[p.species - 1]++;
      if (p.displayed) displayed[p.species - 1] = true;
    }
  }

  const used = new Set<string>();
  const historyIds = new Set<string>();
  const events: { id:string; at:number; species:number|null; coins:number; merit:number; permanentAura:number }[] = [];
  for (const raw of x.plantInstances) {
    const p = record(raw);
    if (!p || !id(p.id) || historyIds.has(p.id) || !potId(p.consumedPotId) ||
        used.has(p.consumedPotId) || inventory.has(p.consumedPotId) ||
        !speciesId(p.species) || p.grade !== divine || !timestamp(p.plantedAt)) return unavailable();
    const k = p.species - 1;
    historyIds.add(p.id);
    used.add(p.consumedPotId);
    planted[k]++;
    events.push({id:p.id, at:p.plantedAt, species:p.species, coins:0, merit:meritBySpecies[k]!, permanentAura:auraBySpecies[k]!});
  }
  for (const raw of x.donations) {
    const d = record(raw);
    if (!d || !id(d.requestId) || historyIds.has(d.requestId) || !timestamp(d.occurredAt) ||
        !positive(d.coins) || !positive(d.merit)) return unavailable();
    historyIds.add(d.requestId);
    events.push({id:d.requestId, at:d.occurredAt, species:null, coins:d.coins, merit:d.merit, permanentAura:0});
  }
  let merit = 0n, aura = 0n;
  const history = events.sort((a,b) => a.at-b.at || (a.id < b.id ? -1 : a.id === b.id ? 0 : 1)).map(({at,...e}) => {
    merit += BigInt(e.merit);
    aura += BigInt(e.permanentAura);
    return {...e, occurredAt:new Date(at).toISOString(), total:String(merit)};
  }).reverse();
  return {status:"ok" as const, merit:String(merit), permanentAura:String(aura),
    mountains:held.map((count,i) => ({species:i+1, displayed:displayed[i]!, held:count,
      available:displayed[i] ? count-1 : 0, planted:String(planted[i]),
      perPlantMerit:meritBySpecies[i]!, perPlantAura:auraBySpecies[i]!})), history};
}
