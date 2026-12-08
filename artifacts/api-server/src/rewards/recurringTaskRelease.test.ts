import {expect, it} from "vitest";
import {recurringTasksOpen} from "./recurringTaskRelease";

it("starts only on the configured Taipei Monday at 05:00 and defaults closed", () => {
  expect(recurringTasksOpen(undefined, Date.parse("2026-12-07T00:00:00Z"))).toBe(false);
  expect(recurringTasksOpen("2026-12-06T20:00:00Z", Date.parse("2026-12-07T00:00:00Z"))).toBe(false);
  expect(recurringTasksOpen("2026-12-06T21:00:00Z", Date.parse("2026-12-06T20:59:59.999Z"))).toBe(false);
  expect(recurringTasksOpen("2026-12-06T21:00:00Z", Date.parse("2026-12-06T21:00:00Z"))).toBe(true);
});
