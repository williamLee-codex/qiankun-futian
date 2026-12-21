import { useCallback, useEffect, useRef, useState } from "react";
import type { FarmMailLetter, FarmMailTransport } from "./farmMailTransport";

const kindLabels: Record<FarmMailLetter["kind"], string> = {
  system: "系統", chaos: "混沌", rank: "榜單", event: "活動",
};

export function FarmMailPanel({ transport, onClose, onWarehouseChanged }: {
  transport: FarmMailTransport;
  onClose: () => void;
  onWarehouseChanged?: () => Promise<unknown> | unknown;
}) {
  const [letters, setLetters] = useState<readonly FarmMailLetter[] | null>(null);
  const [notice, setNotice] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [claiming, setClaiming] = useState(false);
  const running = useRef(false);

  const load = useCallback(async () => {
    try {
      setLetters(await transport.list());
    } catch {
      setLetters(null);
      setNotice("暫時無法讀取站內信，請稍後再試。");
    }
  }, [transport]);

  useEffect(() => { void load(); }, [load]);

  const opened = letters?.find(letter => letter.id === openId) ?? null;

  function open(letter: FarmMailLetter) {
    setOpenId(letter.id);
    setNotice("");
    if (letter.read) return;
    setLetters(current => current?.map(row => row.id === letter.id ? { ...row, read: true } : row) ?? current);
    void transport.read(letter.id).catch(() => setNotice("已讀狀態尚未確認。"));
  }

  async function claim(letter: FarmMailLetter) {
    if (running.current || letter.claimed || letter.attachments.length === 0) return;
    running.current = true;
    setClaiming(true);
    setNotice("");
    try {
      const result = await transport.claim(letter.id);
      setLetters(current => current?.map(row => row.id === letter.id ? { ...row, read: true, claimed: true } : row) ?? current);
      setNotice(result.status === "already_claimed" ? "附件已領取，庫存未重複入帳。" : "附件已入庫。");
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
        <h2>站內信</h2>
        <button type="button" className="farm-mail-close" onClick={onClose} aria-label="關閉站內信">關閉</button>
      </header>
      {notice && <p className="farm-mail-notice" role="status">{notice}</p>}
      {opened ? (
        <article className="farm-mail-letter" aria-label={opened.title}>
          <button type="button" className="farm-mail-back" onClick={() => { setOpenId(null); setNotice(""); }}>返回信件列表</button>
          <h3>{opened.title}</h3>
          <p className="farm-mail-kind">{kindLabels[opened.kind]}</p>
          <p className="farm-mail-body">{opened.body}</p>
          {opened.attachments.length > 0 && (
            <section aria-label="信件附件">
              <h4>附件</h4>
              <ul className="farm-mail-attachments">
                {opened.attachments.map(attachment => (
                  <li key={attachment.item}>{attachment.item} × {attachment.quantity}</li>
                ))}
              </ul>
              {opened.claimed
                ? <p className="farm-mail-claimed">附件已領取。</p>
                : <button type="button" className="farm-mail-claim" disabled={claiming} onClick={() => void claim(opened)}>
                    {claiming ? "領取中…" : "領取附件"}
                  </button>}
            </section>
          )}
        </article>
      ) : (
        <ul className="farm-mail-list" aria-label="信件列表">
          {letters === null && !notice && <li className="farm-mail-loading">正在讀取信件…</li>}
          {letters !== null && letters.length === 0 && <li className="farm-mail-empty">目前沒有信件。</li>}
          {letters?.map(letter => (
            <li key={letter.id} data-unread={!letter.read || undefined}>
              <button type="button" className="farm-mail-row" onClick={() => open(letter)}>
                <span className="farm-mail-row-kind">{kindLabels[letter.kind]}</span>
                <span className="farm-mail-row-title">{letter.title}</span>
                {!letter.read && <span className="farm-mail-row-unread">未讀</span>}
                {letter.attachments.length > 0 && (
                  <span className="farm-mail-row-attachment">{letter.claimed ? "已領取" : "有附件"}</span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
