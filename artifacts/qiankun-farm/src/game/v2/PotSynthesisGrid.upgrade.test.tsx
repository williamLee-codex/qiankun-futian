// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PotSynthesisGrid } from "./PotSynthesisGrid";
import type { WorkshopWarehouse } from "./workshopRuntime";
afterEach(cleanup);

const zero = {1:0,2:0,3:0,4:0,5:0,6:0};
const bag: WorkshopWarehouse = { seeds:zero, crops:zero, workshop:{
  pots:[
    { id:"yellow-on-display",species:1,grade:"黃",acquiredAt:1,displayed:true },
    { id:"yellow-spare",species:1,grade:"黃",acquiredAt:2,displayed:false },
    { id:"mystic-six",species:6,grade:"玄",acquiredAt:3,displayed:true },
  ], decor:[],potGallery:{},decorGallery:{},materials:{蘊靈砂:0,九霄玉髓:0}
}};
const base = {warehouse:bag,busy:false,readWallet:async()=>({coins:0}),transact:vi.fn(async()=>false)};
const stock={farm_protection_1h:0,double_harvest:0,instant_harvest:0,yellow_upgrade:3,mystic_upgrade:2,planterUpgradeUsable:true};

it("upgrades only the particular source pot selected in the synthesis panel, not a recipe transaction", async () => {
  const submit=vi.fn(async()=>{});
  render(<PotSynthesisGrid {...base} upgrade={{inventory:stock,submit}} />);
  const go = screen.getByRole("button",{name:/使用黃級盆栽升級符/}) as HTMLButtonElement;
  expect(go.textContent).toBe("使用升級符：剩餘 3 張");
  expect(go.disabled).toBe(true);
  fireEvent.change(screen.getByRole("combobox",{name:"指定要升級的盆栽"}),{target:{value:"yellow-spare"}});
  expect(go.disabled).toBe(false);
  fireEvent.click(go); fireEvent.click(go);
  await waitFor(()=>expect(submit).toHaveBeenCalledWith("yellow_upgrade","yellow-spare"));
  expect(submit).toHaveBeenCalledTimes(1);
  expect(base.transact).not.toHaveBeenCalled();
  expect(await screen.findByText(/已升為玄級/)).toBeTruthy();
});

it("opens a Mystical charm shortcut at an owned Mystical pot without debiting until confirmed", async () => {
  const submit=vi.fn(async()=>{});
  render(<PotSynthesisGrid {...base} upgrade={{inventory:stock,initialItem:"mystic_upgrade",submit}} />);
  expect(screen.getByRole("heading",{name:/混沌晶華.*玄階盆栽/})).toBeTruthy();
  expect(submit).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button",{name:/使用玄級盆栽升級符/}));
  await waitFor(()=>expect(submit).toHaveBeenCalledWith("mystic_upgrade","mystic-six"));
});

it("keeps the charm balance and shortcut visible but sends no request when the original backend is not ready", async () => {
  const submit=vi.fn(async()=>{});
  render(<PotSynthesisGrid {...base} upgrade={{inventory:{...stock,planterUpgradeUsable:false},submit}} />);
  expect(screen.getByText(/升級符 3 張/)).toBeTruthy();
  expect(screen.getByText(/暫未開放.*保留/)).toBeTruthy();
  expect(screen.queryByRole("button",{name:/使用黃級盆栽升級符/})).toBeNull();
  expect(submit).not.toHaveBeenCalled();
});
