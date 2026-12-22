import { useRef, useState } from "react";
import { FarmItemActionDialog } from "./FarmItemActionDialog";
import { FARM_V2_LANDS } from "./canonicalLandData";
import type { FarmRandomEarthPotRedemption } from "./farmV2ApiClient";

export function FarmRandomYellowPotVoucherDialog({ grade = "黃", onClose, onRedeem, onRefresh }: {
  grade?: "黃" | "地";
  onClose: () => void;
  onRedeem: () => Promise<FarmRandomEarthPotRedemption>;
  onRefresh: () => Promise<void>;
}) {
  const submitting = useRef(false);
  const [busy, setBusy] = useState(false);
  const [settled, setSettled] = useState<{ species: number; name: string } | null>(null);
  const [notice, setNotice] = useState("");
  const [unavailable, setUnavailable] = useState(false);

  async function redeem() {
    if (submitting.current || settled || unavailable) return;
    submitting.current = true;
    setBusy(true);
    setNotice("");
    try {
      const result = await onRedeem();
      if (result.status === "redeemed" || result.status === "already_redeemed") {
        const land = FARM_V2_LANDS.find(land => land.id === result.reward.species);
        if (!land || result.reward.grade !== grade) throw new Error("FARM_VOUCHER_RECEIPT_INVALID");
        setSettled({ species: land.id, name: land.cropName });
        try { await onRefresh(); }
        catch { setNotice("兌換已確認，若物品未更新，請重新整理福田。"); }
      } else if (result.status === "missing_item") {
        setUnavailable(true);
        setNotice("沒有可兌換的道具，未扣除。");
      } else if (result.status === "recovery_required") {
        setNotice("有一筆盆栽交易尚待確認。查核原交易後，可以重試這一筆。");
      } else if (result.status === "unverified_identity") {
        setUnavailable(true);
        setNotice("無法驗證身分，請重新登入福田。");
      } else {
        setNotice("尚未確認兌換結果，再試同一筆不會重複扣除。");
      }
    } catch {
      setNotice("尚未確認兌換結果，再試同一筆不會重複扣除。");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  const itemImage = grade === "地"
    ? `${import.meta.env.BASE_URL ?? "/"}images/farm/items/random-earth-pot.png`
    : `${import.meta.env.BASE_URL ?? "/"}images/farm/items/random-yellow-pot.webp`;

  return <FarmItemActionDialog
    title={grade === "地" ? "隨機地級盆栽符" : "隨機黃級盆栽兌換道具"}
    image={itemImage}
    name={grade === "地" ? "隨機地級盆栽符" : "隨機黃級盆栽兌換道具"}
    held={null}
    purpose={<p>使用 1 張道具，隨機取得六個品種之一的{grade}級盆栽。</p>}
    confirmLabel={grade === "地" ? "確認兌換地級盆栽" : "確認兌換黃級盆栽"}
    busy={busy}
    disabledReason={unavailable ? "沒有可兌換的道具，未扣除。" : ""}
    notice={notice}
    result={settled ? {
      image: `${import.meta.env.BASE_URL ?? "/"}images/plants/${settled.species}-${grade === "地" ? 3 : 1}.webp`,
      name: settled.name,
      grade,
      quantity: 1,
    } : null}
    onCancel={onClose}
    onConfirm={() => void redeem()}
  />;
}
