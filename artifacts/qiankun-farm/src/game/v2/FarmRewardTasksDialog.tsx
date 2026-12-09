import * as Modal from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { useCallback, useRef, type ReactNode } from "react";

export function FarmRewardTasksDialog({ open, onOpenChange, onCloseAutoFocus, onFriends, children }: {
  open: boolean; onOpenChange: (open: boolean) => void; onCloseAutoFocus: (event: Event) => void; onFriends?: () => void; children: ReactNode;
}) {
  const fitObserver = useRef<ResizeObserver | null>(null);
  const fitDialog = useCallback((dialog: HTMLDivElement | null) => {
    fitObserver.current?.disconnect();
    fitObserver.current = null;
    if (!dialog || !dialog.parentElement) return;
    const overlay = dialog.parentElement;
    const fit = () => {
      // Leave room for the focus ring on every edge and never enlarge the art.
      const height = Math.max(1, overlay.clientHeight - 16);
      const width = Math.max(1, overlay.clientWidth - 16);
      const scale = Math.min(1, height / Math.max(1, dialog.offsetHeight), width / Math.max(1, dialog.offsetWidth));
      dialog.style.setProperty("--farm-reward-fit", String(scale));
    };
    fit();
    if (typeof ResizeObserver === "undefined") return;
    fitObserver.current = new ResizeObserver(fit);
    fitObserver.current.observe(overlay);
    fitObserver.current.observe(dialog);
  }, []);
  return <Modal.Root open={open} onOpenChange={onOpenChange}>
    <Modal.Portal>
      <Modal.Overlay className="farm-reward-task-overlay">
        <Modal.Content ref={fitDialog} className="farm-reward-task-dialog" onCloseAutoFocus={onCloseAutoFocus} aria-describedby={undefined}>
          <div className="farm-reward-task-heading">
            <Modal.Title>獎勵任務</Modal.Title>
            {onFriends && <button type="button" onClick={onFriends}>好友福田</button>}
          </div>
          <Modal.Close className="farm-reward-task-close" aria-label="關閉獎勵任務"><X size={21} aria-hidden="true" focusable="false"/></Modal.Close>
          <div className="farm-reward-task-columns">{children}</div>
        </Modal.Content>
      </Modal.Overlay>
    </Modal.Portal>
  </Modal.Root>;
}
