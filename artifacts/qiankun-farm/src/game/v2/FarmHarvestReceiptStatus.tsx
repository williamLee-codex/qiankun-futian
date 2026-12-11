import { formatFarmHarvestReceipt, type FarmHarvestReceipt } from "./farmHarvestReceipts";
import "./farmHarvestReceiptStatus.css";

export function FarmHarvestReceiptStatus({ receipts }: { receipts: readonly FarmHarvestReceipt[] }) {
  if (!receipts.length) return null;
  const batch = receipts.length > 1;
  return <section className="farm-v2-receipt-status" data-batch={batch || undefined} role="status" aria-label="福田收成入庫" aria-live="polite" aria-atomic="true">
    {receipts.map(receipt => {
      const { title, detail } = formatFarmHarvestReceipt(receipt);
      const units = (n: number) => (n / 100).toFixed(2);
      const compact = [
        receipt.carryIn ? `承接 ${units(receipt.carryIn)}` : null,
        receipt.carryOut ? `留存 ${units(receipt.carryOut)} 株` : null,
      ].filter(Boolean).join("，");
      return <div key={receipt.landId}><strong>{title}</strong><span>{batch ? compact || "無小數留存" : detail}</span></div>;
    })}
    {batch && receipts.some(receipt => receipt.carryOut > 0) && <p>留存小數，下次在同一田收成時併入。</p>}
  </section>;
}
