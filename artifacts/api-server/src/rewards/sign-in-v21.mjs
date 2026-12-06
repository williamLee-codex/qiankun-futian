import catalog from "./sign-in-v21.json" with { type: "json" };

export function rewardStage(ordinal) {
  if (!Number.isSafeInteger(ordinal) || ordinal < 1) {
    throw new RangeError("The reward ordinal must be a positive integer");
  }
  return catalog.stageStarts.findLastIndex((start) => ordinal >= start) + 1;
}

function stageIndex(stage) {
  if (!Number.isInteger(stage) || stage < 1 || stage > catalog.stageStarts.length) {
    throw new RangeError("Unknown sign-in reward stage");
  }
  return stage - 1;
}

export function dailyReward(stage, day) {
  if (!Number.isInteger(day) || day < 1 || day > catalog.daily.length) {
    throw new RangeError("Unknown sign-in day");
  }
  const row = catalog.daily[day - 1];
  return { item: row.item, ...row.stages[stageIndex(stage)] };
}

export function perfectReward(stage) {
  return { ...catalog.perfect[stageIndex(stage)] };
}
