import type {HarvestCarry} from "./farmHarvestCarry";

export function formatHarvestCarry(receipt: HarvestCarry): string {
  const {landId, creditedQuantity, carryIn, carryOut} = receipt;
  const previous = carryIn ? "上次餘額 " + (carryIn / 100).toFixed(2) + "，" : "";
  return "第 " + landId + " 田入庫 " + creditedQuantity + " 株（" + previous +
    "留存 " + (carryOut / 100).toFixed(2) + " 株）";
}
