type Receipt = Readonly<{
  landId:number; cropHundredths:number; creditedQuantity:number; carryIn:number; carryOut:number;
}>;

function validateReceipt(input:unknown): Receipt | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const raw = input as Partial<Receipt>;
  const {landId,cropHundredths,creditedQuantity,carryIn,carryOut} = raw;
  if (typeof landId !== "number" || !Number.isInteger(landId) || landId < 1 || landId > 6 ||
      typeof cropHundredths !== "number" || !Number.isSafeInteger(cropHundredths) || cropHundredths < 0 ||
      typeof creditedQuantity !== "number" || !Number.isSafeInteger(creditedQuantity) || creditedQuantity < 0 ||
      typeof carryIn !== "number" || !Number.isInteger(carryIn) || carryIn < 0 || carryIn > 99 ||
      typeof carryOut !== "number" || !Number.isInteger(carryOut) || carryOut < 0 || carryOut > 99)
    return null;
  const exact = cropHundredths + carryIn;
  if (!Number.isSafeInteger(exact) || Math.floor(exact / 100) !== creditedQuantity || exact % 100 !== carryOut)
    return null;
  return {landId,cropHundredths,creditedQuantity,carryIn,carryOut};
}

export function describeFarmHarvestReceipts(input:unknown, confirmedLands:readonly number[]): string | null {
  const raw: unknown[] = Array.isArray(input) ? input : [input];
  if (raw.length === 0 || raw.length > 6) return null;
  const accepted = new Set(confirmedLands);
  const seen = new Set<number>();
  const receipts: Receipt[] = [];
  for (const value of raw) {
    const receipt = validateReceipt(value);
    if (!receipt || !accepted.has(receipt.landId) || seen.has(receipt.landId)) return null;
    seen.add(receipt.landId);
    receipts.push(receipt);
  }
  return receipts.sort((a,b) => a.landId-b.landId).map(({landId,creditedQuantity,carryIn,carryOut}) => {
    const previous = carryIn ? `上次餘額 ${(carryIn/100).toFixed(2)}，` : "";
    return `第 ${landId} 田入庫 ${creditedQuantity} 株（${previous}留存 ${(carryOut/100).toFixed(2)} 株）`;
  }).join("；");
}
