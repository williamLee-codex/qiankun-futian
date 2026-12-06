import { useEffect, useState } from "react";
import type { FarmCoinBalances } from "./farmV2ApiClient";
import type { FarmWalletDirection } from "./FarmCoinWallet";

type Scope = "core" | "farm";

export function farmWalletShortfallScope(code: string | null): Scope | null {
  if (code === "FARM_COIN_INSUFFICIENT") return "farm";
  if (code === "CORE_COIN_INSUFFICIENT" || code === "CORE_COIN_LAND_INSUFFICIENT_FUNDS") return "core";
  return null;
}

function knownCost(details: unknown): number | null {
  const n = (details as { cost?: unknown } | null)?.cost;
  return typeof n === "number" && Number.isSafeInteger(n) && n > 0 ? n : null;
}

export function FarmCoinShortfallNotice(props: {
  scope: Scope;
  details: unknown;
  read: () => Promise<FarmCoinBalances>;
  busy: boolean;
  onConvert: (direction: FarmWalletDirection) => void;
}) {
  const { scope, details, read } = props;
  const cost = knownCost(details);
  const [snapshot, setSnapshot] = useState<{details: unknown; balances: FarmCoinBalances} | null>(null);

  useEffect(() => {
    let current = true;
    setSnapshot(null);
    if (cost !== null) void read().then((balances) => {
      if (current) setSnapshot({ details, balances });
    }).catch(() => {});
    return () => { current = false; };
  }, [read, cost, details]);

  // No transfer suggestion from stale balances, an unknown cost, or a
  // disabled ledger. Compare the shortfall against the opposite wallet only.
  const b = snapshot?.details === details ? snapshot?.balances : undefined;
  const paying = scope === "core" ? b?.centralCoins : b?.coins;
  const source = scope === "core" ? b?.coins : b?.centralCoins;
  const deficit = cost !== null && typeof paying === "number" && Number.isSafeInteger(paying) && paying >= 0 ? cost - paying : 0;
  const canConvert = b?.localCoinsEnabled === true && deficit > 0 &&
    typeof source === "number" && Number.isSafeInteger(source) && source >= deficit;
  const direction: FarmWalletDirection = scope === "core" ? "out" : "in";
  return (
    <div role="status">
      {scope === "core" ? "中央金幣不足" : "福田金幣不足"}
      {deficit > 0 ? `，還差 ${deficit} 金幣。` : "。"}
      {canConvert && (
        <button type="button" disabled={props.busy} onClick={() => props.onConvert(direction)}>
          {direction === "out" ? "開啟金幣轉換並選擇回存中央" : "開啟金幣轉換並選擇轉入福田"}
        </button>
      )}
    </div>
  );
}
