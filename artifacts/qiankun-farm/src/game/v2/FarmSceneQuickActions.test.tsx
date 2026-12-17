// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { FarmSceneQuickActions } from "./FarmSceneQuickActions";
import type { Plot, CropId } from "../types";

afterEach(() => cleanup());

const cropIds: CropId[] = ["feicui", "youying", "yaozi", "yaojin", "zhusha", "heijin"];

function plots(ready: readonly number[], unlocked: readonly number[] = [1, 2, 3, 4, 5, 6]): Plot[] {
  return cropIds.map((cropId, id) => ({
    id,
    name: cropId,
    unlocked: unlocked.includes(id + 1),
    unlockCoins: null,
    unlockCrystals: null,
    state: ready.includes(id + 1) ? "ready" : "growing",
    plantCount: 2,
    growthEndTime: Date.now() + 30 * 60_000,
    maxSeeds: 2,
    cropId,
    cropName: cropId,
    seedName: cropId,
    cropEmoji: "",
    harvestCount: 2,
    seedBuyRate: "",
    growthHours: 1,
    yieldCrystal: false,
    readyAt: null,
    borrowable: false,
  }));
}

describe("Farm V2 scene quick actions", () => {
  it("batch harvests the front-row fields that hold mature crops", () => {
    const onAction = vi.fn();
    render(<FarmSceneQuickActions plots={plots([2, 6])} busy={false} onAction={onAction} />);
    expect(screen.getByRole("status").textContent).toBe("2 田成熟");
    fireEvent.click(screen.getByRole("button", { name: "一鍵收成（全田）" }));
    expect(onAction).toHaveBeenCalledWith("harvest");
  });

  it("names the single mature field so the player knows which row is ready", () => {
    render(<FarmSceneQuickActions plots={plots([6])} busy={false} onAction={() => {}} />);
    expect(screen.getByRole("status").textContent).toBe("6 田成熟");
  });

  it("stays out of the scene while nothing is ready", () => {
    const { container } = render(<FarmSceneQuickActions plots={plots([])} busy={false} onAction={() => {}} />);
    expect(container.innerHTML).toBe("");
  });

  it("keeps the unlock gate: no batch harvest until the third field is unlocked", () => {
    render(<FarmSceneQuickActions plots={plots([2], [1, 2])} busy={false} onAction={() => {}} />);
    expect(screen.queryByRole("button", { name: "一鍵收成（全田）" })).toBeNull();
  });

  it("disables every shortcut while a request is running", () => {
    render(<FarmSceneQuickActions plots={plots([2, 6])} busy onAction={() => {}} />);
    for (const button of screen.getAllByRole("button"))
      expect((button as HTMLButtonElement).disabled).toBe(true);
  });
});
