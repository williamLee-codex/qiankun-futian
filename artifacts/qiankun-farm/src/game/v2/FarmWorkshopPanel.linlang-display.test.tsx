// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { FarmWorkshopPanel } from "./FarmWorkshopPanel";
import { workshopState, type WorkshopWarehouse } from "./workshopRuntime";

afterEach(cleanup);
const original = { crops: {}, seeds: {} } as unknown as WorkshopWarehouse;
const warehouse = { ...original, workshop: { ...workshopState(original), decorMode: "manual" as const } };

it("does not show new display controls when off", () => {
  const transact = vi.fn(async () => true);
  render(<FarmWorkshopPanel tab="洞府" warehouse={warehouse} busy={false} transact={transact} />);
  expect(screen.queryByRole("group", { name: "琳琅閣陳設模式" })).toBeNull();
  expect(transact).not.toHaveBeenCalled();
});

it("uses only the current confirmed mode, sends a scoped command and never changes state optimistically", () => {
  const transact = vi.fn(async () => true);
  const view=render(<FarmWorkshopPanel tab="洞府" warehouse={warehouse} busy={false} transact={transact} linlangDisplayEnabled />);
  const group=within(screen.getByRole("group", { name: "琳琅閣陳設模式" }));
  expect(group.getByRole("button",{name:"自行陳設"}).getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(group.getByRole("button",{name:"自動陳設"}));
  expect(transact).toHaveBeenCalledExactlyOnceWith({kind:"setDecorMode",mode:"auto"});
  expect(group.getByRole("button",{name:"自動陳設"}).getAttribute("aria-pressed")).toBe("false");
  view.rerender(<FarmWorkshopPanel tab="洞府" warehouse={{...warehouse,workshop:{...warehouse.workshop,decorMode:"auto"}}}
    busy={true} transact={transact} linlangDisplayEnabled />);
  expect(group.getByRole("button",{name:"自動陳設"}).getAttribute("aria-pressed")).toBe("true");
  expect(group.getByRole("button",{name:"不陳設"}).matches(":disabled")).toBe(true);
});
it("keeps a receipted expanded decoration manageable when commerce is switched off independently", () => {
  const transact=vi.fn(async()=>true);
  const decor=[{id:"owned-expanded",catalogId:"DF019",slot:null,acquiredAt:2}];
  const owned = { ...warehouse, workshop: { ...warehouse.workshop, decor, decorGallery: {DF019:2} } };
  const view=render(<FarmWorkshopPanel tab="洞府" warehouse={owned} busy={false} transact={transact} linlangDisplayEnabled />);
  expect(screen.getByText("星軌天儀",{exact:true})).toBeTruthy();
  expect(screen.queryByRole("button",{name:"購買星軌天儀"})).toBeNull();
  view.rerender(<FarmWorkshopPanel tab="洞府" warehouse={{...owned,workshop:{...owned.workshop,decorGallery:{}}}}
    busy={false} transact={transact} linlangDisplayEnabled />);
  expect(screen.queryByText("星軌天儀",{exact:true})).toBeNull();
});
