import {expect, it} from "vitest";
import { recurringTasksOpen, farmTaskRelease, farmRewardTaskRelease, rewardTaskVisibility } from "./recurringTaskRelease";

it("starts only on the configured Taipei Monday at 05:00 and defaults closed", () => {
  expect(recurringTasksOpen(undefined, Date.parse("2026-12-07T00:00:00Z"))).toBe(false);
  expect(recurringTasksOpen("2026-12-06T20:00:00Z", Date.parse("2026-12-07T00:00:00Z"))).toBe(false);
  expect(recurringTasksOpen("2026-12-06T21:00:00Z", Date.parse("2026-12-06T20:59:59.999Z"))).toBe(false);
  expect(recurringTasksOpen("2026-12-06T21:00:00Z", Date.parse("2026-12-06T21:00:00Z"))).toBe(true);
});

it("daily may switch at any Taipei 05:00 without opening weekly", () => {
  const daily = "2026-12-08T21:00:00Z";
  const weekly = "2026-12-13T21:00:00Z";
  const at = Date.parse("2026-12-09T05:00:00+08:00");
  expect(farmTaskRelease(daily, weekly, at-1)).toEqual({daily:false,weekly:false});
  expect(farmTaskRelease(daily, weekly, at)).toEqual({daily:true,weekly:false});
  expect(farmTaskRelease(daily, weekly, Date.parse(weekly))).toEqual({daily:true,weekly:true});
  expect(farmTaskRelease("2026-12-08T20:59:00Z", weekly, at)).toEqual({daily:false,weekly:false});
  expect(farmTaskRelease("2026-02-29T21:00:00Z", weekly, at)).toEqual({daily:false,weekly:false});
});

it("keeps legacy daily rewards and shows the same weekly progress immediately without early claim", () => {
  const date = "2026-12-13T21:00:00Z";
  const before = farmRewardTaskRelease(date, Date.parse("2026-12-09T05:00:00+08:00"));
  const after = farmRewardTaskRelease(date, Date.parse(date));
  const snapshot = { daily: [{eligible: true}], weekly: [{id: "visit", progress: 10, eligible: true, claimed: false},
    {id: "feed", progress: 5, claimed: true}], weeklyKey: "2026-12-07" };
  expect(before).toEqual({daily:false,weekly:false,weeklyVisible:true});
  expect(after).toEqual({daily:false,weekly:true,weeklyVisible:true});
  expect(farmRewardTaskRelease(undefined, Date.parse(date)).weeklyVisible).toBe(false);
  expect(rewardTaskVisibility(snapshot,before)).toMatchObject({daily:[],weeklyKey:"2026-12-07",hasUnclaimed:false,
    weeklyClaimOpen:false,weekly:[{id:"visit",progress:10,eligible:false},{id:"feed",progress:5,claimed:true}]});
  expect(rewardTaskVisibility(snapshot,after)).toMatchObject({daily:[],weeklyClaimOpen:true,hasUnclaimed:true,
    weekly:[{id:"visit",progress:10,eligible:true},{id:"feed",progress:5,claimed:true}]});
});
