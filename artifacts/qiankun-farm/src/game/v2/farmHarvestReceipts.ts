export type FarmHarvestReceipt = Readonly<{
  landId: number;
  creditedQuantity: number;
  carryIn: number;
  carryOut: number;
}>;

const intBetween = (value: unknown, min: number, max: number): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max;

/** Accept only the confirmed result, never a guess from inventory or crop art. */
export function collectFarmHarvestReceipts(...responses: unknown[]): FarmHarvestReceipt[] {
  const byLand = new Map<number, FarmHarvestReceipt>();
  for (const response of responses) {
    for (const value of Array.isArray(response) ? response.slice(0, 6) : [response]) {
      if (!value || typeof value !== "object") continue;
      const { landId, creditedQuantity, carryIn, carryOut } = value as Record<string, unknown>;
      if (!intBetween(landId, 1, 6) || !intBetween(creditedQuantity, 0, Number.MAX_SAFE_INTEGER) ||
        !intBetween(carryIn, 0, 99) || !intBetween(carryOut, 0, 99)) continue;
      const previous = byLand.get(landId);
      const total = (previous?.creditedQuantity ?? 0) + creditedQuantity;
      byLand.set(landId, previous && previous.carryOut === carryIn && Number.isSafeInteger(total)
        ? { landId, creditedQuantity: total, carryIn: previous.carryIn, carryOut }
        : { landId, creditedQuantity, carryIn, carryOut });
    }
  }
  return [...byLand.values()].sort((a, b) => a.landId - b.landId);
}

const fraction = (hundredths: number) => (hundredths / 100).toFixed(2);

export function formatFarmHarvestReceipt(receipt: FarmHarvestReceipt) {
  const previous = receipt.carryIn ? `已併入上次留存 ${fraction(receipt.carryIn)} 株。` : "";
  const next = receipt.carryOut ? `留存 ${fraction(receipt.carryOut)} 株，下次在同一田收成時併入。` : "這次沒有小數留存。";
  return { title: `第 ${receipt.landId} 田入庫 ${receipt.creditedQuantity} 株`, detail: previous + next };
}
