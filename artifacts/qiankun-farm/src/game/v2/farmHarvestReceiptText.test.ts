import { expect, it } from 'vitest';
import { describeFarmHarvestReceipts } from './farmHarvestReceiptText';
const receipt = {landId:1,cropHundredths:1848,carryIn:96,carryOut:44,creditedQuantity:19};
it("explains the credited integer, previous fraction and remainder of the confirmed land", () => {
  expect(describeFarmHarvestReceipts(receipt,[1]))
    .toBe("第 1 田入庫 19 株（上次餘額 0.96，留存 0.44 株）");
  expect(describeFarmHarvestReceipts({...receipt,carryIn:0,carryOut:48,creditedQuantity:18},[1]))
    .toBe("第 1 田入庫 18 株（留存 0.48 株）");
  expect(describeFarmHarvestReceipts([receipt,{...receipt,landId:4}],[1,4])).toContain("；第 4 田入庫");
});
it("omits old replies, malformed quantities, duplicate receipts and unconfirmed fields", () => {
  expect(describeFarmHarvestReceipts(undefined,[1])).toBeNull();
  expect(describeFarmHarvestReceipts(receipt,[2])).toBeNull();
  expect(describeFarmHarvestReceipts(receipt,[1,2])).toContain("19 株");
  expect(describeFarmHarvestReceipts([receipt,receipt],[1])).toBeNull();
  expect(describeFarmHarvestReceipts({...receipt,carryOut:45},[1])).toBeNull();
  expect(describeFarmHarvestReceipts({...receipt,creditedQuantity:1e40},[1])).toBeNull();
});
