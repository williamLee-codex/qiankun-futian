import { type Ref } from "react";
import { Content as AwardViewerContent } from "@radix-ui/react-dialog";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogOverlay, DialogPortal, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { FARM_V2_LANDS } from "./canonicalLandData";
import { POT_GRADES } from "./potRuntime";
import { CAVE_LIGHT_LABELS, type CaveLingyunSnapshot } from "./caveLingyunSnapshot";
import { caveDecorSlotName } from "./caveDecorPlacement";
import "./farmCaveLingyunPanel.css";

function CaveLightLabel({ tier }: { tier: CaveLingyunSnapshot["lightTier"] }) {
  const label = CAVE_LIGHT_LABELS[tier];
  // The approved font subset lacks Number Forms on some devices.
  const visual = label.replace(/[ⅠⅡⅢⅣⅤ]/g, (glyph) =>
    ["I", "II", "III", "IV", "V"]["ⅠⅡⅢⅣⅤ".indexOf(glyph)] ?? glyph
  );
  return visual === label ? label : <>
    <span className="sr-only">{label}</span><span aria-hidden="true">{visual}</span>
  </>;
}

export function FarmCaveDisplayBrowser(props: {
  snapshot: CaveLingyunSnapshot | null;
  selection: number;
  decorName?: string;
  decorArt?: {path:string;grade?:string;embeddedLabel?:true};
  onLinlangOpen?: (anchor: HTMLButtonElement)=>void;
  busy: boolean;
  contributionRef: Ref<HTMLButtonElement>;
  onClose: () => void;
  onBrowse: (delta: -1 | 1) => void;
  onContributions: () => void;
  onManage: () => void;
  onChooseDecor?: (slot: number, anchor: HTMLButtonElement) => void;
  onRemoveDecor?: () => void;
}) {
  const snapshot = props.snapshot;
  const slot = snapshot?.slots.find((s) => s.slot === props.selection);
  const styled = Boolean(props.onChooseDecor);
  const awardArt = slot?.unlocked && props.decorName ? props.decorArt : undefined;
  return <section aria-label="洞府靈韻與展示位" className={`farm-lingyun-interior${styled ? " farm-cave-display-card farm-cave-artwork-board" : ""}`}>
    {styled && <picture className="farm-cave-dashboard-background" aria-hidden="true">
      <source media="(max-width: 767px)" type="image/webp" srcSet={`${import.meta.env.BASE_URL}images/farm/cave-display-dashboard/mobile.webp`} />
      <img src={`${import.meta.env.BASE_URL}images/farm/cave-display-dashboard/desktop.webp`}
        alt="" width={1536} height={1024} decoding="async" draggable={false} />
    </picture>}
    <div className="farm-lingyun-display-header">
      {snapshot && slot ? <div className="farm-lingyun-inplace-summary">
        <span>洞府靈韻 <b>{snapshot.total}</b></span>
        <span><CaveLightLabel tier={snapshot.lightTier} /></span>
      </div> : <p className="farm-lingyun-unavailable">暫時無法讀取洞府靈韻。</p>}
      <button type="button" className="farm-lingyun-display-close" aria-label="關閉展示位面板" onClick={props.onClose}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12m0-12L6 18" /></svg>
      </button>
    </div>
    {styled && snapshot && slot && <div className="farm-cave-dashboard-values" aria-label="陳設位狀態">
      <span>{snapshot.total}／120</span>
      <span>第 {slot.slot} 位／{snapshot.slots.length}</span>
      <span>{slot.unlocked ? "已解鎖" : "未解鎖"}</span>
      <span>{slot.threshold} 靈韻</span>
    </div>}
    {styled && snapshot && slot && <p className="farm-cave-dashboard-acquisition">
      {slot.unlocked
        ? props.decorName ? "已放置陳設品，可更換或收回。" : "可從已持有的陳設品中選取；取得方式依物品而定。"
        : `洞府靈韻達 ${slot.threshold} 後解鎖，解鎖前不可放置。`}
    </p>}
    {snapshot && slot && <>
      <div className="farm-lingyun-carousel" role="group" aria-label="切換洞府展示位">
        <button type="button" className="farm-lingyun-arrow" aria-label="上一個展示位" onClick={() => props.onBrowse(-1)}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5-7 7 7 7" /></svg>
        </button>
        <div className="farm-lingyun-selected" aria-live="polite" aria-atomic="true">
          {styled ? <>
            {awardArt ? <Dialog>
              <DialogTrigger asChild>
                <button type="button" className="farm-cave-award-thumb" aria-label={`放大查看${props.decorName}`}>
                  <img className="farm-cave-award-portrait" src={awardArt.path} alt=""
                    width={512} height={512} decoding="async" draggable={false} />
                </button>
              </DialogTrigger>
              <DialogPortal>
                <DialogOverlay className="farm-cave-award-zoom-shade" />
                <AwardViewerContent className="farm-cave-award-zoom" data-peak-portrait={awardArt.embeddedLabel}
                  aria-describedby={undefined}>
                  <DialogTitle className={awardArt.embeddedLabel ? "sr-only" : undefined}>{props.decorName}</DialogTitle>
                  <img src={awardArt.path} alt={props.decorName} width={512} height={512} decoding="async" draggable={false}/>
                  <DialogClose asChild><button type="button" aria-label="關閉原圖">關閉</button></DialogClose>
                </AwardViewerContent>
              </DialogPortal>
            </Dialog> :
            <div className="farm-cave-display-emblem" aria-hidden="true" data-locked={!slot.unlocked}>
              <svg viewBox="0 0 120 54">
                <path className="farm-cave-arch" d="M32 47V32C32 15 44 4 60 4s28 11 28 28v15M21 48h78M33 52h54"/>
                <path d="M24 24h6m-3-3v6m66-9h6m-3-3v6m-53 22h34l-4-7H47z"/>
                {slot.unlocked
                  ? <path d="m60 11 11 13-11 10-11-10zm0 5v14m-6-6h12"/>
                  : <path d="M52 21v-4a8 8 0 0 1 16 0v4m-18 0h20v13H50zm10 5v3"/>}
              </svg>
            </div>}
            <h3>{caveDecorSlotName(slot.slot)}</h3>
            <strong className={awardArt?.embeddedLabel ? "sr-only" : "farm-cave-display-item"}>
              {props.decorName ?? "尚未放置"}
              {awardArt?.grade && !awardArt.embeddedLabel && <small className="farm-cave-award-grade">{awardArt.grade}</small>}
            </strong>
          </> : <><b>第 {slot.slot} 位／{snapshot.slots.length}</b>
          <span>{props.decorName ?? "空位"}</span></>}
          <span className="farm-lingyun-slot-requirement">
            <span>門檻 {slot.threshold} 靈韻</span> <strong>{slot.unlocked ? "已解鎖" : "未解鎖"}</strong>
          </span>
        </div>
        <button type="button" className="farm-lingyun-arrow" aria-label="下一個展示位" onClick={() => props.onBrowse(1)}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7" /></svg>
        </button>
      </div>
      <div className="farm-lingyun-inplace-footer">
        <span>已解鎖 {snapshot.unlockedCount}／{snapshot.slots.length} 位</span>
        <span>{snapshot.nextRequired === null ? "全部解鎖" : `下一位還需 ${snapshot.nextRequired} 靈韻`}</span>
      </div>
      <div className="farm-lingyun-inplace-actions">
        <button type="button" ref={props.contributionRef} aria-haspopup="dialog" onClick={props.onContributions}>盆栽貢獻</button>
        {props.onLinlangOpen&&<button type="button" className="farm-cave-linlang-entry" aria-haspopup="dialog"
          onClick={event=>props.onLinlangOpen?.(event.currentTarget)}>琳琅閣</button>}
        {props.onChooseDecor ? <button type="button" className="farm-cave-display-primary" aria-haspopup="dialog"
          disabled={props.busy || !slot.unlocked}
          onClick={event => props.onChooseDecor?.(slot.slot, event.currentTarget)}>
          {props.decorName ? "更換陳設品" : "放置陳設品"}
        </button> : <button type="button" disabled={props.busy || !slot.unlocked} onClick={props.onManage}>管理陳設</button>}
      </div>
      {styled && props.onRemoveDecor && <button type="button" className="farm-cave-display-remove" disabled={props.busy}
        onClick={props.onRemoveDecor}>收回陳設品</button>}
    </>}
  </section>;
}

