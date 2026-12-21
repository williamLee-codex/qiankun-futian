#!/usr/bin/env node
/**
 * 建隊前端接線的隔離 HTTP 驗收（交小威在隔離環境執行）。
 * 只讀環境變數，不內建帳密或伺服器位址：
 *   TERRACE_API_BASE / TERRACE_LAUNCH_TOKEN / TERRACE_APP_ORIGIN（選用）
 *   TERRACE_APPROVED_NAME / TERRACE_UNAPPROVED_NAME / TERRACE_SECOND_NAME（選用）
 */
const base = process.env.TERRACE_API_BASE;
const token = process.env.TERRACE_LAUNCH_TOKEN;
const origin = process.env.TERRACE_APP_ORIGIN;
if (!base || !token) { console.error("需要 TERRACE_API_BASE 與 TERRACE_LAUNCH_TOKEN"); process.exit(2); }
const path = "/api/farm/v2/terrace/team/create";
let failures = 0;
const pass = (name, detail = "") => console.log(`PASS ${name}${detail ? " " + detail : ""}`);
const fail = (name, detail = "") => { failures++; console.log(`FAIL ${name}${detail ? " " + detail : ""}`); };
async function post(body, requestId) {
  const res = await fetch(base + path, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}`,
      "x-request-id": requestId, ...(origin ? { origin } : {}) },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = { raw: text }; }
  return { status: res.status, json };
}
const rid = p => `${p}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
async function main() {
  const empty = await post({ name: "", badge: 1 }, rid("empty"));
  empty.status === 400 ? pass("1 非法名稱拒絕（空字串）", `http=${empty.status}`) : fail("1 非法名稱拒絕（空字串）", JSON.stringify(empty));
  const control = await post({ name: "a\u0000b", badge: 1 }, rid("ctrl"));
  control.status === 400 ? pass("1 非法名稱拒絕（控制字元）") : fail("1 非法名稱拒絕（控制字元）", JSON.stringify(control));
  const unapproved = await post({ name: process.env.TERRACE_UNAPPROVED_NAME ?? "未核定隊名", badge: 1 }, rid("unapproved"));
  unapproved.status === 409 && unapproved.json?.status === "name_unverified"
    ? pass("1 隊名審核拒絕", `status=${unapproved.json.status}`) : fail("1 隊名審核拒絕", JSON.stringify(unapproved));
  const name = process.env.TERRACE_APPROVED_NAME;
  if (!name) { fail("1 名稱重複拒絕", "缺少 TERRACE_APPROVED_NAME"); }
  else {
    const first = await post({ name, badge: 2 }, rid("dup1"));
    if (first.status === 200 && first.json?.status === "created" && first.json?.charged === 88) {
      pass("2 建隊成功且扣 88", `teamId=${first.json.teamId}`);
      const second = await post({ name, badge: 3 }, rid("dup2"));
      second.status === 409 && second.json?.status === "name_taken"
        ? pass("1 名稱重複拒絕", `status=${second.json.status}`) : fail("1 名稱重複拒絕", JSON.stringify(second));
      const replayId = rid("replay");
      const a = await post({ name: process.env.TERRACE_SECOND_NAME ?? name + "2", badge: 4 }, replayId);
      const b = await post({ name: process.env.TERRACE_SECOND_NAME ?? name + "2", badge: 4 }, replayId);
      a.json?.teamId && a.json.teamId === b.json?.teamId
        ? pass("4 重送取回原回執", `teamId=${a.json.teamId}`)
        : fail("4 重送取回原回執", `${JSON.stringify(a.json)} / ${JSON.stringify(b.json)}`);
    } else { fail("2 建隊成功且扣 88", JSON.stringify(first)); }
  }
  const third = await post({ name: name ?? "隊", badge: 1 }, rid("already"));
  third.status === 409 && third.json?.status === "already_created"
    ? pass("5 already_created 顯示既有隊伍", "前端應顯示本週已建立過隊伍並停止重試")
    : fail("5 already_created 顯示既有隊伍", JSON.stringify(third));
  console.log(failures === 0 ? "TEAM_CREATE_HTTP_ALL_PASS" : `TEAM_CREATE_HTTP_FAILURES=${failures}`);
  process.exit(failures === 0 ? 0 : 1);
}
main().catch(e => { console.error("TEAM_CREATE_HTTP_ERROR", e?.message ?? e); process.exit(3); });
