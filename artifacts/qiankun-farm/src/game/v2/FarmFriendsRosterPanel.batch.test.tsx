// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { FarmFriendsRosterPanel } from "./FarmFriendsRosterPanel";
import type { FarmFriendsRosterData, FarmFriendsRosterRow } from "./friendsRosterModel";

const row = (index: number): FarmFriendsRosterRow => ({
  id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
  displayName: `仙友${index}`,
  relationship: null,
  farmerActive: true,
  activeDays: 1,
  lastFarmLogin: Date.now(),
  avatarPath: null,
  lands: [true, true, true, true, true, true],
  active: [null, null, null, null, null, null],
  canBorrow: true,
  canAssist: true,
});

function roster(count: number, unverifiedCount = false): FarmFriendsRosterData {
  return {
    friends: Array.from({ length: count }, (_, index) => row(index + 1)),
    farmDates: ["2026-12-17"],
    capacity: unverifiedCount ? null : 60,
    points: null,
    pointLimit: null,
    invited: null,
    visited: null,
    borrowed: null,
    assisted: null,
    operationDailyLimit: null,
    invitationEnabled: true,
  };
}

function renderRoster(data: FarmFriendsRosterData, onBatch = vi.fn(), hasPending = () => false) {
  render(
    <FarmFriendsRosterPanel
      data={data}
      mode="desktop"
      page={1}
      query=""
      statsVerified
      busy={false}
      batch={{ act: onBatch, pending: hasPending }}
      onAction={() => {}}
      onRefresh={() => {}}
      onPage={() => {}}
      onSearch={() => {}}
      onClose={() => {}}
      onInvite={() => {}}
    />,
  );
  const assist = document.querySelector<HTMLButtonElement>('[data-friend-batch="ASSIST"]')!;
  const borrow = document.querySelector<HTMLButtonElement>('[data-friend-batch="BORROW"]')!;
  return { assist, borrow, onBatch };
}

describe("仙緣閣 batch thresholds", () => {
  it("keeps both batch actions locked below 30 friends", () => {
    const { assist, borrow, onBatch } = renderRoster(roster(29));
    expect(assist.disabled).toBe(true);
    expect(borrow.disabled).toBe(true);
    expect(assist.getAttribute("data-batch-state")).toBe("locked");
    expect(assist.getAttribute("aria-label")).toContain("尚差 1 位");
    borrow.click();
    expect(onBatch).not.toHaveBeenCalled();
    cleanup();
  });

  it("opens one-click assist at 30 friends and keeps one-click borrow locked", () => {
    const { assist, borrow } = renderRoster(roster(30));
    expect(assist.disabled).toBe(false);
    expect(assist.getAttribute("data-batch-state")).toBe("open");
    expect(borrow.disabled).toBe(true);
    expect(borrow.getAttribute("aria-label")).toContain("尚差 20 位");
    cleanup();
  });

  it("still holds one-click borrow at 49 friends", () => {
    const { assist, borrow } = renderRoster(roster(49));
    expect(assist.disabled).toBe(false);
    expect(borrow.disabled).toBe(true);
    expect(borrow.getAttribute("aria-label")).toContain("尚差 1 位");
    cleanup();
  });

  it("opens one-click borrow at 50 friends and sends the request", () => {
    const { assist, borrow, onBatch } = renderRoster(roster(50));
    expect(assist.disabled).toBe(false);
    expect(borrow.disabled).toBe(false);
    borrow.click();
    expect(onBatch).toHaveBeenCalledWith("BORROW");
    cleanup();
  });

  it("locks the actions again as soon as the roster drops below the thresholds", () => {
    const { assist } = renderRoster(roster(31));
    expect(assist.disabled).toBe(false);
    cleanup();
    const dropped = renderRoster(roster(29));
    expect(dropped.assist.disabled).toBe(true);
    expect(dropped.borrow.disabled).toBe(true);
    cleanup();
  });

  it("keeps inviting friends outside the batch thresholds", () => {
    renderRoster(roster(0));
    const invite = screen.getByRole("button", { name: "一鍵邀請來訪" }) as HTMLButtonElement;
    expect(invite.disabled).toBe(false);
    cleanup();
  });

  it("reports an unverified roster without pretending the tier is met", () => {
    renderRoster(roster(40, true));
    const label = document.querySelector("[data-friend-threshold]")!;
    expect(label.getAttribute("data-friend-threshold")).toBe("assist-open");
    expect(screen.getByRole("button", { name: /一鍵借運/ }).hasAttribute("disabled")).toBe(true);
    cleanup();
  });
});

it("permits only a pending batch replay after the roster drops below its threshold", () => {
  const {assist,borrow,onBatch}=renderRoster(roster(29),vi.fn(),()=>true);
  expect(assist.disabled).toBe(false);
  expect(borrow.disabled).toBe(false);
  expect(assist.getAttribute("data-batch-state")).toBe("locked");
  assist.click();
  expect(onBatch).toHaveBeenCalledWith("ASSIST");
  cleanup();
});