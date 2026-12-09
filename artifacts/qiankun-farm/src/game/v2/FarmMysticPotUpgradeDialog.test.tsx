// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FarmMysticPotUpgradeDialog } from "./FarmMysticPotUpgradeDialog";
import type { PotAsset } from "./workshopRuntime";

const pots = Array.from({length:6}, (_,i) => ({
  id: "pot-"+(i+1), species: i+1 as PotAsset["species"], grade: "\u9ec3" as const,
  acquiredAt: 30+i, displayed: i%2===0,
}));
afterEach(cleanup);
describe("mystic pot upgrade selector", () => {
  it("includes all six Yellow species and excludes higher grades", async () => {
    const upgrade = vi.fn(async () => {});
    const close = vi.fn();
    render(<FarmMysticPotUpgradeDialog pots={[...pots,{...pots[0],id:"non-yellow",grade:"\u7384"}]} onClose={close} onUpgrade={upgrade} />);
    const select = screen.getByRole("combobox");
    const confirm = screen.getByRole("button",{name:"使用 1 張升級符"});
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getAllByRole("option").map(o=>(o as HTMLOptionElement).value)).toEqual(["",...pots.map(p=>p.id)]);
    fireEvent.change(select,{target:{value:"pot-6"}});
    fireEvent.click(confirm);
    await waitFor(()=>expect(upgrade).toHaveBeenCalledWith("pot-6"));
    expect(upgrade).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
  });
  it("does not send a request without an eligible pot", () => {
    const upgrade = vi.fn(async () => {});
    render(<FarmMysticPotUpgradeDialog pots={[]} onClose={vi.fn()} onUpgrade={upgrade} />);
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.queryByRole("button",{name:"使用 1 張升級符"})).toBeNull();
    expect(upgrade).not.toHaveBeenCalled();
  });
});
