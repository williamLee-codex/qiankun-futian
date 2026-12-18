import type { SignInSnapshot } from "../../signInBridge";
import { FarmSignInRewardPreview, type SignInRewardPreviewData } from "./FarmSignInRewardPreview";
import { FarmSignInDesktopArt, signInPanelArt } from "./FarmSignInDesktopArt";

const labels: Record<string, string> = {
  coins: "金幣", crystals: "水晶", spirit_sand: "蘊靈砂", jade_marrow: "九霄玉髓",
  perfect_attendance_badge: "全勤徽章", instant_harvest: "靈田瞬收符", double_harvest: "收成雙倍符",
  farm_protection_1h: "農田 1 小時保護符", yellow_upgrade: "黃級盆栽升級符",
  mystic_upgrade: "玄級盆栽升級符", random_pot: "隨機盆栽",
};
const grades: Record<string, string> = { yellow: "黃", mystic: "玄", earth: "地", heaven: "天", immortal: "仙" };
const itemArt: Record<string, string> = {
  coins: "reward-coins.webp", instant_harvest: "instant-harvest.webp",
  double_harvest: "double-harvest.webp", farm_protection_1h: "farm-protection-1h.webp",
  yellow_upgrade: "yellow-upgrade.webp", mystic_upgrade: "mystic-upgrade.webp",
  spirit_sand: "蘊靈砂.png", jade_marrow: "九霄玉髓.png",
  random_pot_yellow: "random-yellow-pot.webp", random_pot_earth: "random-earth-pot.png",
};
// Crop the original approved illustrations in place; no derived image file.
const panelDetails: Record<string, string> = {
  crystals: "1294 192 70 83", perfect_attendance_badge: "1213 737 66 55",
  random_pot_mystic: "301 582 111 57",
};
const planterPreview: Record<string, string> = { heaven: "1-4.webp", immortal: "1-5.webp" };

const rewardLabel = (item: string, grade?: string) =>
  item === "random_pot" && grade && grades[grade] ? `隨機${grades[grade]}級盆栽` : labels[item] ?? item;
function rewardIcon(item: string, grade?: string) {
  const key = item === "random_pot" ? `${item}_${grade ?? ""}` : item;
  const file = itemArt[key];
  const plant = item === "random_pot" && grade ? planterPreview[grade] : undefined;
  const detail = panelDetails[key];
  if (file || plant) return <img className="farm-signin-mobile-art" alt="" data-reward-art={key}
    src={`${import.meta.env.BASE_URL}images/${file ? `farm/items/${file}` : `plants/${plant}`}`} />;
  if (detail) return <svg className="farm-signin-mobile-art" data-reward-art={key}
    viewBox={detail} focusable="false" aria-hidden="true">
    <image href={signInPanelArt} width="1536" height="1024" />
  </svg>;
  return null;
}

type Props = {
  snapshot: SignInSnapshot;
  busy: boolean;
  onToday: () => void;
  onMakeup: (day: number) => void;
  onPerfect: () => void;
  onClose: () => void;
};
export function FarmSignInV21Panel(props: Props) {
  const { snapshot, busy, onToday, onMakeup, onPerfect, onClose } = props;
  const progress = snapshot.progress;
  if (!progress?.rewardSnapshot || !progress.perfect) return null;
  const nextDay = snapshot.nextMakeupDay;
  const data: SignInRewardPreviewData = {
    cycleNumber: progress.cycleNumber, completedCycles: progress.completedCycles,
    makeupCreditsAvailable: snapshot.makeupCreditsAvailable ?? 0,
    signedDays: snapshot.signedDays ?? [], makeupDays: snapshot.makeupDays ?? [],
    daily: progress.rewardSnapshot.daily, perfect: progress.perfect,
    perfectCycleNumber: progress.perfectCycleNumber ?? undefined,
  };
  return (
    <>
      <FarmSignInDesktopArt {...props} data={data} label={rewardLabel} icon={rewardIcon} />
      <div className="farm-signin-v21-panel farm-signin-mobile-layout">
        <header>
          <h2><img className="farm-signin-mobile-title-art" alt="" src={`${import.meta.env.BASE_URL}images/farm/30-day-signin-icon.png`} />30 日簽到</h2>
          <button type="button" onClick={onClose}>關閉</button>
        </header>
        <FarmSignInRewardPreview data={data} rewardLabel={rewardLabel} rewardIcon={rewardIcon} />
        <footer>
          <button type="button" disabled={busy || !snapshot.todayClaimable} onClick={onToday}>簽到</button>
          <button type="button" disabled={busy || nextDay == null || !snapshot.makeupClaimable || snapshot.nextMakeupRewardSupported === false}
            onClick={() => { if (nextDay != null) onMakeup(nextDay); }}>補簽 <output aria-label="剩餘補簽次數" aria-live="polite">{data.makeupCreditsAvailable}</output> 次</button>
          <button type="button" disabled={busy || !snapshot.perfectAttendanceReady} onClick={onPerfect}>領取全勤</button>
        </footer>
      </div>
    </>
  );
}
