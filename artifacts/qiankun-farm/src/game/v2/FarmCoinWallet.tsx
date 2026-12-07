import { useEffect, useState } from "react";
import { FarmCoinWalletArtLayout, FARM_COIN_ART_PATH } from "./FarmCoinWalletArtLayout";
import { getFarmWalletArtwork } from "./farmWalletArtwork";
import type { FarmCoinBalances } from "./farmV2ApiClient";
import { farmV2ErrorMessage } from "./farmV2ErrorMessage";
const ART_SRC = `${import.meta.env.BASE_URL ?? "/"}${FARM_COIN_ART_PATH}`;
const controlStyle = { background: "#f8f3e7", color: "#14221c", border: "1px solid #bda365", borderRadius: 8, padding: "10px 12px", width: "100%", font: "inherit" };
export type FarmWalletDirection = "in" | "out";
type Transfer = { direction: FarmWalletDirection; amount: number };
function validatedBalances(value: FarmCoinBalances): FarmCoinBalances {
  if (
    !value ||
    !Number.isSafeInteger(value.coins) ||
    value.coins < 0 ||
    !Number.isSafeInteger(value.centralCoins) ||
    value.centralCoins < 0 ||
    typeof value.localCoinsEnabled !== "boolean"
  ) {
    throw new Error("FARM_WALLET_INVALID_BALANCES");
  }
  return value;
}

