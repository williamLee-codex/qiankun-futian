import { TERRACE_FRUIT_CATALOG } from "./terraceFruitCatalog.ts";
import { choicePlanterSku, parseFruitShopReceipt, validPlanterSelection } from "./farmTerraceFruitShopTransport.ts";
import { parseTreasureSnapshot } from "./farmTerraceTreasureTransport.ts";

const fruit = "farm/v2/terrace/fruit-shop";
const treasure = "farm/v2/terrace/treasure-display";
const chest = "farm/v2/terrace/chests";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const rewardCode = /^(T0[1-9]|T1[0-2]|vermilion_fruit|bodhi_fruit|creation_fruit|spirit_sand|celestial_jade_marrow)$/;

function row(value: unknown): Record<string,unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("FARM_TERRACE_RECEIPT_INVALID");
  return value as Record<string,unknown>;
}

function echoes(actual: unknown, expected: string): boolean {
  return typeof actual === "string" && actual.toLowerCase() === expected.toLowerCase();
}

/** Confirm the response before clearing the idempotency journal. The legacy
 * treasure and chest HTTP contracts do not echo identity; their validation
 * uses the bound HTTP exchange, with any identity fields present also checked. */
export function assertTerraceShopReceipt(path: string, body: unknown, requestId: string, raw: unknown): void {
  if (path !== fruit && path !== treasure && path !== chest) return;
  const command = row(body);
  const receipt = row(raw);
  const invalid = () => Error("FARM_TERRACE_RECEIPT_INVALID");
  if (path === fruit) {
    const result = parseFruitShopReceipt(receipt);
    const approved = TERRACE_FRUIT_CATALOG.find(entry => entry.sku === command.sku);
    if ((approved && result.piece !== approved.piece) || !echoes(result.requestId,requestId) || result.sku !== command.sku ||
      result.quantity !== command.quantity || (result.piece !== null && !/^0[1-6]$/.test(result.piece))) throw invalid();
    if (command.sku === choicePlanterSku && (!validPlanterSelection(command.selectedSpecies, command.quantity) ||
      !command.selectedSpecies.every((species, i) => result.selectedSpecies?.[i] === species))) throw invalid();
    return;
  }
  if (Object.hasOwn(receipt,"requestId") && !echoes(receipt.requestId,requestId)) throw invalid();
  if (path === treasure) {
    const result = parseTreasureSnapshot(receipt);
    if (typeof command.slot !== "number" || !Number.isInteger(command.slot) ||
      command.slot < 1 || command.slot > result.slots.length || result.slots[command.slot-1] !== command.piece ||
      (typeof command.piece === "string" && !result.owned.includes(command.piece)) ||
      (Object.hasOwn(receipt,"slot") && receipt.slot !== command.slot) ||
      (Object.hasOwn(receipt,"piece") && receipt.piece !== command.piece)) throw invalid();
    return;
  }
  if (receipt.status !== "opened" || !Array.isArray(receipt.items) ||
      (command.mode === "one" && receipt.items.length > 1) ||
      (Object.hasOwn(receipt,"id") && !echoes(receipt.id,requestId)) ||
      (Object.hasOwn(receipt,"tier") && receipt.tier !== command.tier) ||
      (Object.hasOwn(receipt,"mode") && receipt.mode !== command.mode)) throw invalid();
  const totals = row(receipt.totals);
  const sums = new Map<string,number>();
  const found = new Set<string>();
  for (const entry of receipt.items) {
    const { chest_id, reward, amount } = row(entry);
    if (typeof chest_id !== "string" || !uuid.test(chest_id) || found.has(chest_id.toLowerCase()) ||
        typeof reward !== "string" || !rewardCode.test(reward) ||
        typeof amount !== "number" || !Number.isSafeInteger(amount) || amount <= 0) throw invalid();
    found.add(chest_id.toLowerCase());
    const sum = (sums.get(reward) ?? 0) + amount;
    if (!Number.isSafeInteger(sum)) throw invalid();
    sums.set(reward,sum);
  }
  if (Object.keys(totals).length !== sums.size ||
      [...sums].some(([reward,amount])=>!Object.hasOwn(totals,reward) || totals[reward] !== amount)) throw invalid();
}
