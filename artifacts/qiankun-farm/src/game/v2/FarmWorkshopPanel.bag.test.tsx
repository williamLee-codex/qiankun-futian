// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { FarmWorkshopPanel } from "./FarmWorkshopPanel";
import { FARM_V2_LANDS } from "./canonicalLandData";
import { POT_GRADES } from "./potRuntime";
import type { WorkshopWarehouse } from "./workshopRuntime";

const warehouse: WorkshopWarehouse = {
  seeds: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 },
  crops: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 },
  workshop: {
    pots: [],
    decor: [],
    potGallery: {},
    decorGallery: {},
    materials: { 蘊靈砂: 2, 九霄玉髓: 3 },
  },
};

describe("Farm workshop shortcut scope", () => {
  it("omits the shortcut row only for pot synthesis, leaving the scene's other panels intact", () => {
    const pots = renderToStaticMarkup(<FarmWorkshopPanel tab="盆栽" warehouse={warehouse} busy={false} transact={async () => true}/>);
    const cave = renderToStaticMarkup(<FarmWorkshopPanel tab="洞府" warehouse={warehouse} busy={false} transact={async () => true}/>);
    expect(pots).toContain("靈植合成圖鑑");
    expect(pots).not.toContain("<nav");
    expect(cave).toContain("<nav");
    expect(cave).toContain(">盆栽</button>");
  });
});

describe("Qiankun bag initial render", () => {
  it("renders seven categories and the server-derived material quantities", () => {
    const html = renderToStaticMarkup(
      <FarmWorkshopPanel
        tab="乾坤寶囊"
        warehouse={warehouse}
        busy={false}
        transact={async () => true}
      />,
    );
    expect((html.match(/aria-pressed=/g) ?? []).length).toBe(7);
    for (const name of ["材料", "碎片", "傢俱", "外型", "盆栽", "大陣", "其他"]) {
      expect(html).toContain(`>${name}</button>`);
    }
    expect(html).toMatch(/蘊靈砂<\/span>[\s\S]*?×2<\/strong>/);
    expect(html).toMatch(/九霄玉髓<\/span>[\s\S]*?×3<\/strong>/);
    expect(html).not.toContain("洞府</button>");
  });

  it("keeps the 36-pot inventory out of the bag and directs players to synthesis", () => {
    const html = renderToStaticMarkup(
      <FarmWorkshopPanel tab="乾坤寶囊" warehouse={warehouse} busy={false} transact={async () => true} />,
    );
    expect(html).not.toContain('aria-label="盆栽庫存格位"');
    expect(html).not.toContain("盆栽總數：");
    const view = render(<FarmWorkshopPanel tab="乾坤寶囊" warehouse={warehouse} busy={false} transact={async () => true} />);
    fireEvent.click(screen.getByRole("button", { name: "盆栽" }));
    expect(screen.getByRole("button", { name: "前往盆栽合成" })).toBeTruthy();
    view.unmount();
    cleanup();
  });

  it("defines 36 distinct species-and-grade slots", () => {
    const keys = FARM_V2_LANDS.flatMap((land) =>
      POT_GRADES.map((grade) => `${land.id}:${grade}`),
    );
    expect(keys).toHaveLength(36);
    expect(new Set(keys).size).toBe(36);
  });
});

it("does not reopen a formation panel from a workshop shortcut or the treasure bag",()=>{
  const r=render(<FarmWorkshopPanel tab="靈寵" warehouse={warehouse} busy={false} transact={async()=>true}/>);
  expect(screen.queryByRole("button",{name:/^護陣$/})).toBeNull();
  r.rerender(<FarmWorkshopPanel tab="乾坤寶囊" warehouse={warehouse} busy={false} transact={async()=>true}/>);
  fireEvent.click(screen.getByRole("button",{name:/^大陣$/}));
  expect(screen.getByText(/請進入洞府點選「靈陣」/)).toBeTruthy();
  expect(screen.queryByRole("button",{name:/前往護陣管理/})).toBeNull();
  r.unmount();
});
