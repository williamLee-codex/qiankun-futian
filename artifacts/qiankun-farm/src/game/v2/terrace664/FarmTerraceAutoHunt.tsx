export type FarmAutoHuntView = {
  state: "loading" | "ready" | "unavailable";
  entitled: boolean;
  enabled: boolean;
  runsToday: number;
  message?: string;
};

export type FarmTerraceAutoHuntProps = {
  view: FarmAutoHuntView;
  busy?: boolean;
  onToggle?: (next: boolean) => void;
};

/**
 * The player's 自動開荒 switch. It shows what the authority said and asks to flip
 * it; it never decides an entitlement, a quota or a run of its own.
 */
export function FarmTerraceAutoHunt({ view, busy = false, onToggle }: FarmTerraceAutoHuntProps) {
  const ready = view.state === "ready";
  // Turning it off is always allowed, even after the entitlement lapses.
  const canToggle = ready && (view.enabled || view.entitled) && Boolean(onToggle) && !busy;
  const label = view.enabled ? "停用自動開荒" : "啟用自動開荒";
  const status = view.state === "loading" ? "正在讀取權益…"
    : view.state === "unavailable" ? "自動開荒服務尚未開放。"
    : view.message || "";

  return (
    <div className="terrace664__panel">
      <h3 className="terrace664__title">自動開荒</h3>
      <table className="terrace664__thresholds">
        <tbody>
          <tr><th scope="row">權益資格</th><td>{view.entitled ? "已具備" : "未具備"}</td></tr>
          <tr><th scope="row">啟用狀態</th><td>{view.enabled ? "已啟用" : "未啟用"}</td></tr>
          <tr><th scope="row">當日已執行</th><td>{view.runsToday} 次</td></tr>
        </tbody>
      </table>
      <div className="terrace664__actions">
        <button
          type="button"
          className="terrace664__primary"
          onClick={() => onToggle?.(!view.enabled)}
          disabled={!canToggle}
          style={{ minHeight: 44, minWidth: 44 }}
        >
          {busy ? "處理中…" : label}
        </button>
      </div>
      <p className="terrace664__message" role="status">{status}</p>
    </div>
  );
}
