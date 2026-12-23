// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FarmInventoryPanel } from "./FarmInventoryPanel";
import { FarmTerraceChestBag } from "./FarmTerraceChestBag";

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({matches:false,addEventListener() {},removeEventListener() {}}));
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable:true,value(this:HTMLDialogElement){this.open=true;} });
  Object.defineProperty(HTMLDialogElement.prototype, "close", { configurable:true,value(this:HTMLDialogElement){this.open=false;} });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const existing = {id:"old",category:"道具",name:"收成雙倍符",quantity:2,description:"原有道具"};
const chest = "凡藏天工寶箱";
it("shows only sealed totals before opening, in the real 宝囊 category, without replacing existing items", async () => {
  const read = vi.fn().mockResolvedValue({status:"ok",sealed:{F:2},totals:{T01:88}});
  const open = vi.fn();
  const use = vi.fn();
  render(<FarmInventoryPanel kind="treasure-bag" onClose={vi.fn()} items={[existing]} unavailable={false} canUse={()=>true} onUse={use}
    chestTab={<FarmTerraceChestBag transport={{read,open}} assetBase="/" />}/>);
  expect(read).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button",{name:/收成雙倍符/}));
  expect(use).toHaveBeenCalledWith(existing);
  fireEvent.click(screen.getByRole("button",{name:"寶箱"}));
  expect(await screen.findByText(chest+"：2 個")).toBeTruthy();
  expect(screen.queryByText(/天工保底符/)).toBeNull();
  expect(screen.queryByRole("button",{name:/收成雙倍符/})).toBeNull();
  expect(open).not.toHaveBeenCalled();
});
it("reuses the same request for an uncertain response, then opens the rest on a new request", async () => {
  const read = vi.fn().mockResolvedValueOnce({status:"ok",sealed:{F:2,L:0,X:0}})
    .mockResolvedValueOnce({status:"ok",sealed:{F:1,L:0,X:0}})
    .mockResolvedValueOnce({status:"ok",sealed:{F:0,L:0,X:0}});
  const open = vi.fn().mockRejectedValueOnce(new Error()).mockResolvedValue({status:"opened",items:[{}],totals:{T01:1}});
  render(<FarmTerraceChestBag transport={{read,open}} assetBase="/" />);
  await screen.findByText(chest+"：2 個");
  fireEvent.click(screen.getByRole("button",{name:"開啟一個"+chest}));
  fireEvent.click(await screen.findByRole("button",{name:"重試原開箱"}));
  expect(await screen.findByText(chest+"：1 個")).toBeTruthy();
  expect(screen.getByText("天工保底符 ×1")).toBeTruthy();
  expect(open.mock.calls[0][0]).toEqual(open.mock.calls[1][0]);
  fireEvent.click(screen.getByRole("button",{name:"開啟全部"+chest}));
  await screen.findByText(chest+"：0 個");
  expect(open.mock.calls[2][0]).toMatchObject({tier:"F",mode:"all"});
  expect(open.mock.calls[2][0].id).not.toBe(open.mock.calls[0][0].id);
  await waitFor(()=>expect((screen.getByRole("button",{name:"開啟全部"+chest}) as HTMLButtonElement).disabled).toBe(true));
});
it("restores a persisted command before allowing another chest and refreshes authoritative holdings after confirmation", async () => {
  const command={tier:"F",mode:"all",id:"12345678-1234-1234-1234-123456789abc"} as const;
  const read=vi.fn().mockResolvedValue({status:"ok",sealed:{F:2,L:1,X:0}});
  const open=vi.fn().mockResolvedValue({status:"opened",items:[],totals:{}});
  const pending=vi.fn().mockResolvedValue(command);
  const committed=vi.fn();
  render(<FarmTerraceChestBag transport={{read,open,pending}} assetBase="/" artwork onCommitted={committed}/>);
  await screen.findByText(chest+"：2 個");
  expect((screen.getByRole("button",{name:"開啟一個"+chest}) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(await screen.findByRole("button",{name:"重試原開箱"}));
  await waitFor(()=>expect(committed).toHaveBeenCalledTimes(1));
  expect(open).toHaveBeenCalledWith(command);
  expect(read).toHaveBeenCalledTimes(2);
});
