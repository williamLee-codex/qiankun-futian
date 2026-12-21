import { useEffect, useMemo, useState } from "react";
import "./farmTerracePanels.css";
import {
  terraceErrorCode, terraceFruitErrorText, type FarmFruitShopTransport,
  type FruitShopPendingOrder, type FruitShopView,
} from "./farmTerraceFruitShopTransport";
import { terraceWriteUnconfirmed } from "./farmV2ApiClient";

function fruitCostText(cost: { zhu: number; bodhi: number; creation: number }) {
  return [["朱果", cost.zhu], ["菩提果", cost.bodhi], ["造化果", cost.creation]]
    .filter(([, amount]) => (amount as number) > 0).map(([label, amount]) => `${label} ${amount}`).join("、");
}

function useMobile() {
  const query = "(max-width: 719px)";
  const [mobile, setMobile] = useState(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia(query).matches : false);
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const list = window.matchMedia(query);
    const update = () => setMobile(list.matches);
    update();
    list.addEventListener?.("change", update);
    return () => list.removeEventListener?.("change", update);
  }, []);
  return mobile;
}

export function FarmFruitShopPanel(props: { transport: FarmFruitShopTransport; onClose?: () => void }) {
  const mobile = useMobile();
  const [view, setView] = useState<FruitShopView | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState("");
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [pending, setPending] = useState<FruitShopPendingOrder | null>(null);
  const [unconfirmed, setUnconfirmed] = useState(false);

  useEffect(() => {
    let live = true;
    props.transport.read().then(
      next => {
        if (!live) return;
        setView(next); setError("");
        // An order that never got its receipt keeps its id, so a retry replays it
        // instead of buying a second time.
        const kept = props.transport.pending?.()[0] ?? null;
        setPending(kept); setUnconfirmed(kept === null ? false : unconfirmed);
      },
      cause => { if (live) setError(terraceFruitErrorText(terraceErrorCode(cause))); },
    );
    return () => { live = false; };
  }, [props.transport]);

  const rows = useMemo(() => view?.catalog ?? [], [view]);
  const order = async (sku: string, quantity: number, requestId?: string) => {
    setBusy(sku); setError(""); setNotice("");
    try {
      const receipt = await props.transport.order(sku, quantity, requestId);
      setView(current => current === null ? current : {
        balance: receipt.balance,
        catalog: current.catalog.map(row => row.sku === receipt.sku
          ? { ...row, soldInPeriod: row.soldInPeriod + receipt.quantity,
              remaining: Math.max(0, row.remaining - receipt.quantity) }
          : row),
      });
      setNotice(receipt.piece
        ? `已兌換 ${receipt.label}，已收入仙緣珍藏`
        : `已兌換 ${receipt.label} ×${receipt.quantity}（${fruitCostText(receipt.cost)}）`);
      setPending(null); setUnconfirmed(false);
    } catch (cause) {
      setError(terraceFruitErrorText(terraceErrorCode(cause)));
      // The journal, not this component, knows the id the server will dedupe on.
      if (terraceWriteUnconfirmed(cause)) {
        const kept = props.transport.pending?.()[0] ?? null;
        setPending(kept); setUnconfirmed(kept === null);
      } else { setPending(null); setUnconfirmed(false); }
    } finally {
      setBusy("");
    }
  };

  return (
    <section className="terrace-panel" data-layout={mobile ? "mobile" : "desktop"} aria-label="仙果寶閣">
      <header className="terrace-panel__head">
        <h2>仙果寶閣</h2>
        {props.onClose && <button type="button" className="terrace-panel__close" onClick={props.onClose}>關閉</button>}
      </header>
      {view && (
        <dl className="terrace-panel__balance" aria-label="仙果餘額">
          <div><dt>朱果</dt><dd>{view.balance.zhuguo}</dd></div>
          <div><dt>菩提果</dt><dd>{view.balance.putiguo}</dd></div>
          <div><dt>造化果</dt><dd>{view.balance.zaohuaguo}</dd></div>
        </dl>
      )}
      {error && <p className="terrace-panel__error" role="alert">{error}</p>}
      {notice && <p className="terrace-panel__notice" role="status">{notice}</p>}
      {unconfirmed && !pending && (
        <p className="terrace-panel__notice" role="status">
          兌換結果未確認；沒有交易編號前不重送，以免重複扣款。重新載入後會自動接續原交易。
        </p>
      )}
      {pending && (
        <p className="terrace-panel__notice" role="status">
          上一筆兌換未取得確認；重試會沿用同一個交易編號，不會重複扣款。
          <button type="button" disabled={busy !== ""} onClick={() => void order(pending.sku, pending.quantity, pending.requestId || undefined)}>
            重試原兌換
          </button>
        </p>
      )}
      {!view && !error && <p className="terrace-panel__loading">載入中…</p>}
      <ul className="terrace-panel__list">
        {rows.map(row => (
          <li key={row.sku} className="terrace-panel__item" data-grade={row.grade}>
            <div className="terrace-panel__label">
              <strong>{row.label}</strong>
              <span className="terrace-panel__grade">{row.grade}</span>
            </div>
            <div className="terrace-panel__price">
              {row.zhu > 0 && <span>朱果 {row.zhu}</span>}
              {row.bodhi > 0 && <span>菩提果 {row.bodhi}</span>}
              {row.creation > 0 && <span>造化果 {row.creation}</span>}
            </div>
            <div className="terrace-panel__stock">本期剩餘 {row.remaining}</div>
            <div className="terrace-panel__actions">
              <input
                type="number" min={1} max={Math.max(1, row.remaining)} value={quantities[row.sku] ?? 1}
                aria-label={`${row.label} 數量`}
                onChange={event => setQuantities(current => ({
                  ...current,
                  [row.sku]: Math.min(Math.max(1, Number(event.target.value) || 1), Math.max(1, row.remaining)),
                }))}
              />
              <button type="button" disabled={busy !== "" || pending !== null || unconfirmed || row.remaining === 0}
                onClick={() => void order(row.sku, quantities[row.sku] ?? 1)}>
                兌換 {row.label}
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
