import type { InventorySlot } from "./warehousePanelInventory";
import "./farmInventoryItemDetail.css";

export function FarmInventoryItemDetail({ item, id, touch }: {
  item: InventorySlot;
  id: string;
  touch: boolean;
}) {
  const facts = [
    { label: "用途與效果", value: item.description },
    { label: "使用條件與方式", value: item.detail?.use },
    { label: "取得方式", value: item.detail?.source },
    { label: "使用限制", value: item.detail?.limit },
  ].filter(({ value }) => value);

  return <section id={id} role="tooltip" className="farm-inventory-detail-card"
    data-touch-preview={touch ? "true" : undefined}>
    <h2>{item.name}</h2>
    <div className="farm-inventory-detail-body">
      <figure className="farm-inventory-detail-visual">
        {item.detail?.image || item.icon ? <img src={item.detail?.image ?? item.icon} alt={item.name} draggable={false} />
          : <span aria-hidden="true" className="farm-inventory-detail-symbol">{item.symbol ?? "✦"}</span>}
        <figcaption>持有 <strong>{item.quantity.toLocaleString("zh-TW")}</strong></figcaption>
      </figure>
      <div className="farm-inventory-detail-info">
        <p className="farm-inventory-detail-class">{item.category}{item.detail?.grade && ` · ${item.detail.grade}`}</p>
        <dl>
          {facts.map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
        </dl>
      </div>
    </div>
  </section>;
}
