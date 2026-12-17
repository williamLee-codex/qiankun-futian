/**
 * 仙緣閣 friend-count thresholds. The two numbers come from the approved
 * 乾坤福田 V2 specification (30 位 / 50 位), never from the server response,
 * so the judgement is identical on desktop, mobile and in tests.
 */
export const FARM_FRIEND_THRESHOLD_OPEN = 30;
export const FARM_FRIEND_THRESHOLD_FULL = 50;

export type FarmFriendThresholdState = {
  count: number;
  /** 30 位：仙緣閣批次操作的最低仙友人數。 */
  openMet: boolean;
  /** 50 位：仙緣圓滿。 */
  fullMet: boolean;
  remainingToOpen: number;
  remainingToFull: number;
  label: string;
};

function count(value: unknown): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : 0;
}

export function farmFriendThreshold(count_: unknown): FarmFriendThresholdState {
  const value = count(count_);
  const openMet = value >= FARM_FRIEND_THRESHOLD_OPEN;
  const fullMet = value >= FARM_FRIEND_THRESHOLD_FULL;
  const remainingToOpen = Math.max(0, FARM_FRIEND_THRESHOLD_OPEN - value);
  const remainingToFull = Math.max(0, FARM_FRIEND_THRESHOLD_FULL - value);
  return {
    count: value,
    openMet,
    fullMet,
    remainingToOpen,
    remainingToFull,
    label: fullMet
      ? `仙緣圓滿（${value} 位）`
      : openMet
        ? `已達 ${FARM_FRIEND_THRESHOLD_OPEN} 位，再 ${remainingToFull} 位圓滿`
        : `尚差 ${remainingToOpen} 位開啟仙緣閣批次操作`,
  };
}

/** Batch controls stay disabled until the open threshold is met. */
export function farmFriendBatchEnabled(count_: unknown, busy = false): boolean {
  return !busy && farmFriendThreshold(count_).openMet;
}
