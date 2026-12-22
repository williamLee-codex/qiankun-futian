/**
 * 建隊結果判讀。
 *
 * 只有伺服器回報 created、帶合法 teamId／week 且 charged 恰為 88 才算成立；
 * 其餘一律回報原因，不把「可能成功」當成成功。
 */
export type TeamCreateOutcome =
  | { ok: true; teamId: string; week: string; charged: 88; message: string }
  | { ok: false; status: string; message: string };

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const week = /^\d{4}-\d{2}-\d{2}$/;

export const CREATE_MESSAGES: Record<string, string> = {
  name_unverified: "隊名尚未通過審核。",
  name_taken: "隊名已被使用，請換一個。",
  team_limit: "本週已達三隊上限。",
  already_created: "本週已建立過隊伍。",
  weekly_closed: "本週建隊已關閉。",
  insufficient_farm_coins: "福田金幣不足 88。",
  identity_required: "登入狀態已失效，請重新進入農場。",
};

export function isTeamCreateDefiniteConflict(status: unknown): status is string {
  return typeof status === "string" && status !== "identity_required" &&
    Object.hasOwn(CREATE_MESSAGES, status);
}

export function interpretCreateResult(raw: unknown): TeamCreateOutcome {
  const value = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  if (value.status === "created"
    && typeof value.teamId === "string" && uuid.test(value.teamId)
    && typeof value.week === "string" && week.test(value.week)
    && value.charged === 88) {
    return { ok: true, teamId: value.teamId, week: value.week, charged: 88,
      message: "隊伍已建立，隊長入第 1 席，扣除 88 金幣。" };
  }
  if (typeof value.status === "string" && value.status !== "created") {
    return { ok: false, status: value.status,
      message: (Object.hasOwn(CREATE_MESSAGES, value.status) ? CREATE_MESSAGES[value.status] : undefined) ?? "未能確認建隊結果，請以同一筆重試。" };
  }
  return { ok: false, status: "unconfirmed", message: "未能確認建隊結果，請以同一筆重試。" };
}
