import { useCallback, useEffect, useRef, useState } from "react";
import type { FarmMailItem, FarmMailMessage, FarmMailTransport } from "./farmMailTransport";

const typeLabels: Record<string, string> = {
  system_notice: "系統", cycle_reward: "循環獎勵", event_reward: "活動獎勵",
  ranking_reward: "排行榜", achievement_reward: "成就", official_gift: "官方",
  compensation: "補償", personal_notice: "個人",
};

const label = (type: string) => typeLabels[type] ?? "通知";
const openAttachments = (message: FarmMailMessage) =>
  message.attachments.filter(attachment => attachment.claimedAt === null).length;

export function FarmMailPanel({ transport, onClose, onWarehouseChanged }: {
  transport: FarmMailTransport;
  onClose: () => void;
  onWarehouseChanged?: () => Promise<unknown> | unknown;
}) {
  const [messages, setMessages] = useState<readonly FarmMailMessage[] | null>(null);
  const [pending, setPending] = useState(0);
  const [opened, setOpened] = useState<FarmMailItem | null>(null);
  const [notice, setNotice] = useState("");
  const [claiming, setClaiming] = useState(false);
  const running = useRef(false);

  const load = useCallback(async () => {
    try {
      const page = await transport.list("all");
      setMessages(page.items);
      setPending(page.pendingCount);
    } catch {
      setMessages(null);
      setNotice("暫時無法讀取站內信，請稍後再試。");
    }
  }, [transport]);

  useEffect(() => { void load(); }, [load]);

  async function open(message: FarmMailMessage) {
    setNotice("");
    setMessages(current => current?.map(row => row.id === message.id ? { ...row, readAt: row.readAt ?? new Date().toISOString() } : row) ?? current);
    try {
      setOpened(await transport.get(message.id));
    } catch {
      setNotice("信件內容暫時無法讀取，請稍後再試。");
      return;
    }
    try {
      await transport.read(message.id);
      setPending(count => Math.max(0, count - (message.readAt === null ? 1 : 0)));
    } catch {
      setNotice("已讀狀態尚未確認。");
    }
  }

  async function claim(message: FarmMailItem) {
    if (running.current || openAttachments(message) === 0) return;
    running.current = true;
    setClaiming(true);
    setNotice("");
    try {
      const result = await transport.claim(message.id);
      if (result.status === "partial_failure") setNotice("部分附件未入庫，請稍後再試。");
      else if (result.status === "claim_not_required") setNotice("附件已領取，庫存未重複入帳。");
      else setNotice("附件已入庫。");
      setPending(result.pendingCount);
      // The inbox is the authority: re-read it instead of guessing local state.
      const page = await transport.list("all");
      setMessages(page.items);
      setOpened(await transport.get(message.id));
      await onWarehouseChanged?.();
    } catch {
      setNotice("附件尚未入庫，請稍後再試。");
      await load();
    } finally {
      running.current = false;
      setClaiming(false);
    }
  }

  return (
    <section className="farm-mail-panel" role="dialog" aria-modal="true" aria-label="站內信">
      <header className="farm-mail-head">
        <h2>站內信{pending > 0 ? `（${pending}）` : ""}</h2>
        <button type="button" className="farm-mail-close" onClick={onClose} aria-label="關閉站內信">關閉</button>
      </header>
      {notice && <p className="farm-mail-notice" role="status">{notice}</p>}
      {opened ? (
        <article className="farm-mail-letter" aria-label={opened.subject}>
          <button type="button" className="farm-mail-back" onClick={() => { setOpened(null); setNotice(""); }}>返回信件列表</button>
          <h3>{opened.subject}</h3>
          <p className="farm-mail-kind">{label(opened.type)}</p>
          <p className="farm-mail-body">{opened.body}</p>
          {opened.attachments.length > 0 && (
            <section aria-label="信件附件">
              <h4>附件</h4>
              <ul className="farm-mail-attachments">
                {opened.attachments.map(attachment => (
                  <li key={attachment.id}>
                    {attachment.name} × {attachment.quantity}
                    {attachment.claimedAt ? "（已領取）" : ""}
                  </li>
                ))}
              </ul>
              {openAttachments(opened) === 0
                ? <p className="farm-mail-claimed">附件已領取。</p>
                : <button type="button" className="farm-mail-claim" disabled={claiming} onClick={() => void claim(opened)}>
                    {claiming ? "領取中…" : "領取附件"}
                  </button>}
            </section>
          )}
        </article>
      ) : (
        <ul className="farm-mail-list" aria-label="信件列表">
          {messages === null && !notice && <li className="farm-mail-loading">正在讀取信件…</li>}
          {messages !== null && messages.length === 0 && <li className="farm-mail-empty">目前沒有信件。</li>}
          {messages?.map(message => (
            <li key={message.id} data-unread={message.readAt === null || undefined}>
              <button type="button" className="farm-mail-row" onClick={() => void open(message)}>
                <span className="farm-mail-row-kind">{label(message.type)}</span>
                <span className="farm-mail-row-title">{message.subject}</span>
                {message.readAt === null && <span className="farm-mail-row-unread">未讀</span>}
                {message.attachments.length > 0 && (
                  <span className="farm-mail-row-attachment">
                    {openAttachments(message) > 0 ? "有附件" : "已領取"}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
