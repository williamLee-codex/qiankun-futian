import * as Modal from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import type { ReactNode } from "react";

export function FarmRewardTasksDialog({ open, onOpenChange, onCloseAutoFocus, children }: {
  open: boolean; onOpenChange: (open: boolean) => void; onCloseAutoFocus: (event: Event) => void; children: ReactNode;
}) {
  return <Modal.Root open={open} onOpenChange={onOpenChange}>
    <Modal.Portal>
      <Modal.Overlay className="farm-reward-task-overlay">
        <Modal.Content className="farm-reward-task-dialog" onCloseAutoFocus={onCloseAutoFocus} aria-describedby={undefined}>
          <Modal.Title>獎勵任務</Modal.Title>
          <Modal.Close className="farm-reward-task-close" aria-label="關閉獎勵任務"><X size={21}/></Modal.Close>
          <div className="farm-reward-task-columns">{children}</div>
        </Modal.Content>
      </Modal.Overlay>
    </Modal.Portal>
  </Modal.Root>;
}
