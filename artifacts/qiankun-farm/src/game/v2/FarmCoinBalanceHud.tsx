import { useEffect, useRef, useState } from "react";

export type FarmCoinHudReader = () => Promise<{ coins: number }>;

/**
 * 左上角福田金幣餘額。只讀 farm/v2/wallet 的權威餘額。
 *
 * refreshKey 只當觸發訊號：同一組值不論傳入的是新陣列或新物件都不會重讀，
 * 所以呼叫端可以放心傳入依賴資料，不會造成重複請求或無限刷新。
 */
export function FarmCoinBalanceHud({ read, refreshKey }: { read?: FarmCoinHudReader; refreshKey?: unknown }) {
  const [balance, setBalance] = useState<number | null>(null);
  const [key, setKey] = useState(() => JSON.stringify(refreshKey ?? null));
  const lastKey = useRef(key);
  const pending = useRef(0);

  const nextKey = JSON.stringify(refreshKey ?? null);
  if (nextKey !== key) {
    setKey(nextKey);
    lastKey.current = nextKey;
  }

  useEffect(() => {
    if (!read) return;
    const ticket = ++pending.current;
    let active = true;
    read().then(value => {
      if (active && ticket === pending.current && Number.isFinite(value?.coins)) {
        setBalance(Math.max(0, Math.trunc(value.coins)));
      }
    }).catch(() => { if (active && ticket === pending.current) setBalance(null); });
    return () => { active = false; };
  }, [read, key]);

  const ready = balance !== null;
  return (
    <div className="farm-v2-coin-hud" role="status" aria-label={ready ? `福田金幣餘額 ${balance}` : "福田金幣餘額讀取中"}>
      <img src={`${import.meta.env.BASE_URL ?? "/"}images/farm/items/reward-coins.webp`} alt="" draggable={false} />
      <div className="farm-v2-coin-hud__amount">
        <span className="farm-v2-coin-hud__value">{ready ? balance.toLocaleString("zh-TW") : "—"}</span>
        <span className="farm-v2-coin-hud__caption" aria-hidden="true">福田金幣</span>
      </div>
      {!ready && <span className="sr-only">福田金幣：—</span>}
    </div>
  );
}
