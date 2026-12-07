// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { FarmV2AuthenticatedView } from "./FarmV2AuthenticatedView";
import { mapServerLands, mapServerWarehouse } from "./farmV2SceneAdapter";
const { scene } = vi.hoisted(() => ({ scene: vi.fn() }));
vi.mock("./useFarmV2Scene", () => ({ useFarmV2Scene: scene }));
afterEach(cleanup);
function showFarm(secondUnlocked = false, overrides = {}) {
  vi.stubGlobal("matchMedia", () => ({ matches:true,addEventListener(){},removeEventListener(){} }));
  const warehouse = { seeds: {1:0,2:10,3:0,4:0,5:0,6:0}, crops: {1:0,2:0,3:0,4:0,5:0,6:0} };
  scene.mockReturnValue({ loading:false,busy:false,error:null,pendingWorkshop:[],pendingFriends:[],mutate:vi.fn(),
    data: { pets:{owned:["噬時諦聽","乾坤麒麟"],activePetId:null,activeUntil:null},farmer:{entitled:true,enabledByLand:{1:true,2:true,3:true,4:true,5:true,6:true}},warehouse, ...mapServerWarehouse(warehouse), plots:mapServerLands([1,2,3,4,5,6].map(landId => ({
      landId,lifecycle:landId===1 || (landId===2 && secondUnlocked)?"EMPTY":"LOCKED",accessActive:landId===1 || (landId===2 && secondUnlocked),
      plantedQuantity:0,plantedAt:null,maturesAt:null
    }))) }, ...overrides });
  render(<FarmV2AuthenticatedView apiBaseUrl="https://farm.test/api/" launchToken="verified"/>);
}
it("locked second field offers its coin unlock and cannot buy seeds", () => {
  showFarm();
  fireEvent.click(screen.getByRole("button",{name:"幽熒沃土，未解鎖"}));
  expect((screen.getByRole("button",{name:"解鎖田地（88 金幣）"}) as HTMLButtonElement).disabled).toBe(false);
  expect(screen.queryByRole("button",{name:/購買.*種子/})).toBeNull();
});
it("third-field unlock requires the second field", () => {
  showFarm();
  fireEvent.click(screen.getByRole("button",{name:"曜紫靈土，未解鎖"}));
  expect((screen.getByRole("button",{name:"解鎖田地（888 金幣）"}) as HTMLButtonElement).disabled).toBe(true);
});
it("third-field unlock is available after second-field unlock", () => {
  showFarm(true);
  fireEvent.click(screen.getByRole("button",{name:"曜紫靈土，未解鎖"}));
  expect((screen.getByRole("button",{name:"解鎖田地（888 金幣）"}) as HTMLButtonElement).disabled).toBe(false);
});

it("renders owned resting pets, an entitled farmer, and both inventory entrances", () => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
  showFarm(true);
  expect(screen.getByRole("img",{name:"噬時諦聽"})).toBeTruthy();
  expect(screen.getByRole("img",{name:"乾坤麒麟"})).toBeTruthy();
  expect(screen.getAllByRole("img",{name:"專屬農夫"})).toHaveLength(1);
  expect(screen.getByRole("button",{name:"開啟福田倉庫"})).toBeTruthy();
  fireEvent.click(screen.getByRole("button",{name:"福田倉庫：點擊農舍開啟倉庫"}));
  expect(screen.getByRole("dialog",{name:"乾坤倉庫"})).toBeTruthy();
  expect(screen.getByRole("button",{name:"查核未完成買種子"})).toBeTruthy();
});


