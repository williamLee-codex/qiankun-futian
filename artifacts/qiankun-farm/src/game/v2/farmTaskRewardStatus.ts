import type {DailyActivitySnapshot} from "./dailyActivityTypes";
import type {FarmRecurringTaskSnapshot} from "./recurringTaskTypes";

const DAY=86_400_000, FARM_SHIFT=3*3_600_000;
const allowedWeeklyIds=new Set(["visit","borrow","feed","talisman","synthesize","assist","all"]);
const weeklyRewardItems=new Set(["coins","farm_protection_1h","double_harvest","instant_harvest","random_yellow_pot","spirit_sand","jade_marrow"]);

/** Formal reward RPCs use Asia/Taipei with a 05:00 daily cutover. */
export function farmTaskPeriods(now=Date.now()) {
  const date=new Date(now+FARM_SHIFT);
  const midnight=Date.UTC(date.getUTCFullYear(),date.getUTCMonth(),date.getUTCDate());
  const monday=midnight-((date.getUTCDay()+6)%7)*DAY;
  return {day:new Date(midnight).toISOString().slice(0,10),week:new Date(monday).toISOString().slice(0,10),nextCutover:midnight+DAY-FARM_SHIFT};
}
const snapshotStatuses=new Set(["ready","claimed","already_claimed","period_changed","locked"]);

export function validDailyTaskSnapshot(snapshot:DailyActivitySnapshot|null|undefined,day=farmTaskPeriods().day):snapshot is DailyActivitySnapshot {
  return !!snapshot&&snapshotStatuses.has(snapshot.status)&&snapshot.day===day&&Array.isArray(snapshot.tasks)&&snapshot.tasks.length===6&&Array.isArray(snapshot.milestones)&&snapshot.milestones.length===3&&
    [30,60,100].every(activity=>snapshot.milestones.some(row=>row?.activity===activity&&typeof row.eligible==="boolean"&&typeof row.claimed==="boolean"));
}
export function validWeeklyTaskSnapshot(snapshot:FarmRecurringTaskSnapshot|null|undefined,week=farmTaskPeriods().week):snapshot is FarmRecurringTaskSnapshot {
  return !!snapshot&&snapshotStatuses.has(snapshot.status)&&snapshot.weeklyKey===week&&Array.isArray(snapshot.weekly);
}
export function hasDailyTaskReward(snapshot:DailyActivitySnapshot|null|undefined,day=farmTaskPeriods().day) {
  return validDailyTaskSnapshot(snapshot,day)&&snapshot.milestones.some(row=>row.eligible===true&&row.claimed===false);
}
export function hasWeeklyTaskReward(snapshot:FarmRecurringTaskSnapshot|null|undefined,week=farmTaskPeriods().week) {
  // The old API's hasUnclaimed includes retired daily rows; the current
  // /tasks/claim rejects daily claims, which now use activity milestones.
  return validWeeklyTaskSnapshot(snapshot,week)&&(snapshot.weeklyClaimOpen??snapshot.weeklyLegacy===false)===true&&snapshot.weekly.some(row=>
    allowedWeeklyIds.has(row?.id)&&row.available===true&&row.complete===true&&row.eligible===true&&row.claimed===false&&weeklyRewardItems.has(row.reward?.item)&&Number.isSafeInteger(row.reward?.quantity)&&row.reward.quantity>0);
}
