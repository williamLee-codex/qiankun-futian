import "./farmTaskBoardArtwork.css";
import * as Modal from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { useCallback, useRef, useState, type ReactNode } from "react";

export function FarmRewardTasksDialog({ open, onOpenChange, onCloseAutoFocus, onFriends, children }: {
  open: boolean; onOpenChange: (open: boolean) => void; onCloseAutoFocus: (event: Event) => void; onFriends?: () => void; children: ReactNode;
}) {
  const [artFailed,setArtFailed]=useState(false);
  const fitObserver = useRef<ResizeObserver | null>(null);
  const artRoot=(import.meta.env.BASE_URL??"/")+"images/farm/task-dashboard/";
  const fitDialog = useCallback((dialog: HTMLDivElement | null) => {
    fitObserver.current?.disconnect();
    fitObserver.current = null;
    if (!dialog || !dialog.parentElement || !artFailed) return;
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
  }, [artFailed]);
  return <Modal.Root open={open} onOpenChange={onOpenChange}>
    <Modal.Portal>
      <Modal.Overlay className="farm-reward-task-overlay">
        <Modal.Content ref={fitDialog} className={"farm-reward-task-dialog"+(artFailed?"":" farm-task-board-art")} onCloseAutoFocus={onCloseAutoFocus} aria-describedby={undefined}>
          {!artFailed && <picture className="farm-task-board-artwork" aria-hidden="true">
            <source media="(max-width:767px) and (orientation:portrait)" width={1024} height={1536} srcSet={artRoot+"mobile.webp"}/>
            <img width={1672} height={941} src={artRoot+"desktop.webp"} alt="" draggable={false} decoding="async" onError={()=>setArtFailed(true)}/>
          </picture>}
          <div className="farm-reward-task-heading">
            <Modal.Title>福田任務</Modal.Title>
            {onFriends && <button type="button" className="farm-task-friends" aria-label="開啟好友福田" onClick={onFriends}>好友福田</button>}
          </div>
          <Modal.Close className="farm-reward-task-close" aria-label="關閉福田任務"><X size={21} aria-hidden="true" focusable="false"/></Modal.Close>
          <div className="farm-reward-task-columns">{children}</div>
        </Modal.Content>
      </Modal.Overlay>
    </Modal.Portal>
  </Modal.Root>;
}
