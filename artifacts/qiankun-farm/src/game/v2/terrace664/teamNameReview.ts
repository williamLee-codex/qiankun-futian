/**
 * 本地建隊前檢核。
 *
 * 只檢查傳輸層一定不合法的情況：型別、空白名稱、C0 控制字元。
 * 名稱長度、正規化、多語摺疊與唯一性屬既有核定範圍，由伺服器端的
 * approved_team_name_v1 判定（name_unverified / name_taken），本模組不自行
 * 制定任何長度或正規化規則，也不改寫玩家輸入的名稱。
 */
export type TeamNameReview =
  | { ok: true; name: string }
  | { ok: false; reason: "not_string" | "empty" | "control_char" };

export function reviewTeamName(raw: unknown): TeamNameReview {
  if (typeof raw !== "string") return { ok: false, reason: "not_string" };
  if (raw.trim().length === 0) return { ok: false, reason: "empty" };
  if (/[\u0000-\u001F\u007F]/.test(raw)) return { ok: false, reason: "control_char" };
  return { ok: true, name: raw };
}

/** 徽章範圍沿用伺服器既有契約（1–24），不在前端另立範圍。 */
export function reviewBadge(raw: unknown): raw is number {
  return typeof raw === "number" && Number.isInteger(raw) && raw >= 1 && raw <= 24;
}

export const TEAM_NAME_REVIEW_NOTICE: Record<Exclude<TeamNameReview, { ok: true }>["reason"], string> = {
  not_string: "隊名格式不正確。",
  empty: "請輸入隊名。",
  control_char: "隊名含有不可使用的控制字元。",
};
