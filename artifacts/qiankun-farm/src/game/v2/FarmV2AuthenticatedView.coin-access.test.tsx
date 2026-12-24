// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { FarmV2AuthenticatedView } from "./FarmV2AuthenticatedView";
import { mapServerLands, mapServerWarehouse } from "./farmV2SceneAdapter";
const { scene } = vi.hoisted(() => ({ scene: vi.fn() }));
vi.mock("./useFarmV2Scene", () => ({ useFarmV2Scene: scene }));
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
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

it("keeps owned resting pets and an entitled farmer while opening the warehouse from the small building", () => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
  showFarm(true);
  expect(screen.getByRole("img",{name:"噬時諦聽"})).toBeTruthy();
  expect(screen.getByRole("img",{name:"乾坤麒麟"})).toBeTruthy();
  expect(screen.getAllByRole("img",{name:"專屬農夫"})).toHaveLength(1);
  const smallBuilding = screen.getByRole("button", { name: "福田倉庫" });
  expect(smallBuilding.classList.contains("farm-v2-warehouse-annex")).toBe(true);
  expect(smallBuilding.textContent).toBe("福田倉庫");
  fireEvent.click(smallBuilding);
  expect(screen.getByRole("dialog",{name:"乾坤倉庫"})).toBeTruthy();
  expect(screen.queryByRole("button",{name:"查核未完成買種子"})).toBeNull();
});


