import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { FarmInventoryItemDetail } from "./FarmInventoryItemDetail";
import calibration from "../../../public/images/farm/inventory/grid-calibration.json";
import "./farmInventoryPanel.css";

type Kind = "warehouse" | "treasure-bag";
import type { InventorySlot } from "./warehousePanelInventory";

const base = import.meta.env.BASE_URL + "images/farm/inventory/";
const controls = {
  "warehouse-desktop": [[140,120,333,76],[501,120,336,76],[864,120,334,76],[1225,120,334,76],[1555,18,90,80],[625,731,71,65],[974,731,72,65]],
  "warehouse-mobile": [[50,164,224,94],[286,164,221,94],[517,164,224,94],[751,164,222,94],[897,18,99,100],[257,1204,91,88],[678,1204,87,88]],
  "treasure-bag-desktop": [[187,149,285,74],[486,149,279,74],[779,149,279,74],[1071,149,284,74],[1414,34,84,84],[588,785,70,68],[878,785,70,68]],
  "treasure-bag-mobile": [[72,190,214,92],[297,190,213,92],[519,190,212,92],[741,190,212,92],[853,31,104,92],[319,1207,81,80],[625,1207,81,80]],
};

const adSlots = {
  "warehouse-desktop": [[98,803,720,99],[854,803,720,99]],
  "warehouse-mobile": [[53,1315,918,166]],
  "treasure-bag-desktop": [[75,874,683,102],[777,874,683,102]],
  "treasure-bag-mobile": [[81,1308,862,160]],
};

