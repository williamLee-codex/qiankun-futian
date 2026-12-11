// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FarmMysticPotUpgradeDialog } from "./FarmMysticPotUpgradeDialog";
import type { PotAsset } from "./workshopRuntime";
import { planterUpgradeRules, type PlanterUpgradeItem } from "./planterUpgradeRules";

const pots = Array.from({length:6}, (_,i) => ({
  id: "pot-"+(i+1), species: i+1 as PotAsset["species"], grade: "\u9ec3" as const,
  acquiredAt: 30+i, displayed: i%2===0,
}));
afterEach(cleanup);
describe("planter upgrade selector", () => {
  it.each(Object.keys(planterUpgradeRules) as PlanterUpgradeItem[])("%s includes all six correct-tier species and excludes other grades", async (item) => {
    const rule=planterUpgradeRules[item];
    const upgrade = vi.fn(async () => {});
    const close = vi.fn();
    render(<FarmMysticPotUpgradeDialog item={item} pots={[...pots.map(pot=>({...pot,grade:rule.from})),{...pots[0],id:"wrong-grade",grade:rule.to}]} onClose={close} onUpgrade={upgrade} />);
    expect(screen.getByRole("heading",{name:rule.name})).toBeTruthy();
    const select = screen.getByRole("combobox",{name:`選擇${rule.from}級盆栽`});
    const confirm = screen.getByRole("button",{name:"使用 1 張升級符"});
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getAllByRole("option").map(o=>(o as HTMLOptionElement).value)).toEqual(["",...pots.map(p=>p.id)]);
    fireEvent.change(select,{target:{value:"pot-6"}});
    fireEvent.click(confirm);
    await waitFor(()=>expect(upgrade).toHaveBeenCalledWith("pot-6"));
    expect(upgrade).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
  });
  it("separates a displayed and stored Chaos Crystal of the same eligible tier", async () => {
    const upgrade = vi.fn(async () => {});
    render(<FarmMysticPotUpgradeDialog item="mystic_upgrade" pots={[
      {...pots[5], id:"crystal-show", grade:"玄", displayed:true},
      {...pots[5], id:"crystal-stored", grade:"玄", displayed:false},
      {...pots[5], id:"crystal-earth", grade:"地", displayed:false},
    ]} onClose={vi.fn()} onUpgrade={upgrade} />);
    const group = screen.getByRole("group", {name:"混沌晶華：2 盆，1 盆展示中"});
    expect(group.querySelectorAll("option")).toHaveLength(2);
    expect(screen.getByRole("option",{name:/展示中/})).toHaveProperty("value","crystal-show");
    expect(screen.getByRole("option",{name:/未展示/})).toHaveProperty("value","crystal-stored");
    expect(screen.queryByText(/地級 ·/)).toBeNull();
    fireEvent.change(screen.getByRole("combobox"),{target:{value:"crystal-stored"}});
    fireEvent.click(screen.getByRole("button",{name:"使用 1 張升級符"}));
    await waitFor(()=>expect(upgrade).toHaveBeenCalledExactlyOnceWith("crystal-stored"));
  });
  it("blocks duplicate clicks and confirms only after a valid response", async () => {
    let finish!: () => void;
    const upgrade = vi.fn(() => new Promise<void>(done => {finish=done;}));
    const close = vi.fn();
    render(<FarmMysticPotUpgradeDialog item="yellow_upgrade" pots={pots} onClose={close} onUpgrade={upgrade} />);
    fireEvent.change(screen.getByRole("combobox"),{target:{value:"pot-1"}});
    const confirm=screen.getByRole("button",{name:"使用 1 張升級符"});
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    expect(close).not.toHaveBeenCalled();
    expect(upgrade).toHaveBeenCalledTimes(1);
    finish();
    await waitFor(()=>expect(close).toHaveBeenCalledTimes(1));
  });
  it("does not send a request without an eligible pot", () => {
    const upgrade = vi.fn(async () => {});
    render(<FarmMysticPotUpgradeDialog item="yellow_upgrade" pots={[]} onClose={vi.fn()} onUpgrade={upgrade} />);
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.queryByRole("button",{name:"使用 1 張升級符"})).toBeNull();
    expect(upgrade).not.toHaveBeenCalled();
  });
});
