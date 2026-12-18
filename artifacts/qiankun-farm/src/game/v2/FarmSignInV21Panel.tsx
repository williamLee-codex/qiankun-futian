import { Badge, CircleDollarSign, Gem, Leaf, Shield, Sparkles, Sprout, Zap } from "lucide-react";
import type { SignInSnapshot } from "../../signInBridge";
import { FarmSignInRewardPreview } from "./FarmSignInRewardPreview";

const labels: Record<string, string> = {
  coins: "金幣", crystals: "水晶", spirit_sand: "蘊靈砂", jade_marrow: "九霄玉髓",
  perfect_attendance_badge: "全勤徽章", instant_harvest: "靈田瞬收符", double_harvest: "收成雙倍符",
  farm_protection_1h: "農田 1 小時保護符", yellow_upgrade: "黃級盆栽升級符",
  mystic_upgrade: "玄級盆栽升級符", random_pot: "隨機盆栽",
};
const grades: Record<string, string> = { yellow: "黃", mystic: "玄", earth: "地", heaven: "天", immortal: "仙" };
const icons: Record<string, typeof Gem> = {
  coins: CircleDollarSign, crystals: Gem, spirit_sand: Sparkles, jade_marrow: Gem,
  perfect_attendance_badge: Badge, instant_harvest: Zap, double_harvest: Leaf,
  farm_protection_1h: Shield, yellow_upgrade: Sprout, mystic_upgrade: Sprout, random_pot: Sprout,
};

// Reuse approved item art on phones; never put a fixed reward table behind the
// live snapshot. Grades without matching artwork keep their existing icon.
const mobileItemArt: Record<string, string> = {
  coins: "reward-coins.webp", instant_harvest: "instant-harvest.webp",
  double_harvest: "double-harvest.webp", farm_protection_1h: "farm-protection-1h.webp",
  yellow_upgrade: "yellow-upgrade.webp", mystic_upgrade: "mystic-upgrade.webp",
  random_pot_yellow: "random-yellow-pot.webp", random_pot_earth: "random-earth-pot.png",
};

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
        <h2><img className="farm-signin-mobile-title-art" alt="" src={`${import.meta.env.BASE_URL}images/farm/30-day-signin-icon.png`} />30 日簽到</h2>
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
          const Icon = icons[item] ?? Sparkles;
          if (item === "spirit_sand" || item === "jade_marrow") {
            return <img alt="" src={`${import.meta.env.BASE_URL}images/farm/items/${labels[item]}.png`} />;
          }
          const art = mobileItemArt[item === "random_pot" ? `${item}_${grade ?? ""}` : item];
          if (!art) return <Icon size={20} strokeWidth={1.6} />;
          return <>
            <img className="farm-signin-mobile-art" alt="" src={`${import.meta.env.BASE_URL}images/farm/items/${art}`} />
            <Icon className="farm-signin-desktop-icon" size={20} strokeWidth={1.6} />
          </>;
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
