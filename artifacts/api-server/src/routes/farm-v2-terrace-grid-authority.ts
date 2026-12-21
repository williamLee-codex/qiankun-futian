
/**
 * Server-side authority for the 664 grid writes. Every statement below is the
 * approved transaction from the native handoff; this module only binds the
 * authenticated actor, guards the screen's week, and projects the stored
 * receipt onto the client contract. It never derives damage, marks or quotas.
 */
export type TerraceSql = (text: string, params: readonly unknown[]) => Promise<{ rows: readonly Record<string, unknown>[] }>;

export type TerraceGridCommand =
  | { actorId: string; teamId: string; week: string; layer: number; requestId: string; operation: "tap";
      parameters: { slot: number | null; auto: boolean } }
  | { actorId: string; teamId: string; week: string; layer: number; requestId: string; operation: "talisman";
      parameters: { id: string } }
  | { actorId: string; teamId: string; week: string; layer: number; requestId: string; operation: "damage";
      parameters: { id: "T04" | "T06"; slot: number | null } }
  | { actorId: string; teamId: string; week: string; layer: number; requestId: string; operation: "gonggong";
      parameters: Record<never, never> };

type Row = Record<string, unknown>;
const isRow = (value: unknown): value is Row => typeof value === "object" && value !== null && !Array.isArray(value);
const int = (value: unknown): number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : 0;

function receiptOf(rows: readonly Row[]): Row | undefined {
  const value = rows[0]?.receipt;
  return isRow(value) ? value : undefined;
}

export function projectActivation(receipt: Row) {
  const status = String(receipt.status);
  if (status === "ok" || status === "active") return { status: "ok" };
  if (status === "stale_week") return { status: "weekly_closed" };
  if (status === "closed") return { status: "closed" };
  return { status: "unconfirmed" };
}

export function projectDamage(receipt: Row, barrier: Map<number, { left: number; capacity: number }>) {
  const status = String(receipt.status);
  if (status === "rock_required" || status === "no_obstacles" || status === "wrong_layer") return { status };
  if (status !== "ok" || !Array.isArray(receipt.targets)) return { status: "unconfirmed" };
  const targets = receipt.targets.filter(isRow).map(target => {
    const slot = int(target.slot);
    const tile = barrier.get(slot);
    return {
      slot,
      damage: int(target.damage),
      barrier_left: tile ? Math.max(0, tile.capacity - tile.left) : 0,
      cleared: tile ? tile.left >= tile.capacity : false,
    };
  });
  return { status: "ok", targets, marks: int(receipt.marks) };
}

/** The barrier after the write, read in the same request so the receipt is exact. */
async function barrierAfter(sql: TerraceSql, teamId: string, week: string, layer: number, slots: readonly number[]) {
  const { rows } = await sql(
    `select slot, damage, capacity from farm_v2_terrace.obstacles
      where team_id=$1::uuid and week_key=$2::date and layer=$3::int and slot = any($4::int[])`,
    [teamId, week, layer, slots],
  );
  return new Map(rows.map(row => [int(row.slot), { left: int(row.damage), capacity: int(row.capacity) }]));
}

async function activate(sql: TerraceSql, command: Extract<TerraceGridCommand, { operation: "talisman" }>) {
  const { actorId, teamId, week, requestId, parameters } = command;
  const { rows } = await sql(
    `select case when c.week_key <> $5::date then jsonb_build_object('status','stale_week')
                 else farm_v2_terrace.tian_mark_activate_at($1::uuid,$2::uuid,$3::uuid,$4::text,$5::date,now()) end as receipt
       from farm_v2_terrace.clock_at(now()) c`,
    [actorId, requestId, teamId, parameters.id, week],
  );
  const receipt = receiptOf(rows);
  return receipt ? projectActivation(receipt) : { status: "unconfirmed" };
}

async function damage(sql: TerraceSql, command: Extract<TerraceGridCommand, { operation: "damage" }>) {
  const { actorId, teamId, week, layer, requestId, parameters } = command;
  const { rows } = await sql(
    `select case when c.week_key <> $6::date then jsonb_build_object('status','stale_week')
                 else farm_v2_terrace.tian_damage_use_at($1::uuid,$2::uuid,$3::uuid,$4::text,$6::date,$5::int,$7::int,now()) end as receipt
       from farm_v2_terrace.clock_at(now()) c`,
    [actorId, requestId, teamId, parameters.id, layer, week, parameters.slot],
  );
  const receipt = receiptOf(rows);
  if (!receipt) return { status: "unconfirmed" };
  if (receipt.status !== "ok" || !Array.isArray(receipt.targets)) return projectDamage(receipt, new Map());
  const slots = receipt.targets.filter(isRow).map(target => int(target.slot));
  const barrier = await barrierAfter(sql, teamId, week, layer, slots);
  return projectDamage(receipt, barrier);
}

/**
 * 共工神石 needs an external commit authority that owns the barrier and the
 * treasure settlement. Until that provider is installed the transaction answers
 * `authority_unavailable` and the route stays closed.
 */
async function gonggong(sql: TerraceSql, command: Extract<TerraceGridCommand, { operation: "gonggong" }>) {
  const { actorId, teamId, week, requestId } = command;
  const { rows } = await sql(
    `select case when c.week_key <> $4::date then jsonb_build_object('status','stale_week')
                 else farm_v2_terrace.gonggong_commit_at($1::uuid,$2::uuid,$3::uuid,$4::date,now()) end as receipt
       from farm_v2_terrace.clock_at(now()) c`,
    [teamId, actorId, requestId, week],
  );
  const receipt = receiptOf(rows);
  if (!receipt) return { status: "unconfirmed" };
  const status = String(receipt.status);
  if (status === "ok") {
    return { status: "ok", damage: int(receipt.damage), marks: int(receipt.marks), barrier_left: int(receipt.barrier_left) };
  }
  if (status === "daily_limit") return { status: "daily_limit" };
  if (status === "closed" || status === "weekly_closed" || status === "not_open") return { status: "closed" };
  return { status: "unconfirmed" };
}

/** Compatibility-only scheduler entry; held closed until the native worker is integrated. */
export async function runAutoDaily(
  _sql: TerraceSql,
  _input: { teamId: string; actorId: string; day: string; plan: readonly { layer: number; slot: number }[] },
) {
  // Native atomic execution has not been wired. Never fall back to the legacy scheduler RPC.
  return { status: "unconfirmed" };
}

/** The player's 自動開荒 switch. It can never grant the entitlement itself. */
export async function setAutoOptIn(
  sql: TerraceSql,
  input: { teamId: string; actorId: string; week: string; enabled: boolean },
) {
  const { rows } = await sql(
    `select farm_v2_terrace.auto_hunt_set_opt_in_at($1::uuid,$2::uuid,$3::date,$4::boolean,now()) as receipt`,
    [input.actorId, input.teamId, input.week, input.enabled],
  );
  return receiptOf(rows) ?? { status: "unconfirmed" };
}

export function createTerraceGridAuthority(sql: TerraceSql) {
  return async (command: TerraceGridCommand): Promise<unknown> => {
    if (command.operation === "tap") return { status: "unconfirmed" }; // awaiting the native atomic strike
    if (command.operation === "talisman") return activate(sql, command);
    if (command.operation === "damage") return damage(sql, command);
    return gonggong(sql, command);
  };
}
