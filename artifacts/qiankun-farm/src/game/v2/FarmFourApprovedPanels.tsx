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

export function PanelArtwork({ desktop, mobile, pet = false }: { desktop: string; mobile: string; pet?: boolean }) {
  return <picture>
    <source media="(max-width: 767px)" srcSet={verifiedArt + mobile} width={1024} height={1536} />
    <img className="farm-four-background" src={verifiedArt + desktop} alt="" width={pet ? 1448 : 1536} height={pet ? 1086 : 1024} />
  </picture>;
}

const seeds = ["翡翠","幽熒","曜紫","曜金","朱砂","混沌"] as const;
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
        <svg className="farm-four-farmer-outlines" width="0" height="0" aria-hidden="true" focusable="false">
          <defs>
            <clipPath id="farm-four-farmer-desktop-outline" clipPathUnits="objectBoundingBox">
              <path d="M.003 .005 C.09 .001 .14 .001 .203 .018 C.257 .04 .267 .059 .286 .047 C.307 .014 .35 .011 .407 .016 L.637 .014 C.68 .014 .703 .039 .725 .053 C.772 .043 .823 .051 .859 .038 C.898 .025 .94 .035 .965 .052 C.982 .068 .993 .095 .987 .12 C.982 .15 .983 .18 .983 .222 L.983 .679 C.983 .744 .982 .815 .974 .855 C.99 .88 .982 .92 .97 .941 C.955 .958 .93 .966 .901 .959 L.089 .958 C.057 .963 .035 .959 .019 .947 C.006 .93 .013 .897 .024 .882 C.021 .86 .009 .843 .009 .817 L.009 .738 C.019 .7 .026 .678 .024 .644 L.024 .283 C.024 .251 .014 .231 .018 .206 C.03 .179 .029 .156 .026 .132 C.014 .109 .001 .102 .003 .074 Z" />
            </clipPath>
            <clipPath id="farm-four-farmer-mobile-outline" clipPathUnits="objectBoundingBox">
              <path d="M.004 .002 C.063 .002 .128 .003 .19 .021 C.223 .027 .247 .03 .274 .018 C.293 .006 .334 .008 .38 .009 L.686 .008 C.745 .008 .761 .024 .781 .034 C.814 .034 .843 .02 .875 .015 C.912 .009 .948 .01 .969 .028 C.991 .045 .986 .066 .978 .079 C.982 .102 .984 .128 .984 .15 L.982 .797 C.982 .844 .974 .881 .977 .906 C.988 .931 .986 .953 .968 .966 C.95 .98 .923 .987 .897 .98 L.106 .98 C.08 .983 .056 .98 .041 .968 C.027 .956 .03 .936 .043 .914 C.045 .886 .043 .851 .042 .824 L.041 .246 C.028 .229 .009 .213 .011 .189 C.02 .166 .033 .143 .034 .117 C.013 .103 .005 .093 .004 .075 Z" />
            </clipPath>
          </defs>
        </svg>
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
              onClick={() => configure(id, !enabled(id))}>{pending(id) ? "…" : entitled && enabled(id) ? "開" : "關"}</button>
            {failed(id) && <span className="sr-only" role="status">此田設定更新失敗，請重試</span>}
          </div>;
        })}
        {!entitled && <p className="farm-four-mobile-eligibility">儲值滿999水晶獲得</p>}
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
        <PanelArtwork desktop="cultivation.png" mobile="cultivation-mobile.webp" />
        {/* Recompose the existing table bands to make room for an actual price column.
            The original frame, headline and quick-action art remain untouched. */}
        <div className="farm-four-cultivation-band farm-four-cultivation-band-left" aria-hidden="true">
          <div><PanelArtwork desktop="cultivation.png" mobile="cultivation-mobile.webp" /></div>
        </div>
        <div className="farm-four-cultivation-band farm-four-cultivation-band-right" aria-hidden="true">
          <div><PanelArtwork desktop="cultivation.png" mobile="cultivation-mobile.webp" /></div>
        </div>
        <div className="farm-four-price-column" aria-hidden="true" />
        <span className="farm-four-price-heading">種價・金幣</span>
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
            <img className="farm-four-seed" style={artBox(25.14, top, 4.49, 6)} src={verifiedArt + seeds[plot.id] + "種子.png"} alt="" />
            <output className="farm-four-output" aria-label={`${name}種子庫存`} style={artBox(31.48, top, 5.71, 6)}>{count(plot)}</output>
            {packs.map((size,i) => <button key={size} className="farm-four-control" aria-label={`${name} ${size} 包`}
              aria-pressed={n === size} disabled={busy || !plot.unlocked || !seed.purchasable}
              style={artBox(39.07+i*6.24, top, 5.96, 6)} onClick={() => setQuantity(id,size)}><span className="farm-four-mobile-label">{size}包</span></button>)}
            <button className="farm-four-control farm-four-price" aria-label={`${name}購買 ${n} 包，共 ${n*seed.quantity} 顆，${n*seed.price} 金幣`}
              disabled={busy || !plot.unlocked || !seed.purchasable} style={artBox(73.43,top,9.28,6)}
              onClick={() => buy(id,n)} />
            <output className="farm-four-seed-price" aria-label={`${name}種子價格`} style={{ top: top + "%" }}>
              {seed.purchasable ? <>
                <span>單價 <strong>{seed.price}</strong><small>／包</small></span>
                <span>總價 <strong>{n * seed.price}</strong></span>
              </> : <span>不可購買</span>}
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
      </div>
    </DialogContent>
  </Dialog>;
}
