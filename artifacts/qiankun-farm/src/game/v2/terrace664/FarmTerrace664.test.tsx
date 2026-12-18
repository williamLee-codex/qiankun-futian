// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { FarmTerrace664 } from "./FarmTerrace664";
import { createTerracePreviewTransport } from "./terrace664Preview";
import { TERRACE_LAYERS } from "./terrace664Spec";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function mount(options: Parameters<typeof createTerracePreviewTransport>[0] = {}) {
  const transport = createTerracePreviewTransport({ power: 106, seed: 77, ...options });
  render(<FarmTerrace664 transport={transport} assetBase="/" preview />);
  return transport;
}

describe("天工仙境 664 地圖", () => {
  it("opens on the first layer with the approved 靈障 total", async () => {
    mount();
    await waitFor(() => expect(screen.getByText(/1 \/ 12 層/)).toBeTruthy());
    expect(screen.getByText(/本層靈障 2440/)).toBeTruthy();
    expect(screen.getByRole("list", { name: "十二層進度" }).children).toHaveLength(12);
    expect(screen.getByText("隔離預覽")).toBeTruthy();
  });

  it("shows the authoritative grid without allowing any write on an unactivated deployment", async () => {
    const source = createTerracePreviewTransport({ power: 106, seed: 77 });
    const strike = vi.fn(source.strike), useDamage = vi.fn(source.useDamage);
    render(<FarmTerrace664 transport={{ ...source, strike, useDamage }} assetBase="/" />);
    const cells = await screen.findAllByRole("gridcell") as HTMLButtonElement[];
    expect(cells).toHaveLength(16);
    expect(cells.every(button => button.disabled)).toBe(true);
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(screen.getByText("目前僅可查看地形，尚未開放敲擊。")).toBeTruthy();
    fireEvent.click(cells[0]!);
    fireEvent.click(screen.getByRole("button", { name: "自動開荒" }));
    fireEvent.click(screen.getByRole("button", { name: "震山符" }));
    expect(strike).not.toHaveBeenCalled();
    expect(useDamage).not.toHaveBeenCalled();
  });

  it("strikes a water edge cell and locks the inland ones", async () => {
    mount();
    await waitFor(() => expect(screen.getAllByRole("gridcell").length).toBe(TERRACE_LAYERS[0].slots));
    const cells = screen.getAllByRole("gridcell") as HTMLButtonElement[];
    expect(cells.slice(12).every((cell) => cell.disabled)).toBe(true);
    const before = Number(cells[0].textContent);
    fireEvent.click(cells[0]);
    await waitFor(() => expect(screen.getByText(/破障 \d+，印記 \+/)).toBeTruthy());
    expect(before).toBeGreaterThan(0);
    await waitFor(() => {
      const cell = screen.getAllByRole("gridcell")[0];
      const remaining = cell.getAttribute("data-cleared") === "yes" ? 0 : Number(cell.textContent);
      expect(remaining).toBeLessThan(before);
    });
  });

  it("auto 開荒 strikes without picking a cell and reports the quota", async () => {
    mount();
    await waitFor(() => expect(screen.getByText(/今日敲擊：印記 3/)).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "自動開荒" }));
    await waitFor(() => expect(screen.getByText(/自動開荒：破障/)).toBeTruthy());
    await waitFor(() => expect(screen.getByText(/印記 2/)).toBeTruthy());
  });

  it("refuses a 破岩符 on soil and spends nothing", async () => {
    mount();
    await waitFor(() => expect(screen.getAllByRole("gridcell").length).toBe(TERRACE_LAYERS[0].slots));
    fireEvent.click(screen.getByRole("button", { name: "破岩符" }));
    const soil = (screen.getAllByRole("gridcell") as HTMLButtonElement[])
      .find((cell) => cell.getAttribute("aria-label")?.startsWith("荒土"))!;
    fireEvent.click(soil);
    await waitFor(() => expect(screen.getByText("破岩符只能用在岩石格")).toBeTruthy());
    expect(screen.getByText(/今日敲擊：印記 3/)).toBeTruthy();
  });

  it("hits at most three cells with a 震山符", async () => {
    mount();
    await waitFor(() => expect(screen.getAllByRole("gridcell").length).toBe(TERRACE_LAYERS[0].slots));
    fireEvent.click(screen.getByRole("button", { name: "震山符" }));
    await waitFor(() => expect(screen.getByText(/震山符：命中 [123] 格，共破障 [0-9]+/)).toBeTruthy(), { timeout: 3000 });
  });

  it("routes the two direct damage talismans to target selection and quake, not passive activation", async () => {
    const source = createTerracePreviewTransport({ power: 106, seed: 77 });
    const activate = vi.fn(source.activate), damage = vi.fn(source.useDamage);
    render(<FarmTerrace664 transport={{ ...source, activate, useDamage:damage }} assetBase="/" preview />);
    const rock = (await screen.findByText("天工破岩符")).closest("li")!;
    fireEvent.click(within(rock).getByRole("button", {name: "指定岩石"}));
    expect(within(rock).getByRole("button", {name:"指定岩石"}).getAttribute("aria-pressed")).toBe("true");
    expect(damage).not.toHaveBeenCalled();
    const quake = screen.getByText("天工震山符").closest("li")!;
    fireEvent.click(within(quake).getByRole("button", {name:"使用"}));
    await waitFor(() => expect(damage).toHaveBeenCalledWith(expect.objectContaining({id:"T06", slot:null})));
    expect(activate).not.toHaveBeenCalled();
  });

  it("keeps 共工神石 closed until the twelve layers are done", async () => {
    mount();
    await waitFor(() => expect(screen.getAllByRole("gridcell").length).toBe(TERRACE_LAYERS[0].slots));
    expect((screen.getByRole("button", { name: "共工神石" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows the three boards on demand", async () => {
    mount();
    fireEvent.click(screen.getByRole("tab", { name: "三榜" }));
    await waitFor(() => expect(screen.getAllByText("同心榜").length).toBeGreaterThan(0));
    expect(screen.getAllByText("天工榜").length).toBeGreaterThan(0);
    expect(screen.getAllByText("破障榜").length).toBeGreaterThan(0);
    expect(screen.getByText("核定門檻（僅顯示）")).toBeTruthy();
    expect(screen.getAllByText("2750").length).toBe(2);
    expect(screen.getAllByText("不新增")).toHaveLength(3);
  });

  it("shows the 尋寶 and 勳章 lines on demand", async () => {
    mount();
    fireEvent.click(screen.getByRole("tab", { name: "尋寶與勳章" }));
    await waitFor(() => expect(screen.getByText("天工尋寶")).toBeTruthy());
    expect(screen.getByText("破障勳章")).toBeTruthy();
  });

  it("automatically transposes the same terrain on resize and removes manual mode buttons", async () => {
    let change: (() => void) | undefined;
    const media = {matches:false,addEventListener:(_name:string,listener:()=>void)=>{change=listener;},removeEventListener:vi.fn()};
    vi.stubGlobal("matchMedia",()=>media);
    mount();
    await waitFor(() => expect(screen.getAllByRole("gridcell").length).toBe(TERRACE_LAYERS[0].slots));
    const contents = () => screen.getAllByRole("gridcell").map(cell=>cell.getAttribute("aria-label")).sort();
    const desktop = contents();
    expect(screen.getByRole("grid").parentElement?.dataset.layout).toBe("landscape");
    act(()=>{media.matches=true;change?.();});
    expect(screen.getByRole("grid").parentElement?.dataset.layout).toBe("portrait");
    expect(contents()).toEqual(desktop);
    expect(screen.queryByRole("button",{name:/桌機格線|手機格線/})).toBeNull();
  });

  it("shows the approved seat taps and inherit-the-seat rule", async () => {
    mount();
    await waitFor(() => expect(screen.getByText(/1 \/ 12 層/)).toBeTruthy());
    expect(await screen.findByText(/額度記在席位/)).toBeTruthy();
    expect(screen.getByText(/1\. 隊長.*每日 6 次（印記 3＋協力 3）/)).toBeTruthy();
    expect(screen.getByText(/2\. 副隊長.*每日 5 次（印記 3＋協力 2）/)).toBeTruthy();
    expect(screen.getByText(/4\. 監工.*每日 4 次（印記 3＋協力 1）/)).toBeTruthy();
    expect(screen.getByText(/滿編每日 160 次、每週 1120 次/)).toBeTruthy();
  });

  it("browses another layer on the sealed terrain, read-only", async () => {
    mount();
    await waitFor(() => expect(screen.getByText(/1 \/ 12 層/)).toBeTruthy());
    const rail = screen.getByRole("list", { name: "十二層進度" });
    fireEvent.click(rail.querySelectorAll("button")[1] as HTMLButtonElement);
    expect(await screen.findByText(/第 2 層・/)).toBeTruthy();
    expect(screen.getByText(/尚未開放/)).toBeTruthy();
    const browsed = screen.getByRole("grid", { name: /第 2 層（唯讀核定地形）/ });
    expect(browsed.getAttribute("data-readonly")).toBe("yes");
    const cells = browsed.querySelectorAll('[role="gridcell"]');
    expect(cells).toHaveLength(TERRACE_LAYERS[1].slots);
    expect([...cells].every((cell) => (cell as HTMLButtonElement).disabled)).toBe(true);
    fireEvent.click(rail.querySelectorAll("button")[0] as HTMLButtonElement);
    const live = await screen.findByRole("grid", { name: "第 1 層" });
    expect(live.getAttribute("data-readonly")).toBe("no");
  });

  it("keeps the live grid when the deployment has no fixed-grid route", async () => {
    const transport = createTerracePreviewTransport({ power: 106, seed: 77 });
    delete (transport as { fixedGrid?: unknown }).fixedGrid;
    render(<FarmTerrace664 transport={transport} assetBase="/" preview />);
    await waitFor(() => expect(screen.getByText(/權威地形核對暫不可用/)).toBeTruthy());
    expect(screen.getByRole("grid", { name: "第 1 層" })).toBeTruthy();
  });

  it("confirms the sealed terrain against the authoritative fixed grid", async () => {
    mount();
    await waitFor(() => expect(screen.getByText(/權威地形已核對（固定 664 格）/)).toBeTruthy());
    expect(screen.getByRole("grid", { name: "第 1 層" })).toBeTruthy();
  });

  it("stops drawing the live grid when the fixed grid disagrees with the sealed terrain", async () => {
    const transport = createTerracePreviewTransport({ power: 106, seed: 77 });
    const read = transport.read.bind(transport);
    transport.fixedGrid = async () => {
      const payload = (await read()) as { slots: { slot: number; material: string }[] };
      payload.slots = payload.slots.map((cell) => (cell.slot === 0 ? { ...cell, material: "rock" } : cell));
      return payload;
    };
    render(<FarmTerrace664 transport={transport} assetBase="/" preview />);
    await waitFor(() => expect(screen.getByText(/地形與核定版本不一致/)).toBeTruthy());
    expect(screen.getByText(/第 0 格材質/)).toBeTruthy();
    expect(screen.queryByRole("grid")).toBeNull();
  });

  it("renders all twelve approved talismans with their original art", async () => {
    mount({ assetBase: "/" } as never);
    await waitFor(() => expect(screen.getByText(/1 \/ 12 層/)).toBeTruthy());
    await screen.findByText(/天工靈符/);
    const rows = screen.getAllByRole("listitem").filter((item) => item.querySelector(".terrace664__talisman-art"));
    expect(rows).toHaveLength(12);
    const t01 = screen.getByText("天工保底符").closest("li") as HTMLElement;
    expect(t01.textContent).toContain("接下來三次印記敲擊，每次不足三枚時補至三枚");
    expect(t01.textContent).toContain("週供 5・週用 5");
    expect(t01.querySelector("img")?.getAttribute("src")).toBe("/images/farm/terrace/talismans/T01.png");
    const t05 = screen.getByText("天工裂地符").closest("li") as HTMLElement;
    expect(t05.textContent).toContain("接下來三擊各三成機會加倍");
  });
});

it("browses all sealed layers without calling any player or transaction route",()=>{
  const source=createTerracePreviewTransport({});
  const read=vi.fn(source.read),strike=vi.fn(source.strike);
  render(<FarmTerrace664 transport={{...source,read,strike}} assetBase="/" layoutOnly/>);
  const selector=screen.getByRole("list",{name:"十二層進度"});
  const expected=[16,19,22,25,36,44,54,64,76,88,100,120];
  let total=0;
  for(const [index,n] of expected.entries()){
    fireEvent.click(within(selector).getByRole("button",{name:String(index+1)}));
    const cells=screen.getAllByRole("gridcell") as HTMLButtonElement[];
    expect(cells).toHaveLength(n);
    expect(cells.every(cell=>cell.disabled)).toBe(true);
    total+=cells.length;
  }
  expect(total).toBe(664);
  expect(read).not.toHaveBeenCalled();
  expect(strike).not.toHaveBeenCalled();
  expect(screen.queryByRole("tab",{name:"三榜"})).toBeNull();
});
