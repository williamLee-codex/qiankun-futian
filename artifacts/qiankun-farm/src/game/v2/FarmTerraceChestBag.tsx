import { useEffect, useRef, useState, type RefObject } from "react";
import "./farmTerraceChestBag.css";
import type {FarmTerraceChestCommand as ChestCommand, FarmTerraceChestTransport} from "./farmTerraceChestTransport";
export type {FarmTerraceChestTransport} from "./farmTerraceChestTransport";

const tiers = [
  ["F", "凡藏天工寶箱", "chest-common.png"],
  ["L", "靈藏天工寶箱", "chest-spirit.png"],
  ["X", "玄藏天工寶箱", "chest-mystic.png"],
] as const;
type Tier = typeof tiers[number][0];
type Counts = Record<Tier, number>;
const rewardLabels: ReadonlyMap<string, string> = new Map(Object.entries({
  T01:"天工保底符", T02:"天工增擊符", T03:"天工滿印符", T04:"天工破岩符",
  T05:"天工裂地符", T06:"天工震山符", T07:"天工豐收符", T08:"朱果賜福符",
  T09:"菩提賜福符", T10:"造化賜福符", T11:"天工感應符", T12:"天工問道符",
  vermilion_fruit:"朱果", bodhi_fruit:"菩提果", creation_fruit:"造化果",
  spirit_sand:"蘊靈砂", celestial_jade_marrow:"九霄玉髓",
}));
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value!=="object" || Array.isArray(value)) throw Error("INVALID_CHEST_RESPONSE");
  return value as Record<string, unknown>;
}
function quantity(value: unknown): number {
  if (typeof value!=="number" || !Number.isSafeInteger(value) || value<0) throw Error("INVALID_CHEST_QUANTITY");
  return value;
}
export function FarmTerraceChestBag({transport, assetBase, pending, artwork=false,onCommitted}: {
  transport: FarmTerraceChestTransport;
  assetBase: string;
  pending?: RefObject<ChestCommand | null>;
  artwork?: boolean;
  onCommitted?:()=>void;
}) {
  const ownPending = useRef<ChestCommand | null>(null);
  const backlog = pending ?? ownPending;
  const locked = useRef(false);
  const [sealed, setSealed] = useState<Counts | null>(null);
  const [ready,setReady]=useState(!transport.pending);
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState<ChestCommand | null>(()=>backlog.current);
  const [message, setMessage] = useState("");
  const [rewards, setRewards] = useState<readonly [string, number][]>([]);
  async function read() {
    const result=object(await transport.read());
    if (result.status!=="ok") throw Error("CHEST_UNAVAILABLE");
    const counts=object(result.sealed);
    setSealed({F:quantity(Object.hasOwn(counts,"F") ? counts.F : 0),L:quantity(Object.hasOwn(counts,"L") ? counts.L : 0),X:quantity(Object.hasOwn(counts,"X") ? counts.X : 0)});
  }
  async function run(action:()=>Promise<void>) {
    if (locked.current) return;
    locked.current=true;
    setBusy(true);
    try { await action(); }
    catch { setMessage("暫時無法確認結果，請重試。"); }
    finally { locked.current=false; setBusy(false); }
  }
  useEffect(() => {
    void run(async()=>{if(transport.pending){const prior=await transport.pending();backlog.current=prior;setRetry(prior);setReady(true);}await read();});
  }, [transport]);
  async function open(command: ChestCommand) {
    await run(async () => {
      backlog.current=command;
      setRetry(command);
      setRewards([]);
      setMessage("");
      const result=object(await transport.open(command));
      if (result.status!=="opened" || !Array.isArray(result.items)) throw Error("OPEN_UNCONFIRMED");
      const totals=Object.entries(object(result.totals)).map(([code, value]):[string,number] => {
        const label=rewardLabels.get(code);
        if (!label) throw Error("UNKNOWN_CHEST_REWARD");
        return [label,quantity(value)];
      });
      setRewards(totals);
      setMessage(result.items.length ? "開箱完成" : "沒有可開啟的寶箱");
      backlog.current=null;
      setRetry(null);
      setSealed(null);
      onCommitted?.();
      await read();
    });
  }
  return <section className="farm-terrace-chest-bag" aria-label="乾坤寶囊寶箱分類" aria-busy={busy}>
    <div className="farm-terrace-chest-tiers">{tiers.map(([tier,name,file])=><div key={tier}>
      {artwork && <img src={assetBase+"images/farm/terrace/chest/"+file} alt="" draggable={false}/>}
      <p>{name}：{sealed ? sealed[tier]+" 個" : "待確認"}</p>
      {(["one","all"] as const).map(mode=><button key={mode} type="button" aria-label={"開啟"+(mode==="one"?"一個":"全部")+name}
        disabled={!ready || busy || !!retry || !sealed?.[tier]} onClick={()=>void open({tier,mode,id:crypto.randomUUID()})}>
        {mode==="one"?"開一個":"全部開啟"}
      </button>)}
    </div>)}</div>
    <p className="farm-terrace-chest-status" role="status">{message}</p>
    {retry && <button type="button" disabled={busy} onClick={()=>void open(retry)}>重試原開箱</button>}
    {!sealed && !retry && !busy && <button type="button" onClick={()=>void run(async()=>{if(transport.pending){const prior=await transport.pending();backlog.current=prior;setRetry(prior);setReady(true);}await read();})}>重讀寶箱</button>}
    {!!rewards.length && <ul aria-label="開箱結果">{rewards.map(([name,n])=><li key={name}>{name} ×{n}</li>)}</ul>}
  </section>;
}
