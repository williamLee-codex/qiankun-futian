// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FarmMysticPotUpgradeDialog } from "./FarmMysticPotUpgradeDialog";
import type { PotAsset } from "./workshopRuntime";

const pot = (id: string, species: number, grade: string): PotAsset =>
  ({ id, species, grade, displayed: false } as PotAsset);

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("HTMLDialogElement", class { showModal() {} close() {} });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("升級符適用盆栽", () => {
  const owned = [
    pot("y1", 1, "黃"), pot("m1", 1, "玄"), pot("m2", 2, "玄"), pot("m6", 6, "玄"),
    pot("e3", 3, "地"), pot("t4", 4, "天"),
  ];

  it.each([
    ["yellow_upgrade", "黃", ["y1"]],
    ["mystic_upgrade", "玄", ["m1", "m2", "m6"]],
    ["earth_upgrade", "地", ["e3"]],
  ] as const)("%s offers only the %s pots, across every species", (item, _grade, expected) => {
    render(<FarmMysticPotUpgradeDialog item={item} pots={owned} onClose={vi.fn()} onUpgrade={vi.fn()} />);
    const select = screen.getByRole("combobox") as HTMLSelectElement;
    expect([...select.options].map(option => option.value).filter(Boolean)).toEqual(expected);
  });

  it("upgrades the pot the player picked", async () => {
    const upgrade = vi.fn().mockResolvedValue(undefined);
    render(<FarmMysticPotUpgradeDialog item="mystic_upgrade" pots={owned} onClose={vi.fn()} onUpgrade={upgrade} />);
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "m6" } });
    fireEvent.click(screen.getByRole("button", { name: "使用 1 張升級符" }));
    await vi.waitFor(() => expect(upgrade).toHaveBeenCalledWith("m6"));
  });
});
