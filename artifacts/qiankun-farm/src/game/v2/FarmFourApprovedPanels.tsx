import type { CSSProperties } from "react";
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

const seeds = ["翡翠","幽熒","曜紫","曜金","朱砂","混沌"] as const;
const packs = [1, 10, 100] as const;
const actions = Object.keys(FARM_V2_QUICK_ACTION_GATES) as FarmV2QuickAction[];

type Common = { open: boolean; close: () => void; busy: boolean; plots: Plot[] };
export function FarmerArtPanel({ open, close, busy, plots, entitled, enabled, configure }: Common & {
  entitled: boolean; enabled: (id: number) => boolean; configure: (id: number, enabled: boolean) => void;
}) {
  return <Dialog open={open} onOpenChange={value => { if (!value) close(); }}>
    <DialogContent className="farm-four-dialog [&>button.absolute]:hidden" aria-describedby={undefined}>
      <DialogTitle className="sr-only">專屬農夫・各田自動耕作</DialogTitle>
      <div className="farm-four-stage farm-four-farmer-stage">
        <img className="farm-four-background" src={verifiedArt + "farmer.png"} alt="" width={1536} height={1024} />
        <button className="farm-four-control" style={artBox(89,7,7,10)} aria-label="關閉農夫面板" onClick={close} />
        {plots.map(plot => {
          const id = plot.id + 1;
          const top = 27.5 + plot.id * 8.4;
          return <div key={id} className="farm-four-farmer-row">
            <span className="farm-four-mobile-label">{FARM_V2_LANDS[plot.id]?.landName ?? plot.name}</span>
            <span className="farm-four-farmer-condition" style={artBox(66.5, top + 3, 15.5, 3.7)}>
              {!entitled && "儲值滿999水晶獲得"}
            </span>
            <button className="farm-four-control farm-four-toggle" type="button" role="switch"
              aria-label={`${FARM_V2_LANDS[plot.id]?.landName ?? plot.name}自動耕作`}
              aria-checked={entitled && enabled(id)} disabled={busy || !entitled}
              style={artBox(82.4, top, 8, 6)}
              onClick={() => configure(id, !enabled(id))}>{entitled && enabled(id) ? "開" : "關"}</button>
          </div>;
        })}
      </div>
    </DialogContent>
  </Dialog>;
}

export function CultivationArtPanel({open, close, busy, plots, count, quantity, setQuantity, buy, sow, manage, quick, labels}: Common & {
  count: (plot: Plot) => number; quantity: (id: number) => number; setQuantity: (id: number, n: number) => void;
  buy: (id: number, n: number) => void; sow: (id: number) => void; manage: (id: number) => void; quick: (action: FarmV2QuickAction) => void;
  labels: Record<FarmV2QuickAction, string>;
}) {
  return <Dialog open={open} onOpenChange={value => { if (!value) close(); }}>
    <DialogContent className="farm-four-dialog [&>button.absolute]:hidden" aria-describedby={undefined}>
      <DialogTitle className="sr-only">福田耕作</DialogTitle>
      <div className="farm-four-stage farm-four-cultivation-stage">
        <img className="farm-four-background" src={verifiedArt + "cultivation.png"} alt="" width={1536} height={1024} />
        <button className="farm-four-control" style={artBox(90,3,7,10)} aria-label="關閉耕作面板" onClick={close} />
        {plots.map(plot => {
          const id = plot.id + 1;
          const name = FARM_V2_LANDS[plot.id]?.landName ?? plot.name;
          const seed = getSeedPack(id as FarmLandId);
          const n = quantity(id);
          const top = 21.15 + plot.id * 9.19;
          return <div key={id} className="farm-four-cultivation-row" role="group" aria-label={name}>
            <button type="button" className="farm-four-control farm-four-land-entry"
              style={artBox(8,top,20,6)} aria-label={`管理${name}`} disabled={busy} onClick={() => manage(id)}>
              <span className="farm-four-mobile-label">{name}</span>
            </button>
            <img className="farm-four-seed" style={artBox(29.2, top, 5.5, 6)} src={verifiedArt + seeds[plot.id] + "種子.png"} alt="" />
            <output className="farm-four-output" aria-label={`${name}種子庫存`} style={artBox(37, top, 7, 6)}>{count(plot)}</output>
            {packs.map((size,i) => <button key={size} className="farm-four-control" aria-label={`${name} ${size} 包`}
              aria-pressed={n === size} disabled={busy || !plot.unlocked || !seed.purchasable}
              style={artBox(46.3+i*7.65, top, 7.3, 6)} onClick={() => setQuantity(id,size)}><span className="farm-four-mobile-label">{size}包</span></button>)}
            <button className="farm-four-control farm-four-price" aria-label={`${name}購買 ${n} 包，共 ${n*seed.quantity} 顆，${n*seed.price} 金幣`}
              disabled={busy || !plot.unlocked || !seed.purchasable} style={artBox(70.55,top,10.5,6)}
              onClick={() => buy(id,n)}>{seed.purchasable ? `${n*seed.price} 金幣` : "不可購買"}</button>
            <button className="farm-four-control" aria-label={`${name}播種`}
              disabled={busy || !plot.unlocked || plot.state !== "empty" || count(plot) < plot.maxSeeds}
              style={artBox(82.55,top,10.1,6)} onClick={() => sow(id)}><span className="farm-four-mobile-label">播種</span></button>
          </div>;
        })}
        <div className="farm-four-quick-row">{actions.map((action,i) => <button key={action} className="farm-four-control" aria-label={labels[action]}
          style={artBox(11.4+i*19.5,80.4,18.8,9)}
          disabled={busy || !plots.some(plot => plot.id+1===FARM_V2_QUICK_ACTION_GATES[action] && plot.unlocked)}
          onClick={() => quick(action)}><span className="farm-four-mobile-label">{labels[action]}</span></button>)}</div>
      </div>
    </DialogContent>
  </Dialog>;
}
