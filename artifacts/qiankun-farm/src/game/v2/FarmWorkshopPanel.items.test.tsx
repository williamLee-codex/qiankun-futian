// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent, cleanup, within } from "@testing-library/react";
import { FarmWorkshopPanel } from "./FarmWorkshopPanel";
import { FARM_V2_PETS } from "./petRuntime";
import type { WorkshopWarehouse } from "./workshopRuntime";

afterEach(cleanup);
const warehouse: WorkshopWarehouse = {
  seeds: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 },
  crops: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 },
  workshop: {
    pots: [],
    decor: [],
    potGallery: {},
    decorGallery: {},
    materials: { 蘊靈砂: 5, 九霄玉髓: 4 },
    petFood: 2,
    formations: [
      { id: "FORMATION_PREMIUM_V2", expiresAt: null },
      { id: "FORMATION_ACHIEVEMENT_01", expiresAt: Date.now() + 86400000 },
    ],
    activeFormation: "FORMATION_PREMIUM_V2",
  },
};

describe("Qiankun bag game-style grid", () => {
  it("renders material slots as grid items with counts", () => {
    const html = render(
      <FarmWorkshopPanel tab="乾坤寶囊" warehouse={warehouse} busy={false} transact={async () => true} />,
    );
    const list = screen.getByRole("list", { name: "材料背包格子" });
    expect(list.querySelectorAll('[role="listitem"]')).toHaveLength(2);
    expect(screen.getByText("蘊靈砂")).toBeTruthy();
    expect(screen.getByText("×5")).toBeTruthy();
    cleanup();
  });
});

describe("Pets card catalogue", () => {
  it("shows every pet with unlock state and feed gating from server food", () => {
    render(
      <FarmWorkshopPanel
        tab="靈寵"
        warehouse={warehouse}
        busy={false}
        transact={async () => true}
        pets={{ owned: ["尋星犬"], activePetId: "尋星犬", activeUntil: Date.now() + 3600000 }}
      />,
    );
    const catalogue = screen.getByRole("list", { name: "靈獸圖鑑" });
    expect(catalogue.querySelectorAll('[role="listitem"]')).toHaveLength(1);
    for (const pet of FARM_V2_PETS) expect(screen.getByRole("button", { name: pet.id })).toBeTruthy();
    expect(screen.getByText("守護中")).toBeTruthy();
    // 尋星犬 (1 food) is feedable with 2 food in stock; 辟邪狻猊 is not owned yet.
    expect(screen.getByRole("button", { name: "餵食" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "辟邪狻猊" }));
    expect(screen.getByRole("button", { name: /取得/ })).toBeTruthy();
    cleanup();
  });

  it("shows the selected pet description beside its operations", () => {
    render(
      <FarmWorkshopPanel tab="靈寵" warehouse={warehouse} busy={false} transact={async () => true} pets={{ owned: [], activePetId: null, activeUntil: null }} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "乾坤麒麟" }));
    expect(screen.getByLabelText("乾坤麒麟靈獸新版能力")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "尋星犬" }));
    expect(screen.queryByLabelText("乾坤麒麟靈獸新版能力")).toBeNull();
    expect(screen.getByLabelText("尋星犬靈獸新版能力")).toBeTruthy();
    expect(screen.getAllByAltText("尋星犬立繪")).toHaveLength(1);
    cleanup();
  });
});

describe("Formation item cards", () => {
  it("lists owned formations with expiry, equip state and equip/unequip actions", () => {
    const transact = vi.fn(async () => true);
    render(<FarmWorkshopPanel tab="護陣" warehouse={warehouse} busy={false} transact={transact} />);
    const list = screen.getByRole("list", { name: "持有靈陣" });
    const picker = screen.getByRole("combobox", { name: "選擇持有靈陣" });
    expect(within(picker).getAllByRole("option")).toHaveLength(2);
    expect(within(list).getAllByRole("listitem")).toHaveLength(1);
    expect(within(list).getByText("永久有效")).toBeTruthy();
    expect(within(list).getByText("裝備中")).toBeTruthy();
    fireEvent.click(within(list).getByRole("button", { name: /^卸下護陣$/ }));
    expect(transact).toHaveBeenCalledWith({ kind: "switchFormation", formationId: null });
    fireEvent.change(picker, { target: { value: "FORMATION_ACHIEVEMENT_01" } });
    expect(within(list).getByText(/有效至/)).toBeTruthy();
    fireEvent.click(within(list).getByRole("button", { name: /^裝備護陣$/ }));
    expect(transact).toHaveBeenCalledWith({ kind: "switchFormation", formationId: "FORMATION_ACHIEVEMENT_01" });
    cleanup();
  });
});

describe("Individual scene pet selection", () => {
  it.each(FARM_V2_PETS)("keeps $id description without duplicate character artwork", pet => {
    render(<FarmWorkshopPanel tab="靈寵" petId={pet.id} warehouse={warehouse} busy={false} transact={async()=>true} pets={{owned:[pet.id],activePetId:null,activeUntil:null}} />);
    const list=screen.getByRole("list",{name:"靈獸圖鑑"});
    expect(list.querySelectorAll('[role="listitem"]')).toHaveLength(1);
    expect(screen.queryByAltText(`${pet.id}正式角色圖片`)).toBeNull();
    expect(screen.queryByAltText(`${pet.id}正式能力說明圖`)).toBeNull();
    expect(screen.getAllByAltText(`${pet.id}立繪`)).toHaveLength(1);
    expect(screen.getByLabelText(`${pet.id}靈獸新版能力`)).toBeTruthy();
    for(const other of FARM_V2_PETS.filter(item=>item.id!==pet.id)) expect(screen.queryByLabelText(`${other.id}靈獸新版能力`)).toBeNull();
    cleanup();
  });
});
