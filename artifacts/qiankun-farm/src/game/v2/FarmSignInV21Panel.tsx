import { Sparkles } from "lucide-react";
import type { SignInSnapshot } from "../../signInBridge";
import { FarmSignInRewardPreview } from "./FarmSignInRewardPreview";
import { AttendanceBadge } from "./AttendanceBadge";
import { attendanceBadge, perfectBadgeCount } from "./attendanceBadgeRules";

const labels: Record<string, string> = {
  coins: "金幣", crystals: "水晶", spirit_sand: "蘊靈砂", jade_marrow: "九霄玉髓",
  perfect_attendance_badge: "全勤徽章", instant_harvest: "靈田瞬收符", double_harvest: "收成雙倍符",
  farm_protection_1h: "農田 1 小時保護符", yellow_upgrade: "黃級盆栽升級符",
  mystic_upgrade: "玄級盆栽升級符", random_pot: "隨機盆栽",
};
const grades: Record<string, string> = { yellow: "黃", mystic: "玄", earth: "地", heaven: "天", immortal: "仙" };
/** 既有正式道具圖；沒有圖檔的品項才退回線性圖示。 */
const itemImages: Record<string, string> = {
  coins: "reward-coins.webp",
  spirit_sand: "spirit-sand.webp",
  jade_marrow: "jade-marrow.webp",
  instant_harvest: "instant-harvest.webp",
  double_harvest: "double-harvest.webp",
  farm_protection_1h: "farm-protection-1h.webp",
  yellow_upgrade: "yellow-upgrade.webp",
  mystic_upgrade: "mystic-upgrade.webp",

};
/** 沿用御策羅盤主站 CrystalIcon 的同一造型與顏色（free 水晶 #38bdf8）。 */
function CrystalGlyph({ size = 20 }: { size?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none">
      <path d="M12 2.2 20.6 8.7 12 21.8 3.4 8.7Z" fill="#38bdf8" fillOpacity="0.9" stroke="#38bdf8" strokeLinejoin="round" strokeWidth="1.2" />
      <path d="M3.4 8.7h17.2M12 2.2 8.4 8.7l3.6 13.1 3.6-13.1Z" stroke="#e0f2fe" strokeWidth="0.9" strokeLinejoin="round" />
    </svg>
  );
}

type Props = {
  snapshot: SignInSnapshot;
  busy: boolean;
  onToday: () => void;
  onMakeup: (day: number) => void;
  onPerfect: () => void;
  onClose: () => void;
};
export function FarmSignInV21Panel({ snapshot, busy, onToday, onMakeup, onPerfect, onClose }: Props) {
  const progress = snapshot.progress;
  if (!progress?.rewardSnapshot || !progress.perfect) return null;
  const nextDay = snapshot.nextMakeupDay;
  return (
    <div className="farm-signin-v21-panel">
      <header>
        <h2><img className="farm-signin-title-art" alt="" src={`${import.meta.env.BASE_URL ?? "/"}images/farm/30-day-signin-icon.png`} />30 日簽到</h2>
        <AttendanceBadge cumulative={perfectBadgeCount(progress)} size={40} />
        <button type="button" onClick={onClose}>關閉</button>
      </header>
      <FarmSignInRewardPreview
        data={{
          cycleNumber: progress.cycleNumber, completedCycles: progress.completedCycles,
          makeupCreditsAvailable: snapshot.makeupCreditsAvailable ?? 0,
          signedDays: snapshot.signedDays ?? [], makeupDays: snapshot.makeupDays ?? [],
          daily: progress.rewardSnapshot.daily, perfect: progress.perfect,
          perfectCycleNumber: progress.perfectCycleNumber ?? undefined,
        }}
        rewardLabel={(item, grade) => grade ? `隨機${grades[grade]}級盆栽` : labels[item] ?? item}
        rewardIcon={(item, grade) => {
          if (item === "perfect_attendance_badge") {
            return <img alt="" loading="lazy" src={`${import.meta.env.BASE_URL ?? "/"}images/farm/badges/${attendanceBadge(perfectBadgeCount(progress))?.image ?? "badge_green.webp"}`} />;
          }
          const image = item === "random_pot" ? (grade === "yellow" ? "random-yellow-pot.webp" : grade === "earth" ? "random-earth-pot.png" : undefined) : itemImages[item];
          if (image) {
            return <img alt="" loading="lazy" src={`${import.meta.env.BASE_URL ?? "/"}images/farm/items/${image}`} />;
          }
          if (item === "crystals") return <CrystalGlyph size={20} />;
          return <Sparkles size={20} strokeWidth={1.6} />;
        }}
      />
      <footer>
        <button type="button" disabled={busy || !snapshot.todayClaimable} onClick={onToday}>簽到</button>
        <button type="button" disabled={busy || nextDay == null || !snapshot.makeupClaimable || snapshot.nextMakeupRewardSupported === false}
          onClick={() => { if (nextDay != null) onMakeup(nextDay); }}>補簽 <output aria-label="剩餘補簽次數" aria-live="polite">{snapshot.makeupCreditsAvailable ?? 0}</output> 次</button>
        <button type="button" disabled={busy || !snapshot.perfectAttendanceReady} onClick={onPerfect}>領取全勤</button>
      </footer>
    </div>
  );
}
