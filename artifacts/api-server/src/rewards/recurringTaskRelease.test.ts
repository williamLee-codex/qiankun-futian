import {expect, it} from "vitest";
import { recurringTasksOpen, farmTaskRelease } from "./recurringTaskRelease";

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
