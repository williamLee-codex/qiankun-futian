import type { FarmInboxHref } from "./farmInboxHref";
import type { FarmOrdinaryChaosDelivery } from "./farmOrdinaryChaosDelivery";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { FARM_V2_LANDS } from "./canonicalLandData";
import { type FarmV2QuickAction, FARM_V2_QUICK_ACTION_GATES } from "./farmV2QuickActionPlan";
import { getSeedPack } from "./canonicalEconomyData";
import type { FarmLandId } from "./canonicalLandData";
import type { Plot } from "../types";
import "./farmFourApprovedPanels.css";

export const verifiedArt = `${import.meta.env.BASE_URL ?? "/"}images/farm/four-approved/`;
export const artBox = (x: number, y: number, w: number, h: number): CSSProperties =>
  ({ left: x + "%", top: y + "%", width: w + "%", height: h + "%" });

export function PanelArtwork({ desktop, mobile, pet = false }: { desktop: string; mobile: string; pet?: boolean }) {
  return <picture>
    <source media="(max-width: 767px)" srcSet={verifiedArt + mobile} width={1024} height={1536} />
    <img className="farm-four-background" src={verifiedArt + desktop} alt="" width={pet ? 1448 : 1536} height={pet ? 1086 : 1024} />
  </picture>;
}

const cultivationSeedArtwork = [5, 2, 4, 1, 3, 6] as const;
const packs = [1, 10, 100] as const;
const actions = Object.keys(FARM_V2_QUICK_ACTION_GATES) as FarmV2QuickAction[];

type Common = { open: boolean; close: () => void; busy: boolean; plots: Plot[] };
export function FarmerArtPanel({ open, close, busy, plots, entitled, enabled, pending, failed, configure }: Common & {
  entitled: boolean; pending: (id: number) => boolean; failed: (id: number) => boolean; enabled: (id: number) => boolean; configure: (id: number, enabled: boolean) => void;
}) {
  return <Dialog open={open} onOpenChange={value => { if (!value) close(); }}>
    <DialogContent className="farm-four-dialog [&>button.absolute]:hidden" aria-describedby={undefined}>
      <DialogTitle className="sr-only">專屬農夫・各田自動耕作</DialogTitle>
      <div className="farm-four-stage farm-four-farmer-stage">
        <PanelArtwork desktop="farmer.png" mobile="farmer-mobile.png" />
        <button className="farm-four-control" style={artBox(89.8,8.0,6.8,8.9)} aria-label="關閉農夫面板" onClick={close} />
        {plots.map(plot => {
          const id = plot.id + 1;
          const top = 28.15 + plot.id * 8.39;
          return <div key={id} className="farm-four-farmer-row" style={{ "--mobile-row": plot.id } as CSSProperties}>
            <span className="farm-four-mobile-label">{FARM_V2_LANDS[plot.id]?.landName ?? plot.name}</span>
            <button className="farm-four-control farm-four-toggle" type="button" role="switch"
              aria-label={`${FARM_V2_LANDS[plot.id]?.landName ?? plot.name}自動耕作`}
              aria-checked={entitled && enabled(id)} disabled={busy || !entitled || pending(id)} aria-busy={pending(id)}
              title={failed(id) ? "更新失敗，請重試" : undefined}
              style={artBox(83.12, top, 6.65, 4.75)}
              onClick={() => configure(id, !enabled(id))}><span>{pending(id) ? "…" : entitled && enabled(id) ? "開" : "關"}</span></button>
            {failed(id) && <span className="sr-only" role="status">此田設定更新失敗，請重試</span>}
          </div>;
        })}
        {!entitled && <p className="farm-four-mobile-eligibility">儲值滿999水晶獲得</p>}
      </div>
    </DialogContent>
  </Dialog>;
}

