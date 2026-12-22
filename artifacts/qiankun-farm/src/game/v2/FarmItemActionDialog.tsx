import type { ReactNode } from "react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";

export type ItemActionResult = { image: string; name: string; grade?: string; quantity: number };

type Props = {
  open?: boolean;
  title: string;
  image: string;
  name: string;
  held?: number | null;
  purpose: ReactNode;
  confirmLabel: string;
  busy?: boolean;
  disabledReason?: string;
  notice?: string;
  result?: ItemActionResult | null;
  /** 沒有可執行項目時不顯示確認鈕（維持既有行為）。 */
  hideConfirm?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
};

/**
 * 道具使用／兌換的共用對話框。只負責呈現與防重複點擊，
 * 交易本身仍由呼叫端的既有流程執行，未另建交易路徑。
 */
export function FarmItemActionDialog({
  open = true, title, image, name, held, purpose, confirmLabel, busy = false,
  disabledReason = "", notice = "", result = null, hideConfirm = false, onCancel, onConfirm,
}: Props) {
  // 同一個原因只說一次，避免兩段重複警示。
  const warning = Array.from(new Set([disabledReason, notice].filter(Boolean))).join(" ");

  return (
    <Dialog open={open} onOpenChange={next => { if (!next && !busy) onCancel(); }}>
      <DialogContent className="farm-v2-operation-dialog farm-v2-item-dialog" aria-describedby={undefined}>
        <DialogTitle className="farm-v2-item-dialog__title">{title}</DialogTitle>
        <div className="farm-v2-item-dialog__hero">
          <img src={result?.image ?? image} alt="" draggable={false} />
        </div>
        <p className="farm-v2-item-dialog__name">
          {result ? result.name : name}
          {result?.grade ? `・${result.grade}級` : ""}
        </p>
        {!result && held != null && <p className="farm-v2-item-dialog__held">目前持有：{held}</p>}
        <div className="farm-v2-item-dialog__purpose">{result
          ? <p role="status">已取得：{result.name}{result.grade ? `・${result.grade}級` : ""} ×{result.quantity}</p>
          : purpose}</div>
        {warning && <p role="alert" className="farm-v2-item-dialog__warn">{warning}</p>}
        <div className="farm-v2-item-dialog__actions">
          <button type="button" className="farm-v2-item-dialog__cancel" onClick={onCancel} disabled={busy}>取消</button>
          {!result && !hideConfirm && (
            <button type="button" className="farm-v2-item-dialog__confirm" onClick={onConfirm}
              disabled={busy || Boolean(disabledReason)}>{busy ? "處理中…" : confirmLabel}</button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
