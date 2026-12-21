/** 左上角福田金幣餘額。只顯示權威快照的數字，不自行加減。 */
export function FarmCoinBalanceHud({ balance }: { balance: number }) {
  const shown = Number.isFinite(balance) ? Math.max(0, Math.trunc(balance)) : 0;
  return (
    <div className="farm-v2-coin-hud" role="status" aria-label={`福田金幣餘額 ${shown}`}>
      <img src={`${import.meta.env.BASE_URL ?? "/"}images/farm/items/reward-coins.webp`} alt="" draggable={false} />
      <span className="farm-v2-coin-hud__value">{shown.toLocaleString("zh-TW")}</span>
    </div>
  );
}