export function CultivationArtPanel({open, close, busy, plots, count, quantity, setQuantity, buy, sow, manage, quick, labels, chaosPending, claimChaos, onSeedRecovery, farmerReceipt, ordinaryChaosDelivery = "legacy", sharedInboxHref}: Common & {
  count: (plot: Plot) => number; quantity: (id: number) => number; setQuantity: (id: number, n: number) => void;
  buy: (id: number, n: number) => void; sow: (id: number) => void; manage: (id: number) => void; quick: (action: FarmV2QuickAction) => void;
  labels: Record<FarmV2QuickAction, string>;
  chaosPending: number; claimChaos: () => void; onSeedRecovery?: () => void; farmerReceipt?: string | null;
  ordinaryChaosDelivery?: FarmOrdinaryChaosDelivery; sharedInboxHref?: FarmInboxHref;
}) {
  const [readingFarmerReceipt, setReadingFarmerReceipt] = useState(false);
  const receiptEntry = useRef<HTMLButtonElement>(null);
  const receiptBack = useRef<HTMLButtonElement>(null);
  const returnToReceiptEntry = useRef(false);
  const showFarmerReceipt = readingFarmerReceipt && !!farmerReceipt;
  useEffect(() => { if (!open) setReadingFarmerReceipt(false); }, [open]);
  useLayoutEffect(() => {
    if (showFarmerReceipt) receiptBack.current?.focus({preventScroll:true});
    else if (returnToReceiptEntry.current) {
      returnToReceiptEntry.current = false;
      receiptEntry.current?.focus({preventScroll:true});
    }
  }, [showFarmerReceipt]);
  function backToCultivation() {
    returnToReceiptEntry.current = true;
    setReadingFarmerReceipt(false);
  }
  const ordinaryChaosInbox = ordinaryChaosDelivery !== "legacy";
  const ordinaryChaosLabel = ordinaryChaosDelivery === "inbox" ? "每72小時寄信"
    : ordinaryChaosDelivery === "paused" ? "寄信暫停"
    : ordinaryChaosDelivery === "unavailable" ? "寄信狀態未確認" : "每 72 小時可領";
  return <Dialog open={open} onOpenChange={value => { if (!value) close(); }}>
    <DialogContent className={showFarmerReceipt ? "farm-four-dialog farm-four-farmer-receipt [&>button.absolute]:hidden" : "farm-four-dialog [&>button.absolute]:hidden"}
      aria-describedby={undefined}
      onEscapeKeyDown={event => { if (showFarmerReceipt) { event.preventDefault(); backToCultivation(); } }}>
      {showFarmerReceipt ? <section className="farm-four-farmer-receipt-card">
        <DialogTitle>農夫收成明細</DialogTitle>
        <p>括號內的小數保留到下次收成。</p>
        <ul>{(farmerReceipt ?? "").split("；").map((line,index) => <li key={index}>{line}</li>)}</ul>
        <button ref={receiptBack} type="button" onClick={backToCultivation}>返回耕作</button>
      </section> : <>
      <DialogTitle className="sr-only">福田耕作</DialogTitle>
      <div className="farm-four-stage farm-four-cultivation-stage">
        <PanelArtwork desktop="cultivation.png" mobile="cultivation-mobile.webp" />
        {/* Recompose the existing table bands to make room for an actual price column.
            The original frame, headline and quick-action art remain untouched. */}
        <div className="farm-four-cultivation-band farm-four-cultivation-band-left" aria-hidden="true">
          <div><PanelArtwork desktop="cultivation.png" mobile="cultivation-mobile.webp" /></div>
        </div>
        <div className="farm-four-cultivation-band farm-four-cultivation-band-right" aria-hidden="true">
          <div><PanelArtwork desktop="cultivation.png" mobile="cultivation-mobile.webp" /></div>
        </div>
        <div className="farm-four-cultivation-band farm-four-price-column" aria-hidden="true">
          <svg className="farm-four-price-art-desktop" viewBox="1062 0 17 1024" preserveAspectRatio="none">
            <image href={verifiedArt + "cultivation.png"} width="1536" height="1024" />
          </svg>
          <svg className="farm-four-price-art-mobile" viewBox="708 0 8 1536" preserveAspectRatio="none">
            <image href={verifiedArt + "cultivation-mobile.webp"} width="1024" height="1536" />
          </svg>
        </div>
        <span className="farm-four-price-heading">種價（金幣）</span>
        <button className="farm-four-control" style={artBox(90,3,7,10)} aria-label="關閉耕作面板" onClick={close} />
        {plots.map(plot => {
          const id = plot.id + 1;
          const name = FARM_V2_LANDS[plot.id]?.landName ?? plot.name;
          const seed = getSeedPack(id as FarmLandId);
          const n = quantity(id);
          const top = 21.15 + plot.id * 9.19;
          return <div key={id} className="farm-four-cultivation-row" style={{ "--mobile-row": plot.id } as CSSProperties} role="group" aria-label={name}>
            <button type="button" className="farm-four-control farm-four-land-entry"
              style={artBox(7.82,top,16.32,6)} aria-label={`管理${name}`} disabled={busy} onClick={() => manage(id)}>
              <span className="farm-four-mobile-label">{name}</span>
            </button>
            <span className="farm-four-seed" style={artBox(25.14, top - .25, 4.49, 7.2)}>
              <img src={`${import.meta.env.BASE_URL ?? "/"}images/farm/items/seeds/seed-${cultivationSeedArtwork[plot.id]}.png`} alt={FARM_V2_LANDS[plot.id]?.seedName ?? ""} />
            </span>
            <output className="farm-four-output" aria-label={`${name}種子庫存`} style={artBox(31.48, top, 5.71, 6)}>{count(plot)}</output>
            {seed.purchasable ? packs.map((size,i) => <button key={size} className="farm-four-control farm-four-pack" aria-label={`${name} ${size} 包`}
              aria-pressed={n === size} disabled={busy || !plot.unlocked || !seed.purchasable}
              style={artBox(39.07+i*6.24, top, 5.96, 6)} onClick={() => setQuantity(id,size)}><span className="farm-four-mobile-label">{size}包</span></button>) : <span className="farm-four-chaos-rule">{ordinaryChaosLabel}</span>}
            {seed.purchasable ? <button className="farm-four-control farm-four-price" aria-label={`${name}購買 ${n} 包，共 ${n*seed.quantity} 顆，${n*seed.price} 金幣`}
              disabled={busy || !plot.unlocked || !seed.purchasable} style={artBox(73.43,top,9.28,6)}
              onClick={() => buy(id,n)} /> : ordinaryChaosInbox ? (sharedInboxHref && <a href={sharedInboxHref} target="_top" aria-disabled={!plot.unlocked || undefined}
              className="farm-four-control farm-four-price farm-four-chaos-claim"
              aria-label="查看站內信領取混沌種子"
              style={artBox(73.43,top,9.28,6)} onClick={event => { if (!plot.unlocked) event.preventDefault(); }}><span>信箱</span></a>)
              : <button className="farm-four-control farm-four-price farm-four-chaos-claim"
              type="button" aria-label="領取混沌種子" disabled={busy || !plot.unlocked || chaosPending === 0}
              style={artBox(73.43,top,9.28,6)} onClick={claimChaos}><span>領取</span></button>}
            <output className="farm-four-seed-price" aria-label={`${name}種子價格`} style={{ top: top + "%" }}>
              {seed.purchasable ? <>
                <span className="farm-four-price-unit">單價 <strong>{seed.price}</strong><small>／包</small></span>
                <span className="farm-four-price-total">總價 <strong>{n * seed.price}</strong></span>
              </> : ordinaryChaosInbox ? (sharedInboxHref ? <span>站內信<br/>領取</span> : <span>請到主站站內信領取</span>) : <span>待領 <strong>{chaosPending}</strong> 顆</span>}
            </output>
            <button className="farm-four-control farm-four-sow" aria-label={`${name}播種`}
              disabled={busy || !plot.unlocked || plot.state !== "empty" || count(plot) < plot.maxSeeds}
              style={artBox(84.03,top,8.93,6)} onClick={() => sow(id)}><span className="farm-four-mobile-label">播種</span></button>
          </div>;
        })}
        <div className="farm-four-quick-row">{actions.map((action,i) => <button key={action} className="farm-four-control" aria-label={labels[action]}
          style={artBox(11.4+i*19.5,80.4,18.8,9)}
          disabled={busy || !plots.some(plot => plot.id+1===FARM_V2_QUICK_ACTION_GATES[action] && plot.unlocked)}
          onClick={() => quick(action)}><span className="farm-four-mobile-label">{labels[action]}</span></button>)}</div>
        <div className="farm-four-cultivation-footer">
          {sharedInboxHref && <a className="farm-four-recover-seeds" href={sharedInboxHref} target="_top">站內信</a>}
          {farmerReceipt && <button ref={receiptEntry} className="farm-four-recover-seeds" type="button"
            onClick={() => setReadingFarmerReceipt(true)}>農夫收成明細</button>}
          {onSeedRecovery && <button className="farm-four-recover-seeds" type="button" disabled={busy} onClick={onSeedRecovery}>查核未完成買種子</button>}
        </div>
      </div>
      </>}
    </DialogContent>
  </Dialog>;
}
