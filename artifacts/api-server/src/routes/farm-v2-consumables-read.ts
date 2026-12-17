type Query = (sql: string, values: string[]) => Promise<{ rows: Record<string, unknown>[] }>;
const record = (x: unknown) => x !== null && typeof x === "object" && !Array.isArray(x) ? x as Record<string, unknown> : undefined;

async function readEarthBalance(actor: string, query: Query) {
  if (!actor.trim()) throw new Error("AUTH_REQUIRED");
  const grant = await query("select coalesce(has_function_privilege(current_user,to_regprocedure('farm_v2_rewards.read_earth_pot_voucher_balance(text)'),'EXECUTE'),false) as enabled", []);
  if (grant.rows[0]?.enabled !== true) return undefined;
  const data = record((await query("select farm_v2_rewards.read_earth_pot_voucher_balance($1) as result", [actor])).rows[0]?.result);
  if (data?.status === "unverified_identity") throw new Error("AUTH_REQUIRED");
  if (data?.status !== "ready" || typeof data.quantity !== "number" || !Number.isSafeInteger(data.quantity) || data.quantity < 0)
    throw new Error("FARM_EARTH_VOUCHER_UNEXPECTED_BALANCE");
  return data.quantity;
}

// Recovered GET projection from verified 0051. State and access come from
// the existing routines; optional earth balance failures do not fail reads.
export async function readFarmV2Consumables(
  actor: string,
  query: Query,
  planterUpgradePermission: string,
  flags: { talismans: boolean; taskGate: () => boolean; chaosMail: boolean },
) {
  const read = await query("select farm_v2_rewards.read_consumables($1) as result, " + planterUpgradePermission + " as planter_upgrade_usable", [actor]);
  const data = record(read.rows[0]?.result);
  if (data?.status !== "ready") return {status:409, body:{status:"unverified_identity"}};
  const active = flags.talismans
    ? (await query("select farm_v2_rewards.read_active_talismans($1) as active", [actor])).rows[0]?.active
    : undefined;
  const planterUpgradeUsable = read.rows[0]?.planter_upgrade_usable === true;
  const planter = planterUpgradeUsable
    ? record((await query("select farm_v2_rewards.read_planter_upgrades($1) as result", [actor])).rows[0]?.result)
    : undefined;
  const earth = flags.chaosMail ? await readEarthBalance(actor, query).catch(() => undefined) : undefined;
  return {status:200, body:{
    ...record(data.items),
    ...(earth === undefined ? {} : {random_earth_pot:earth}),
    earth_upgrade:planter?.earth_upgrade ?? 0,
    planterUpgradeUsable,
    usable:flags.talismans && flags.taskGate(),
    mysticUpgradeUsable:false,
    activeEffects:active ?? {protectionExpiresAt:null, doubleLandIds:[]},
  }};
}
