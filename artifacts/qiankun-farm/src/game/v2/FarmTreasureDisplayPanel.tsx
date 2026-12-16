import { useEffect, useState } from "react";
import "./farmTerracePanels.css";
import {
  terraceTreasureErrorCode, terraceTreasureErrorText, type FarmTreasureTransport, type TreasureSnapshot,
} from "./farmTerraceTreasureTransport";

export function FarmTreasureDisplayPanel(props: { transport: FarmTreasureTransport; onClose?: () => void }) {
  const [snapshot, setSnapshot] = useState<TreasureSnapshot | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    props.transport.read().then(
      next => { if (live) { setSnapshot(next); setError(""); } },
      cause => { if (live) setError(terraceTreasureErrorText(terraceTreasureErrorCode(cause))); },
    );
    return () => { live = false; };
  }, [props.transport]);

  const edit = async (slot: number, piece: string | null) => {
    setBusy(true); setError(""); setNotice("");
    try {
      const next = await props.transport.edit(slot, piece);
      setSnapshot(next);
      setNotice(piece === null ? `已撤除第 ${slot} 位陳設` : `已將 ${piece} 擺入第 ${slot} 位`);
    } catch (cause) {
      setError(terraceTreasureErrorText(terraceTreasureErrorCode(cause)));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="terrace-panel" aria-label="仙緣珍藏">
      <header className="terrace-panel__head">
        <h2>仙緣珍藏</h2>
        {props.onClose && <button type="button" className="terrace-panel__close" onClick={props.onClose}>關閉</button>}
      </header>
      {error && <p className="terrace-panel__error" role="alert">{error}</p>}
      {notice && <p className="terrace-panel__notice" role="status">{notice}</p>}
      {!snapshot && !error && <p className="terrace-panel__loading">載入中…</p>}
      {snapshot && (
        <>
          <ol className="terrace-panel__slots">
            {snapshot.slots.map((piece, index) => (
              <li key={index} className="terrace-panel__slot">
                <span>第 {index + 1} 位</span>
                <strong>{piece ?? "空"}</strong>
                {piece !== null && (
                  <button type="button" disabled={busy} onClick={() => void edit(index + 1, null)}>
                    撤除第 {index + 1} 位
                  </button>
                )}
              </li>
            ))}
          </ol>
          <h3>已收藏</h3>
          {snapshot.owned.length === 0 && <p className="terrace-panel__empty">尚未收藏任何陳設物</p>}
          <ul className="terrace-panel__list">
            {snapshot.owned.map(piece => (
              <li key={piece} className="terrace-panel__item">
                <div className="terrace-panel__label"><strong>{piece}</strong></div>
                <div className="terrace-panel__actions">
                  {snapshot.slots.map((current, index) => (
                    <button key={index} type="button" disabled={busy || current === piece}
                      onClick={() => void edit(index + 1, piece)}>
                      {piece} 放入第 {index + 1} 位
                    </button>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