export function FarmInventoryPanel({ kind, items, unavailable, onClose, canUse, onUse, placement, chestTab }: {
  kind: Kind;
  items: readonly InventorySlot[];
  unavailable: boolean;
  onClose: () => void;
  canUse?: (item: InventorySlot) => boolean;
  onUse?: (item: InventorySlot) => void;
  chestTab?: ReactNode;
  placement?: { label: string; empty: string; pending: boolean; notice: string };
}) {
  const [mobile, setMobile] = useState(() => matchMedia("(max-width: 767px)").matches);
  const [category, setCategory] = useState("全部");
  const [page, setPage] = useState(0);
  const [preview, setPreview] = useState<{ itemId: string; anchor: HTMLButtonElement; mode: "hover" | "focus" | "touch" } | null>(null);
  const detail = items.find(item => item.id === preview?.itemId);
  const detailDomId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const hold = useRef<{ timer: ReturnType<typeof setTimeout>; x: number; y: number } | null>(null);
  const suppressUse = useRef(false);

  function stopHold(suppressClick = false) {
    if (hold.current) {
      clearTimeout(hold.current.timer);
      hold.current = null;
      if (suppressClick) suppressUse.current = true;
    }
  }
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  useEffect(() => {
    const query = matchMedia("(max-width: 767px)");
    const change = () => { stopHold(true); setMobile(query.matches); setPage(0); setPreview(null); };
    query.addEventListener("change", change);
    return () => { query.removeEventListener("change", change); stopHold(); };
  }, []);
  const key = `${kind}-${mobile ? "mobile" : "desktop"}` as keyof typeof controls;
  const {size: [w,h], x, y} = calibration.layouts[key];
  const box = ([left,top,width,height]: number[]) => ({
    left: `${left / w * 100}%`, top: `${top / h * 100}%`,
    width: `${width / w * 100}%`, height: `${height / h * 100}%`,
  });
  const showChestTab = kind === "treasure-bag" && !placement && category === "寶箱" && chestTab != null;
  const columns = x.length - 1;
  const capacity = columns * (y.length - 1);
  const selected = items.filter(item => item.quantity > 0 && (category === "全部" || category === item.category));
  const last = Math.max(0, Math.ceil(selected.length / capacity) - 1);
  const current = Math.min(page, last);
  const tabs = kind === "warehouse" ? ["全部","種子","作物","材料"] : ["全部","洞府","道具","寶箱"];
  const contents = <dialog ref={dialog} className={`farm-art-inventory${placement ? " farm-decor-bag" : ""}`} aria-label={kind === "warehouse" ? "乾坤倉庫" : "乾坤寶囊"}
    onPointerDownCapture={event => {
      const target = event.target;
      if (preview?.mode === "touch" &&
          (!(target instanceof Element) || !target.closest(".farm-inventory-detail-card"))) {
        // The dismissal itself must not become an underlying item's Use tap.
        stopHold();
        suppressUse.current = true;
        setPreview(null);
        event.preventDefault();
        event.stopPropagation();
      }
    }}
    onPointerDown={event => {
      const target = event.target;
      if (!(target instanceof Element) || !target.closest(".farm-inventory-item, .farm-inventory-detail-card")) {
        stopHold();
        suppressUse.current = false;
        setPreview(null);
      }
    }}
    onClickCapture={event => {
      if (!suppressUse.current) return;
      suppressUse.current = false;
      event.preventDefault();
      event.stopPropagation();
    }}
    onKeyDown={event => {
      if (event.key === "Escape" && detail) {
        event.preventDefault();
        event.stopPropagation();
        setPreview(null);
      } else if (event.key === "Enter" || event.key === " ") {
        suppressUse.current = false;
      }
    }}
    onCancel={event => {event.preventDefault(); if (detail) setPreview(null); else onClose();}}
    style={{width: `min(calc(100vw - 12px), calc((100dvh - 12px) * ${w / h}), ${w}px)`, aspectRatio: `${w} / ${h}`}}>
    <img className="farm-inventory-art" src={base + key + ".png"} alt="" draggable={false} />
    {tabs.map((name,i) => <button key={name} type="button" className="farm-inventory-hotspot" aria-label={name} aria-pressed={category === name} style={box(controls[key][i])}
      onClick={() => {setCategory(name); setPage(0); setPreview(null);}}>
      {kind === "treasure-bag" && i === 1 && <span aria-hidden="true" style={{position:"absolute", inset:"12% 12%", display:"grid", placeItems:"center", borderRadius:"12%", color:"#f8e5a3", background:"radial-gradient(ellipse at center, #13091d 0 64%, #180b24e8 74%, transparent 100%)", fontFamily:"Noto Sans TC, Microsoft JhengHei, sans-serif", fontSize:mobile ? "5.1cqw" : "3.1cqw", fontWeight:750, textShadow:"0 .07em .08em #000", lineHeight:1, whiteSpace:"nowrap"}}>{name}</span>}
    </button>)}
    {placement && <span className="farm-decor-bag-target" role="status" style={(() => {
      const bottom = controls[key][0][1] + controls[key][0][3];
      return { top: `${bottom / h * 100 + .34}%`, height: `${(y[0] - bottom) / h * 100 - .48}%` };
    })()}>{placement.pending ? "正在保存陳設…" : placement.label}</span>}
    <button type="button" autoFocus aria-label="關閉" disabled={placement?.pending} className="farm-inventory-hotspot" style={box(controls[key][4])} onClick={onClose} />
    {!showChestTab && [-1,1].map((direction,i) => <button key={direction} type="button" aria-label={i ? "下一頁" : "上一頁"} className="farm-inventory-hotspot" style={box(controls[key][5+i])}
      disabled={i ? current === last : current === 0} onClick={() => {setPage(current + direction); setPreview(null);}} />)}
    {!showChestTab && selected.slice(current * capacity, (current + 1) * capacity).map((item,i) => {
      const row = Math.floor(i / columns), col = i % columns;
      const quantity = String(item.quantity);
      const quantityWidth = (x[col + 1] - x[col]) / w * 100;
      return <button key={item.id} type="button" className="farm-inventory-hotspot farm-inventory-item" aria-label={`${item.name}，持有 ${item.quantity}`}
        style={box([x[col],y[row],x[col+1]-x[col],y[row+1]-y[row]])}
        aria-describedby={detail?.id === item.id ? detailDomId : undefined}
        onMouseEnter={event => {if (!mobile) setPreview({itemId:item.id, anchor:event.currentTarget, mode:"hover"});}}
        onMouseLeave={() => setPreview(p => p?.itemId === item.id && p.mode === "hover" ? null : p)}
        onFocus={event => {
          if (event.currentTarget.matches(":focus-visible")) setPreview({itemId:item.id, anchor:event.currentTarget, mode:"focus"});
        }}
        onBlur={() => setPreview(p => p?.itemId === item.id && p.mode === "focus" ? null : p)}
        onContextMenu={event => event.preventDefault()}
        onPointerDown={event => {
          stopHold();
          suppressUse.current = false;
          if (!mobile && event.pointerType !== "touch" && event.pointerType !== "pen") return;
          setPreview(null);
          if (!event.isPrimary && event.isPrimary !== undefined) return;
          const anchor = event.currentTarget;
          hold.current = {
            x:event.clientX, y:event.clientY,
            timer:setTimeout(() => {
              hold.current = null;
              suppressUse.current = true;
              setPreview({itemId:item.id, anchor, mode:"touch"});
            }, 450),
          };
        }}
        onPointerMove={event => {
          const start = hold.current;
          if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 10) stopHold(true);
        }}
        onPointerLeave={() => stopHold(true)}
        onPointerUp={() => stopHold()}
        onPointerCancel={() => stopHold(true)}
        onClick={() => {
          if (onUse && canUse?.(item)) { stopHold(); onUse(item); }
        }}>
        {item.icon ? <img src={item.icon} alt="" draggable={false} /> : <span aria-hidden="true">{item.symbol}</span>}
        {placement && !item.detail?.embeddedLabel && <span className="farm-decor-bag-name" aria-hidden="true">{item.name}</span>}
        <strong style={{fontSize: `min(1em, ${quantityWidth * 0.8 / quantity.length}cqw)`}}>{quantity}</strong>
      </button>;
    })}
    {showChestTab && <div className="farm-chest-tab-slot" style={box([x[0], y[0], x.at(-1)! - x[0], y.at(-1)! - y[0]])}>{chestTab}</div>}
    {adSlots[key].map((rect, index) => <div key={index} aria-hidden="true"
      data-farm-ad-placement={"farm-v2-" + key + "-" + (index + 1)}
      className="farm-inventory-ad-slot" style={box(rect)} />)}
    {placement && (!items.length || placement.notice) && <div className="farm-decor-bag-message" role={placement.notice ? "alert" : "status"}>
      {placement.notice || placement.empty}
    </div>}
    {unavailable && <span className="farm-inventory-status" role="status">部分庫存暫無法確認</span>}
    {detail && preview && <FarmInventoryItemDetail item={detail} id={detailDomId} touch={preview.mode === "touch"} anchor={preview.anchor} />}
  </dialog>;
  // Native modal must sit outside the scene siblings the cave deliberately hides.
  return placement ? createPortal(contents, document.body) : contents;
}
