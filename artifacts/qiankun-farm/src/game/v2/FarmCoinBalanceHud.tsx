import { useEffect, useState } from "react";

export type FarmCoinHudReader = () => Promise<{ coins: number }>;

/**
 * 左上角福田金幣餘額。只讀 farm/v2/wallet 的權威餘額，
 * refreshKey 變動（例如交易後重新讀取場景）時再讀一次，不自行加減。
 */
export function FarmCoinBalanceHud({ read, refreshKey }: { read?: FarmCoinHudReader; refreshKey?: unknown }) {
  const [balance, setBalance] = useState<number | null>(null);

  useEffect(() => {
    if (!read) return;
    let active = true;
    read().then(value => {
      if (active && Number.isFinite(value?.coins)) setBalance(Math.max(0, Math.trunc(value.coins)));
    }).catch(() => { if (active) setBalance(null); });
    return () => { active = false; };
  }, [read, refreshKey]);

  const ready = balance !== null;
  return (
    <div className="farm-v2-coin-hud" role="status" aria-label={ready ? `福田金幣餘額 ${balance}` : "福田金幣餘額讀取中"}>
      <img src={`${import.meta.env.BASE_URL ?? "/"}images/farm/items/reward-coins.webp`} alt="" draggable={false} />
      <span className="farm-v2-coin-hud__value">{ready ? balance.toLocaleString("zh-TW") : "—"}</span>
      {!ready && <span className="sr-only">福田金幣：—</span>}
    </div>
  );
}