export function FarmCaveLingyunPanel(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onReturnFocus: () => void;
  snapshot: CaveLingyunSnapshot | null;
}) {
  const snapshot = props.snapshot;
  return <Dialog open={props.open} onOpenChange={props.onOpenChange}>
    <DialogContent
      className="farm-lingyun-board"
      onCloseAutoFocus={(event) => { event.preventDefault(); props.onReturnFocus(); }}
    >
      <DialogTitle>盆栽靈韻貢獻</DialogTitle>
      {!snapshot ? <DialogDescription className="farm-lingyun-unavailable">暫時無法讀取洞府靈韻。</DialogDescription> : <>
        <DialogDescription className="farm-lingyun-summary">
          <span>靈韻總值 <b>{snapshot.total}</b></span>
          <span><CaveLightLabel tier={snapshot.lightTier} /></span>
        </DialogDescription>
        <section aria-label="六種展示盆栽">
          <h3>展示盆栽</h3>
          <ul className="farm-lingyun-pots">
            {snapshot.displayed.map((pot) => {
              const plant = FARM_V2_LANDS[pot.species - 1];
              const level = pot.grade ? POT_GRADES.indexOf(pot.grade) + 1 : 0;
              return <li key={pot.species}>
                <span className="farm-lingyun-pot-art" aria-hidden="true">
                  {level > 0 && <img alt="" draggable={false} src={`${import.meta.env.BASE_URL}images/plants/${pot.species}-${level}.webp`} />}
                </span>
                <b>{plant.cropName}</b>
                <span>{pot.grade ? pot.grade + "級" : "未配置"}</span>
                <strong>靈韻 +{pot.contribution}</strong>
              </li>;
            })}
          </ul>
        </section>
      </>}
    </DialogContent>
  </Dialog>;
}
