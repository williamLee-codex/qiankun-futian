from pathlib import Path
import hashlib, shutil

root=Path.home()
out=root/'terrace-final-read-20261224'
source=root/'farm-merit-canonical-fix-20261224'/'artifacts/qiankun-farm/src/game/v2/terrace664'
runtime=root/'farm-merit-runtime-prebuilt-20261224/.vercel/output/functions/api/index.func/dist/serverless.mjs'

def once(s,a,b):
    assert s.count(a)==1, a
    return s.replace(a,b,1)

s=runtime.read_text(encoding='utf-8')
start=s.index('// src/routes/farm-v2-native-terrace-boards.ts')
end=s.index('// src/routes/farm-v2-terrace-chest.ts',start)
chunk=s[start:end]
chunk=once(chunk,'function safeNativeBoardReply(value) {', '''function safeNativeBoardEpochReply(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  if (Object.keys(value).sort().join(",") !== "available_from,status,week" || value.status !== "awaiting_epoch") return false;
  return [value.week,value.available_from].every(d => typeof d === "string" && /^\\d{4}-\\d{2}-\\d{2}$/.test(d) && Number.isFinite(Date.parse(d)) && new Date(d).toISOString().slice(0,10) === d) && value.available_from > value.week;
}
function safeNativeBoardReply(value) {''')
chunk=once(chunk,'safeNativeBoardReply(reply[0].result)) {','(safeNativeBoardReply(reply[0].result) || safeNativeBoardEpochReply(reply[0].result))) {')
(out/'board-route-candidate.mjs').write_text(chunk,encoding='utf-8')
s=s[:start]+chunk+s[end:]
start=s.index('// src/routes/farm-v2-terrace-grid.ts')
end=s.index('// src/routes/farm-v2-terrace-manual-tap.ts',start)
grid=s[start:end]
grid=once(grid,'function safeSnapshot(value, actor) {','''function safeTerraceDisplayName(v) {
  return v == null || (typeof v === "string" && v.trim() === v && v.length >= 1 && v.length <= 120 && !uuid12.test(v) && !/[\\u0000-\\u001f\\u007f@]/.test(v));
}
function safeTerracePowerPreview(v) {
  if(v==null)return true;
  if(!fields(v,["min","max","qualification_as_of","fresh"])||Object.keys(v).length!==4)return false;
  return Number.isSafeInteger(v.min)&&Number.isSafeInteger(v.max)&&v.min>=30&&v.max<=157&&v.min<=v.max&&typeof v.fresh==="boolean"&&typeof v.qualification_as_of==="string"&&/^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}Z$/.test(v.qualification_as_of)&&Number.isFinite(Date.parse(v.qualification_as_of))&&new Date(v.qualification_as_of).toISOString().replace(".000Z","Z")===v.qualification_as_of;
}
function safeSnapshot(value, actor) {''')
grid=once(grid,'[...common, "snapshot_kind"]','[...common, "snapshot_kind", "team_name"]')
grid=once(grid,'basicOnly ? ["seat", "role", "active"]','basicOnly ? ["seat", "role", "active", "display_name", "power_preview"]')
grid=once(grid,'(s) => s.active === true && ["captain"','(s) => s.active === true && safeTerraceDisplayName(s.display_name) && safeTerracePowerPreview(s.power_preview) && ["captain"')
grid=once(grid,'if (basicOnly && (!Array.isArray(raw.layers)','if (basicOnly && (!safeTerraceDisplayName(raw.team_name) || !Array.isArray(raw.layers)')
(out/'grid-route-candidate.mjs').write_text(grid,encoding='utf-8')
s=s[:start]+grid+s[end:]
(out/'serverless-candidate.mjs').write_text(s,encoding='utf-8')
t=(source/'terrace664Transport.ts').read_text(encoding='utf-8')
t=once(t,'export type TerraceBoardsSnapshot = {','export type TerraceBoardsSnapshot = {\n  awaitingEpoch?: { week: string; availableFrom: string };')
t=once(t,'  power: number | null;','  power: number | null;\n  powerPreview?: {min:number;max:number;qualificationAsOf:string;fresh:boolean};')
t=once(t,'  teamId?: string;\n  week: string;','  teamId?: string;\n  teamName?: string;\n  week: string;')
t=once(t,'function seats(value: unknown, basicOnly = false): TerraceSeat[] {','''function terraceDisplayName(v:unknown):string|undefined {
  return typeof v==="string"&&v.trim()===v&&v.length>=1&&v.length<=120&&!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v)&&!/[\\u0000-\\u001f\\u007f@]/.test(v)?v:undefined;
}
function seats(value: unknown, basicOnly = false): TerraceSeat[] {''')
t=once(t,'    const seat = object(entry);\n    return {','''    const seat = object(entry);
    const preview=basicOnly && seat.power_preview && typeof seat.power_preview==="object" && !Array.isArray(seat.power_preview) ? object(seat.power_preview):null;
    const powerPreview=preview&&Object.keys(preview).sort().join(",")==="fresh,max,min,qualification_as_of"&&typeof preview.min==="number"&&typeof preview.max==="number"&&Number.isSafeInteger(preview.min)&&Number.isSafeInteger(preview.max)&&preview.min>=30&&preview.max<=157&&preview.min<=preview.max&&typeof preview.fresh==="boolean"&&typeof preview.qualification_as_of==="string"&&/^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}Z$/.test(preview.qualification_as_of)&&Number.isFinite(Date.parse(preview.qualification_as_of))&&new Date(preview.qualification_as_of).toISOString().replace(".000Z","Z")===preview.qualification_as_of?{min:preview.min,max:preview.max,qualificationAsOf:preview.qualification_as_of,fresh:preview.fresh}:undefined;
    return {
      ...(powerPreview ? {powerPreview}: {}),''')
