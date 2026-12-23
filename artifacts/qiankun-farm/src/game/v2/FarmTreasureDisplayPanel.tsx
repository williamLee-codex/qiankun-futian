import { useEffect, useState } from "react";
import "./farmTerracePanels.css";
import {collectionArt,collectionPlatform} from "./tiangongCollectionArt";
import {
  terraceTreasureErrorCode, terraceTreasureErrorText,
  type FarmTreasureTransport, type TreasurePendingEdit, type TreasureSnapshot,
} from "./farmTerraceTreasureTransport";
import { TERRACE_FRUIT_CATALOG } from "./terraceFruitCatalog";
import { terraceWriteUnconfirmed } from "./farmV2ApiClient";

/** Piece codes come from the approved 仙果寶閣 catalogue, which names every 珍藏. */
const pieceLabels = new Map(TERRACE_FRUIT_CATALOG.flatMap(item =>
  item.piece === null ? [] : [[item.piece, `${item.label}（${item.grade}）`] as const]));
function pieceLabel(piece: string) {
  return pieceLabels.get(piece) ?? `珍藏 ${piece}`;
}

export function FarmTreasureDisplayPanel(props: { transport: FarmTreasureTransport; onClose?: () => void; embedded?: boolean }) {
  const [selectedPiece,setSelectedPiece]=useState<string|null>(null);
  const [snapshot, setSnapshot] = useState<TreasureSnapshot | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<TreasurePendingEdit | null>(null);
  const [unconfirmed, setUnconfirmed] = useState(false);

  useEffect(() => {
    let live = true;
    props.transport.read().then(
      next => {
        if (!live) return;
        setSnapshot(next); setError("");
        // An edit that never got its receipt keeps its id so a retry replays it.
        setPending(props.transport.pending?.()[0] ?? null);
      },
      cause => { if (live) setError(terraceTreasureErrorText(terraceTreasureErrorCode(cause))); },
    );
    const activePiece=selectedPiece&&snapshot?.owned.includes(selectedPiece)?selectedPiece:null;
  return () => { live = false; };
  }, [props.transport]);

  const edit = async (slot: number, piece: string | null, requestId?: string) => {
    setBusy(true); setError(""); setNotice("");
    try {
      const next = await props.transport.edit(slot, piece, requestId);
      setSnapshot(next);
      setNotice(piece === null ? `已撤除第 ${slot} 位陳設` : `已將 ${pieceLabel(piece)} 擺入第 ${slot} 位`);
      setPending(null); setUnconfirmed(false);
    } catch (cause) {
      setError(terraceTreasureErrorText(terraceTreasureErrorCode(cause)));
      if (terraceWriteUnconfirmed(cause)) {
        const kept = props.transport.pending?.()[0] ?? null;
        setPending(kept); setUnconfirmed(kept === null);
      } else { setPending(null); setUnconfirmed(false); }
    } finally {
      setBusy(false);
    }
  };

  const activePiece=selectedPiece&&snapshot?.owned.includes(selectedPiece)?selectedPiece:null;
  return (
    <section className="terrace-panel terrace-panel--collection" data-embedded={props.embedded?"yes":"no"} aria-label="仙緣珍藏">
      {!props.embedded&&<header className="terrace-panel__head">
        <h2>仙緣珍藏</h2>
        {props.onClose && <button type="button" className="terrace-panel__close" onClick={props.onClose}>關閉</button>}
      </header>}
      {error && <p className="terrace-panel__error" role="alert">{error}</p>}
      {notice && <p className="terrace-panel__notice" role="status">{notice}</p>}
      {unconfirmed && !pending && (
        <p className="terrace-panel__notice" role="status">
          陳設結果未確認；沒有交易編號前不重送。重新載入後會自動接續原交易。
        </p>
      )}
      {pending && (
        <p className="terrace-panel__notice" role="status">
          上一筆陳設未取得確認；重試會沿用同一個交易編號。
          <button type="button" disabled={busy} onClick={() => void edit(pending.slot, pending.piece, pending.requestId || undefined)}>
            重試原陳設
          </button>
        </p>
      )}
      {!snapshot && !error && <p className="terrace-panel__loading">載入中…</p>}
      {snapshot && (
        <>
          <ol className="terrace-panel__slots">
            {snapshot.slots.map((piece, index) => (
              <li key={index} className="terrace-panel__slot">
                <span>第 {index + 1} 位</span>
                <div className="terrace-panel__display-art"><img className="terrace-panel__platform" src={collectionPlatform()} alt="" draggable={false}/>{collectionArt(piece)&&<img className="terrace-panel__display-piece" src={collectionArt(piece)} alt="" draggable={false}/>}</div>
                <strong>{piece === null ? "空" : pieceLabel(piece)}</strong>
                {piece !== null && (
                  <button type="button" disabled={busy || pending !== null} onClick={() => void edit(index + 1, null)}>
                    撤除第 {index + 1} 位
                  </button>
                )}
              </li>
            ))}
          </ol>
          <h3>已收藏</h3>
          {snapshot.owned.length === 0 && <p className="terrace-panel__empty">尚未收藏任何陳設物</p>}
          <ul className="terrace-panel__owned-grid" aria-label="選擇收藏陳設">
            {snapshot.owned.map(piece => <li key={piece}>
              <button type="button" className="terrace-panel__owned-choice" aria-pressed={activePiece===piece}
                disabled={busy||pending!==null||unconfirmed} onClick={()=>setSelectedPiece(piece)}>
                {collectionArt(piece)&&<img className="terrace-panel__item-art" src={collectionArt(piece)} alt="" draggable={false} loading="lazy"/>}
                <span>{pieceLabel(piece)}</span>
              </button>
            </li>)}
          </ul>
          {activePiece&&<div className="terrace-panel__actions terrace-panel__place-actions" aria-label="放入展示位">
            {snapshot.slots.map((current,index)=><button key={index} type="button" disabled={busy||pending!==null||unconfirmed||current===activePiece}
              aria-label={`${pieceLabel(activePiece)} 放入第 ${index+1} 位`} onClick={()=>void edit(index+1,activePiece)}>放入第 {index+1} 位</button>)}
          </div>}
        </>
      )}
    </section>
  );
}