it("opens the approved V2 roster and visits in the scene through the 仙緣閣 building", async () => {
  const lands = [1,2,3,4,5,6].map(landId => ({
    landId, lifecycle:"EMPTY", accessActive:true, plantedQuantity:0, plantedAt:null, maturesAt:null,
  }));
  const cave = {ownerId:"10000000-0000-4000-8000-000000000002",readOnly:true,lands,pots:[],decor:[],activeFormation:null,lingyun:0};
  const readFriends = vi.fn().mockResolvedValue({friends:[{id:cave.ownerId,displayName:"玉蘭仙友"}]});
  const visitCave = vi.fn().mockResolvedValue(cave);
  showFarm(true, {firstPurchaseApi:{readFriends,visitCave}});
  const originalUrl = window.location.href;
  const pavilion = screen.getByRole("button", {name:"仙緣閣"});
  expect(pavilion.classList.contains("farm-v2-warehouse-building")).toBe(true);
  fireEvent.click(pavilion);
  const friends = await screen.findByRole("dialog", {name:"仙緣閣"});
  expect(within(friends).queryByRole("button",{name:"讀取好友"})).toBeNull();
  expect(screen.queryByRole("dialog", {name:"乾坤倉庫"})).toBeNull();
  fireEvent.click(await within(friends).findByRole("button", {name:"拜訪洞府：玉蘭仙友"}));
  await waitFor(() => expect(visitCave).toHaveBeenCalledWith(cave.ownerId,true));
  expect(await screen.findByRole("img", {name:/洞府內景/})).toBeTruthy();
  expect(screen.queryByRole("button", {name:"借運：玉蘭仙友"})).toBeNull();
  expect(window.location.href).toBe(originalUrl);
  fireEvent.click(screen.getByRole("button",{name:"返回仙緣閣"}));
  const returned=await screen.findByRole("dialog",{name:"仙緣閣"});
  expect(within(returned).getByRole("button",{name:"拜訪洞府：玉蘭仙友"})).toBeTruthy();
  expect(readFriends).toHaveBeenCalledTimes(1);
  fireEvent.click(within(returned).getByRole("button",{name:"關閉仙緣閣"}));
  expect(screen.queryByRole("dialog",{name:"仙緣閣"})).toBeNull();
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
  const field = await screen.findByRole("dialog", { name: "幽熒沃土" });
  expect(within(field).queryByRole("combobox", { name: "購買包數" })).toBeNull();
  expect(within(field).queryByRole("button", { name: /^購買 [0-9]+ 包/ })).toBeNull();
  expect(within(field).getByRole("button", { name: "整批播種" })).toBeTruthy();
  fireEvent.click(within(field).getByRole("button", { name: "購買種子" }));
  const cultivation = await screen.findByRole("dialog", { name: "福田耕作" });
  expect(screen.queryByRole("dialog", { name: "幽熒沃土" })).toBeNull();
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

it("does not send the stale field-picker actions from the released roster", async () => {
  const id="10000000-0000-4000-8000-000000000002";
  const readFriends=vi.fn().mockResolvedValue({friends:[{id,displayName:"玉蘭仙友"}]});
  const visitCave=vi.fn();
  const friendAction=vi.fn();
  showFarm(true,{firstPurchaseApi:{readFriends,visitCave}, friendAction});
  fireEvent.click(screen.getByRole("button",{name:"仙緣閣"}));
  const panel=await screen.findByRole("dialog",{name:"仙緣閣"});
  const borrow=await within(panel).findByRole("button",{name:"借運：玉蘭仙友"});
  const assist=within(panel).getByRole("button",{name:"協助收成：玉蘭仙友"});
  expect(borrow).toHaveProperty("disabled",true);
  expect(assist).toHaveProperty("disabled",true);
  fireEvent.click(borrow);fireEvent.click(assist);
  expect(visitCave).not.toHaveBeenCalled();
  expect(friendAction).not.toHaveBeenCalled();
  expect(within(panel).queryByRole("combobox")).toBeNull();
});

it.each([["inbox","每72小時寄信"],["paused","寄信暫停"],["unavailable","寄信狀態未確認"]] as const)(
  "keeps prior mail reachable without claiming stock in %s", async (ordinaryChaosDelivery, message) => {
    const warehouse = { seeds: {1:0,2:0,3:0,4:0,5:0,6:7}, crops: {1:0,2:0,3:0,4:0,5:0,6:0} };
    const mutate = vi.fn().mockResolvedValue(true);
    const postMessage = vi.fn();
    vi.spyOn(window, "parent", "get").mockReturnValue({postMessage} as unknown as Window);
    showFarm(false,{mutate,data:{warehouse,ordinaryChaosDelivery,...mapServerWarehouse(warehouse),
      chaos:{anchorAt:Date.now()-12*86400000,processedCycle:0,pending:2},
      plots:mapServerLands([1,2,3,4,5,6].map(landId=>({
        landId,lifecycle:"EMPTY",accessActive:true,plantedQuantity:0,plantedAt:null,maturesAt:null,
      }))),
    }});
    fireEvent.click(screen.getByRole("button",{name:"福田耕作"}));
    const sixth=within(within(await screen.findByRole("dialog",{name:"福田耕作"})).getByRole("group",{name:"黑金晶土"}));
    expect(sixth.getByText(message)).toBeTruthy();
    fireEvent.click(sixth.getByRole("button",{name:"查看站內信領取混沌種子"}));
    expect(postMessage).toHaveBeenCalledWith({type:"qiankun-farm-v2:open-inbox"}, window.location.origin);
    expect(sixth.queryByRole("button",{name:"領取混沌種子"})).toBeNull();
    expect(sixth.getByLabelText("黑金晶土種子庫存").textContent).toBe("7");
    expect(mutate).not.toHaveBeenCalled();
  },
);

it("renders the server-confirmed same-land harvest remainder in the existing notice", async () => {
  const warehouse = { seeds:{1:0,2:0,3:0,4:0,5:0,6:0}, crops:{1:0,2:0,3:0,4:0,5:0,6:0} };
  const t = new Date(Date.now()-300000).toISOString();
  const mutate = vi.fn(async (_op,_field,_qty,receipt) => {
    receipt("第 1 田入庫 19 株（上次餘額 0.96，留存 0.44 株）");
    return true;
  });
  showFarm(false,{mutate,data:{warehouse,...mapServerWarehouse(warehouse),plots:mapServerLands([1,2,3,4,5,6].map(landId=>({
    landId, lifecycle:landId===1?"MATURE":"LOCKED",accessActive:landId===1,
    plantedQuantity:landId===1?3:0,plantedAt:landId===1?t:null,maturesAt:landId===1?t:null,
  })))}});
  fireEvent.click(screen.getByRole("button",{name:/已成熟/}));
  expect(await screen.findByText("第 1 田入庫 19 株（上次餘額 0.96，留存 0.44 株）")).toBeTruthy();
  expect(mutate).toHaveBeenCalledExactlyOnceWith("harvest",1,undefined,expect.any(Function));
});

it("removes the duplicate HUD and opens the existing transfer dialog only from the verified parent", async () => {
  const postMessage=vi.fn();
  const parent={postMessage} as unknown as Window;
  vi.spyOn(window,"parent","get").mockReturnValue(parent);
  const readWallet=vi.fn().mockResolvedValue({coins:1061,centralCoins:4707,localCoinsEnabled:true});
  const transferCoins=vi.fn();
  showFarm(true,{readWallet,transferCoins,pendingTransfers:()=>[]});
  expect(document.querySelector(".farm-v2-coin-hud")).toBeNull();
  expect(postMessage).toHaveBeenCalledWith({type:"qiankun-farm-v2:wallet-ready"},window.location.origin);
  const message=(origin:string,source:Window)=>{const e=new MessageEvent("message",{data:{type:"qiankun-farm-v2:open-coin-wallet"},origin});Object.defineProperty(e,"source",{value:source});return e;};
  fireEvent(window,message("https://unrelated.test",parent));
  fireEvent(window,message(window.location.origin,window));
  expect(readWallet).not.toHaveBeenCalled();
  fireEvent(window,message(window.location.origin,parent));
  await waitFor(()=>expect(readWallet).toHaveBeenCalled());
  expect(await screen.findByRole("dialog",{name:"福田金幣錢包"})).toBeTruthy();
  expect(postMessage).toHaveBeenCalledWith({type:"qiankun-farm-v2:coin-wallet-opened"},window.location.origin);
  expect(transferCoins).not.toHaveBeenCalled();
});