t=once(t,'occupant: basicOnly ? "已入席" : text(seat.occupant),','occupant: basicOnly ? (terraceDisplayName(seat.display_name)??"已入席") : text(seat.occupant),')
t=once(t,'...(source.teamId===undefined ? {} : {teamId:text(source.teamId)}),','...(source.teamId===undefined ? {} : {teamId:text(source.teamId)}),\n    ...(basicOnly&&terraceDisplayName(source.team_name) ? {teamName:terraceDisplayName(source.team_name)} : {}),')
t=once(t,'export function parseBoards(value: unknown): TerraceBoardsSnapshot {\n  const source = object(value);','''export function parseBoards(value: unknown): TerraceBoardsSnapshot {
  const source = object(value);
  if(source.status === "awaiting_epoch") {
    const week=source.week, availableFrom=source.available_from;
    const valid=(d:unknown):d is string=>typeof d==="string"&&/^\\d{4}-\\d{2}-\\d{2}$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
    if(Object.keys(source).sort().join(",")!=="available_from,status,week"||!valid(week)||!valid(availableFrom)||availableFrom<=week)throw Error("TERRACE_BOARD_EPOCH_FORMAT");
    return {awaitingEpoch:{week,availableFrom},harmony:[],craft:[],breach:[]};
  }
  if(source.status!==undefined||![source.harmony,source.craft,source.breach].every(Array.isArray))throw Error("TERRACE_BOARD_FORMAT");''')
(out/'terrace664Transport.ts').write_text(t,encoding='utf-8')
u=(source/'FarmTerrace664.tsx').read_text(encoding='utf-8')
u=once(u,'!boards ? "正在讀取三榜……" : "本週即時榜分，尚非結算發獎結果"','!boards ? "正在讀取三榜……" : boards.awaitingEpoch ? `本期榜分尚未啟榜，下期開放日期：${boards.awaitingEpoch.availableFrom}。不影響梯田正常遊玩。` : "本週即時榜分，尚非結算發獎結果"')
u=once(u,'boards ? "本週尚無名次" : "尚未確認"','boards?.awaitingEpoch ? "尚未啟榜" : boards ? "本週尚無名次" : "尚未確認"')
u=once(u,'<p>{snapshot?`已入席 ${snapshot.seats.length} 人`:"尚未確認隊伍資料"}</p>','{snapshot?.teamName&&<h3>{snapshot.teamName}</h3>}<p>{snapshot?`已入席 ${snapshot.seats.length} 人`:"尚未確認隊伍資料"}</p>')
u=once(u,'<span>戰力 {seat.power??"—"}{seat.active?"":"・未在席"}</span>','''<span>{seat.powerPreview ? <>{seat.powerPreview.fresh?"戰力預估":"上次核定戰力預估"} {seat.powerPreview.min}–{seat.powerPreview.max}<small className="terrace664__power-as-of">資格同步 {new Date(seat.powerPreview.qualificationAsOf).toLocaleString("zh-TW",{timeZone:"Asia/Taipei",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hour12:false})}</small></> : seat.power===null ? "戰力待同步" : `戰力 ${seat.power}`}{seat.active?"":"・未在席"}</span>''')
(out/'FarmTerrace664.tsx').write_text(u,encoding='utf-8')
print('runtime candidate digest:',hashlib.sha256((out/'serverless-candidate.mjs').read_bytes()).hexdigest())