export function FarmCoinWallet(props: {
  read: () => Promise<FarmCoinBalances>;
  transfer: (
    direction: "in" | "out",
    amount: number,
  ) => Promise<FarmCoinBalances>;
  pending: () => Transfer[];
  busy: boolean;
  initialDirection?: FarmWalletDirection;
  onClose?: () => void;
}) {
  const [balances, setBalances] = useState<FarmCoinBalances | null>(null),
    [amount, setAmount] = useState(""),
    [direction, setDirection] = useState<FarmWalletDirection | null>(props.initialDirection ?? null);
  // Reuse the approved panel image if phase 3 has already started loading it.
  const loadArtwork = props.onClose !== undefined;
  const [artLoaded, setArtLoaded] = useState<HTMLImageElement | null>(null);
  const [waitingForArt, setWaitingForArt] = useState(loadArtwork);
  useEffect(() => {
    if (!loadArtwork) return;
    const art = getFarmWalletArtwork(ART_SRC, "high");
    let settled = false;
    const finish = (loaded: boolean) => {
      if (settled) return;
      settled = true;
      setArtLoaded(loaded ? art : null);
      setWaitingForArt(false);
    };
    // A blocked or slow image must not lock players out of the wallet.
    const deadline = window.setTimeout(() => finish(false), 1500);
    const ready = () => { window.clearTimeout(deadline); finish(true); };
    const failed = () => { window.clearTimeout(deadline); finish(false); };
    art.addEventListener("load", ready);
    art.addEventListener("error", failed);
    if (!art.getAttribute("src")) art.src = ART_SRC;
    if (art.complete && art.naturalWidth > 0) ready();
    return () => {
      window.clearTimeout(deadline);
      settled = true;
      art.removeEventListener("load", ready);
      art.removeEventListener("error", failed);
    };
  }, [loadArtwork]);
  const [working, setWorking] = useState(false),
    [message, setMessage] = useState(""),
    [readError, setReadError] = useState<string | null>(null),
    [pending, setPending] = useState<Transfer | null>(
      () => props.pending()[0] ?? null,
    );
  useEffect(() => {
    let active = true;
    setBalances(null);
    setPending(props.pending()[0] ?? null);
    setAmount("");
    setMessage("");
    setReadError(null);
    props
      .read()
      .then((v) => {
        if (active) {
          setBalances(validatedBalances(v));
          setReadError(null);
        }
      })
      .catch((e) => {
        if (active) {
          setReadError(
            farmV2ErrorMessage(e instanceof Error ? e.message : String(e)),
          );
        }
      });
    return () => {
      active = false;
    };
  }, [props.read]);
  const number = Number(amount),
    valid =
      /^[1-9]\d*$/.test(amount) &&
      Number.isSafeInteger(number) &&
      number <= 2147483647;
  const available = direction === "in" ? balances?.centralCoins ?? 0 : direction === "out" ? balances?.coins ?? 0 : 0;
  const chooseDirection = (next: FarmWalletDirection) => { setDirection(next); setAmount(""); };
  // Transfers only exist once the Farm ledger is enabled server-side. Until
  // then the Central balance is read-only and no transfer may be created.
  const transferEnabled = balances?.localCoinsEnabled === true && !readError;
  const balanceText = (value: number | undefined) => {
    if (value !== undefined) return String(value);
    return readError ? "讀取失敗" : "讀取中…";
  };
  async function reload() {
    setBalances(null);
    setReadError(null);
    setMessage("");
    try {
      setBalances(validatedBalances(await props.read()));
    } catch (e) {
      setReadError(
        farmV2ErrorMessage(e instanceof Error ? e.message : String(e)),
      );
    }
  }
  async function submit() {
    if (working || props.busy || !transferEnabled) return;
    const command = pending ?? (direction && valid && number <= available ? { direction, amount: number } : null);
    if (!command) return;
    setWorking(true);
    setMessage("轉帳確認中…");
    try {
      const v = validatedBalances(await props.transfer(command.direction, command.amount));
      setBalances(v);
      setPending(null);
      setAmount("");
      setMessage("轉帳已完成，兩邊餘額已更新。");
    } catch (e) {
      setPending(props.pending()[0] ?? null);
      setMessage(
        farmV2ErrorMessage(
          e instanceof Error ? e.message : "FARM_API_UNAVAILABLE",
        ),
      );
    } finally {
      setWorking(false);
    }
  }
  // Pending transfers and ledger errors keep their existing recovery UI.
  if (waitingForArt && !pending && !readError && props.onClose) {
    return <div style={{display:"grid",gap:12,justifyItems:"center",padding:24,background:"#20362c",border:"1px solid #977b3e",borderRadius:8}}>
      <p role="status">正在載入金幣轉換介面…</p>
      <button type="button" aria-label="關閉金幣轉換" onClick={props.onClose}>關閉</button>
    </div>;
  }
  if (artLoaded && !pending && !readError && props.onClose) {
    const locked = working || props.busy;
    const enabled = transferEnabled && !locked;
    const note =
      message ||
      (!balances
        ? "餘額讀取中…"
        : !transferEnabled
          ? "福田金幣帳本尚未啟用，目前僅顯示中央金幣餘額；啟用後即可手動轉入或回存。"
          : "");
    return <FarmCoinWalletArtLayout
      artwork={artLoaded}
      centralBalance={balanceText(balances?.centralCoins)}
      farmBalance={balanceText(balances?.coins)}
      direction={direction}
      onDirectionChange={chooseDirection}
      amount={amount}
      onAmountChange={setAmount}
      onMax={() => { if (direction) setAmount(String(Math.min(available, 2147483647))); }}
      onAdd={(value) => { if (direction) setAmount((current) => {
        const base = /^\d+$/.test(current) ? Number(current) : 0;
        return String(Math.min(base + value, available, 2147483647));
      }); }}
      onSubmit={() => void submit()}
      onClose={props.onClose}
      disabled={!enabled}
      submitDisabled={!enabled || !direction || !valid || number > available}
      message={note}
    />;
  }
  const submitDisabled = working || props.busy || !transferEnabled || (!pending && (!direction || !valid || number > available));
  return (
    <div aria-label="福田金幣錢包" style={{ display: "grid", gap: 12 }}>
      <div aria-label="金幣餘額" style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10}}>
        <div style={{border:"1px solid #977b3e",borderRadius:8,padding:12,background:"#1b332a"}}>
          <div style={{color:"#d4c6a5",fontSize:13}}>福田金幣</div>
          <strong style={{color:"#f4d06f",fontSize:23}}>{balanceText(balances?.coins)}</strong>
        </div>
        <div style={{border:"1px solid #977b3e",borderRadius:8,padding:12,background:"#1b332a"}}>
          <div style={{color:"#d4c6a5",fontSize:13}}>中央金幣</div>
          <strong style={{color:"#f4d06f",fontSize:23}}>{balanceText(balances?.centralCoins)}</strong>
        </div>
      </div>
      <div style={{display:"grid",gap:5,fontSize:14,lineHeight:1.5}}>
        <p><strong style={{color:"#f1d27e"}}>中央 → 福田：</strong>手動轉入，用於買種子、盆栽合成與福田消費。</p>
        <p><strong style={{color:"#9fe0b4"}}>福田 → 中央：</strong>將福田金幣手動回存中央錢包。</p>
        <p style={{color:"#c6d3c9",fontSize:12}}>中央金幣為御策羅盤帳本；福田金幣為獨立記帳，兩者僅能手動轉換，不自動合併。金幣獎勵存入福田；水晶仍使用中央錢包。</p>
      </div>
      {readError && (
        <p role="alert" style={{ display: "grid", gap: 8 }}>
          {readError}
          <button type="button" onClick={() => void reload()} disabled={working || props.busy}>
            重新讀取餘額
          </button>
        </p>
      )}
      {balances && !transferEnabled && (
        <p role="status" style={{ color: "#f1d27e" }}>
          福田金幣帳本尚未啟用，目前僅顯示中央金幣餘額；啟用後即可手動轉入或回存。
        </p>
      )}
      {pending ? (
        <p role="alert">
          原轉帳尚未確認：{pending.direction === "in" ? "轉入福田" : "回存中央"}{" "}
          {pending.amount} 金幣。請重試原轉帳，確認前不可另開轉帳。
        </p>
      ) : (
        <>
          <div role="group" aria-label="金幣轉帳方向" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
            <button type="button" aria-label="向下箭頭，中央金幣轉入福田" aria-pressed={direction === "in"} disabled={working || props.busy || !transferEnabled} onClick={() => chooseDirection("in")} style={{ ...controlStyle, cursor: "pointer", fontWeight: 700, background: direction === "in" ? "#d6b76c" : "#f8f3e7", borderWidth: direction === "in" ? 2 : 1 }}>
              <span aria-hidden="true" style={{ fontSize: 26, display: "block", lineHeight: 1.2 }}>↓</span>中央 → 福田
            </button>
            <button type="button" aria-label="向上箭頭，福田金幣回存中央" aria-pressed={direction === "out"} disabled={working || props.busy || !transferEnabled} onClick={() => chooseDirection("out")} style={{ ...controlStyle, cursor: "pointer", fontWeight: 700, background: direction === "out" ? "#d6b76c" : "#f8f3e7", borderWidth: direction === "out" ? 2 : 1 }}>
              <span aria-hidden="true" style={{ fontSize: 26, display: "block", lineHeight: 1.2 }}>↑</span>福田 → 中央
            </button>
          </div>
          <label>
            金額{" "}
            <input
              style={controlStyle}
              aria-label="轉帳金額"
              inputMode="numeric"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              disabled={working || props.busy || !transferEnabled || !direction}
            />
          </label>
        </>
      )}
      <button
        style={{ ...controlStyle, background: "#d6b76c", fontWeight: 600, opacity: submitDisabled ? 0.55 : 1 }}
        onClick={() => void submit()}
        disabled={submitDisabled}
      >
        {working
          ? "確認中…"
          : pending
            ? "重試原轉帳"
            : direction === "in"
              ? "轉入福田"
              : direction === "out" ? "回存中央" : "確認轉換"}
      </button>
      {message && <p role="status">{message}</p>}
    </div>
  );
}