it("uses the server claim day and dispatches both existing attendance actions", async () => {
  const initial = {
    status: "ok", cycleDay: 12, todayClaimDay: 11, todayClaimable: true,
    signedDays: [1], makeupDays: [2], makeupCreditsAvailable: 2,
    makeupClaimable: true, nextMakeupDay: 3,
  };
  const readSignIn = vi.fn().mockResolvedValueOnce(initial).mockResolvedValueOnce(initial)
    .mockResolvedValue({ ...initial, makeupCreditsAvailable: 1 });
  const claimSignInToday = vi.fn().mockResolvedValue({ status: "claimed" });
  const claimSignInMakeup = vi.fn().mockResolvedValue({ status: "claimed" });
  showFarm(false, { readSignIn, claimSignInToday, claimSignInMakeup });
  fireEvent.click(screen.getByRole("button", { name: "開啟30日簽到" }));
  expect((await screen.findByLabelText("剩餘補簽次數")).textContent).toBe("2");
  expect(screen.getByRole("button", { name: /第11天：領取今日簽到/ })).toHaveProperty("disabled", false);
  fireEvent.click(screen.getByRole("button", { name: /^簽到$/ }));
  await waitFor(() => expect(claimSignInToday).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(screen.getByRole("button", { name: /^補簽$/ })).toHaveProperty("disabled", false));
  fireEvent.click(screen.getByRole("button", { name: /^補簽$/ }));
  await waitFor(() => expect(claimSignInMakeup).toHaveBeenCalledWith(3));
  await waitFor(() => expect(screen.getByLabelText("剩餘補簽次數").textContent).toBe("1"));
});
it("routes seed purchases from field details into the cultivation panel only", async () => {
  showFarm(true);
  fireEvent.click(screen.getByRole("button", { name: /^福田耕作$/ }));
  const initial = await screen.findByRole("dialog", { name: "福田耕作" });
  fireEvent.click(within(initial).getByRole("button", { name: "管理幽熒沃土" }));
  const field = await screen.findByRole("dialog", { name: "農田操作" });
  expect(within(field).queryByRole("combobox", { name: "購買包數" })).toBeNull();
  expect(within(field).queryByRole("button", { name: /^購買 [0-9]+ 包/ })).toBeNull();
  expect(within(field).getByRole("button", { name: "整批播種" })).toBeTruthy();
  fireEvent.click(within(field).getByRole("button", { name: "到福田耕作購買種子" }));
  const cultivation = await screen.findByRole("dialog", { name: "福田耕作" });
  expect(screen.queryByRole("dialog", { name: "農田操作" })).toBeNull();
  const land = within(cultivation).getByRole("group", { name: "幽熒沃土" });
  fireEvent.click(within(land).getByRole("button", { name: "幽熒沃土 10 包" }));
  expect(within(land).getByRole("button", { name: /^幽熒沃土購買 10 包/ })).toBeTruthy();
});


it("shows zero in the makeup count even if an older successful snapshot omits it", async () => {
  showFarm(false, { readSignIn: vi.fn().mockResolvedValue({ status: "ok", cycleDay: 10 }) });
  fireEvent.click(screen.getByRole("button", { name: "開啟30日簽到" }));
  expect((await screen.findByLabelText("剩餘補簽次數")).textContent).toBe("0");
});
it("shows elapsed chaos deliveries in the sixth row without enabling a shop purchase", async () => {
  const warehouse = { seeds: {1:0,2:0,3:0,4:0,5:0,6:0}, crops: {1:0,2:0,3:0,4:0,5:0,6:0} };
  const mutate = vi.fn().mockResolvedValue(true);
  showFarm(false, { mutate, data: { warehouse, ...mapServerWarehouse(warehouse),
    chaos: { anchorAt: Date.now() - 12 * 24 * 60 * 60 * 1000, processedCycle: 0, pending: 0 },
    plots: mapServerLands([1,2,3,4,5,6].map(landId => ({
      landId,lifecycle:"EMPTY",accessActive:true,plantedQuantity:0,plantedAt:null,maturesAt:null
    }))),
  } });
  fireEvent.click(screen.getByRole("button", { name: "福田耕作" }));
  const panel = within(await screen.findByRole("dialog", { name:"福田耕作" }));
  const sixth = within(panel.getByRole("group", { name:"黑金晶土" }));
  expect(sixth.getByLabelText("黑金晶土種子價格").textContent).toBe("待領 3 顆");
  expect(sixth.queryByRole("button", {name:/購買/})).toBeNull();
  expect(new Set(panel.getAllByRole("img").map(img => img.getAttribute("src"))).size).toBe(6);
  fireEvent.click(sixth.getByRole("button", {name:"領取混沌種子"}));
  await waitFor(() => expect(mutate).toHaveBeenCalledExactlyOnceWith("claimChaos", 6, undefined));
});
