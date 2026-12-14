import { useLayoutEffect, useRef } from "react";
import { placeInventoryDetail } from "./farmInventoryDetailPlacement";
import type { InventorySlot } from "./warehousePanelInventory";
import "./farmInventoryItemDetail.css";

export function FarmInventoryItemDetail({ item, id, touch, anchor, decorative = false }: {
  item: InventorySlot;
  id: string;
  touch: boolean;
  anchor: HTMLElement;
  decorative?: boolean;
}) {
  const card = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const element = card.current;
    const layer = element?.parentElement;
    if (!element || !layer) return;
    const place = () => {
      const rect = layer.getBoundingClientRect();
      const target = anchor.getBoundingClientRect();
      if (!rect.width || !rect.height || !target.width || !target.height) return;
      const sx = layer.offsetWidth ? rect.width / layer.offsetWidth : 1;
      const sy = layer.offsetHeight ? rect.height / layer.offsetHeight : 1;
      const ox = rect.left + layer.clientLeft * sx, oy = rect.top + layer.clientTop * sy;
      // A cave may be scrolled or framed: fit both its visible area and the viewport.
      const left = Math.max(0, ox), top = Math.max(0, oy);
      const right = Math.min(window.innerWidth, ox + (layer.clientWidth ? layer.clientWidth * sx : rect.width));
      const bottom = Math.min(window.innerHeight, oy + (layer.clientHeight ? layer.clientHeight * sy : rect.height));
      const bounds = { left, top, right, bottom, width: right - left, height: bottom - top };
      delete element.dataset.compactPreview;
      element.style.maxWidth = Math.max(0, bounds.width - 16) / sx + "px";
      const occupied = [...layer.querySelectorAll<HTMLElement>(".farm-inventory-item, [data-cave-decor-occupied=true]")]
        .filter(slot => slot !== anchor)
        .map(slot => slot.getBoundingClientRect());
      let placement = placeInventoryDetail(target, element.getBoundingClientRect(), bounds, occupied);
      if (!placement) {
        element.dataset.compactPreview = "true";
        placement = placeInventoryDetail(target, element.getBoundingClientRect(), bounds, occupied);
      }
      if (!placement) {
        // Never hide the item behind a centred fallback if the viewport is too small.
        element.style.visibility = "hidden";
        delete element.dataset.side;
        return;
      }
      element.style.left = (placement.x - ox) / sx + layer.scrollLeft + "px";
      element.style.top = (placement.y - oy) / sy + layer.scrollTop + "px";
      element.style.visibility = "visible";
      element.dataset.side = placement.side;
    };
    place();
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(place) : null;
    observer?.observe(layer);
    observer?.observe(anchor);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [anchor, item, decorative]);
  const embeddedLabel = !decorative && item.detail?.embeddedLabel && Boolean(item.detail?.image || item.icon);
  const facts = [
    { label: "用途與效果", value: item.description },
    { label: "使用條件與方式", value: item.detail?.use },
    { label: "取得方式", value: item.detail?.source },
    { label: "使用限制", value: item.detail?.limit },
  ].filter(({ value }) => value);

  return <section ref={card} id={id} data-decorative={decorative || undefined} role="tooltip" className="farm-inventory-detail-card"
    data-touch-preview={touch ? "true" : undefined}>
    <h2 className={embeddedLabel ? "sr-only" : undefined}>{item.name}</h2>
    <div className="farm-inventory-detail-body">
      {!decorative && <figure className="farm-inventory-detail-visual">
        {item.detail?.image || item.icon ? <img src={item.detail?.image ?? item.icon} alt={item.name} draggable={false} />
          : <span aria-hidden="true" className="farm-inventory-detail-symbol">{item.symbol ?? "✦"}</span>}
        <figcaption>持有 <strong>{item.quantity.toLocaleString("zh-TW")}</strong></figcaption>
      </figure>}
      <div className="farm-inventory-detail-info">
        <p className="farm-inventory-detail-class">{item.category}{!embeddedLabel && item.detail?.grade && ` · ${item.detail.grade}`}</p>
        <dl>
          {facts.map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
        </dl>
      </div>
    </div>
  </section>;
}
