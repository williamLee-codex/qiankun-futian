// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import FarmFriendsReleasedEntry from "./FarmFriendsReleasedEntry";
import type { FarmV2PublicCave } from "./publicCave";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const mediaQuery = (query: string) => ({
  matches: false, media: query, onchange: null,
  addEventListener: () => {}, removeEventListener: () => {},
  addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
});

const id = "10000000-0000-4000-8000-000000000007";
const visit = (() => Promise.reject(new Error("unused"))) as unknown as (
  id: string,
  recordVisit?: boolean,
) => Promise<FarmV2PublicCave>;

function mount(load: () => Promise<unknown>) {
  vi.stubGlobal("matchMedia", mediaQuery);
  return render(<FarmFriendsReleasedEntry load={load} visit={visit} onClose={() => {}} />);
}

describe("仙緣閣名冊", () => {
  it("載入失敗顯示可重讀訊息，重新讀取會再呼叫端點", async () => {
    const load = vi.fn<() => Promise<unknown>>()
      .mockRejectedValueOnce(Object.assign(new Error("boom"), { code: "FRIEND_AUTHORITY_UNAVAILABLE" }))
      .mockResolvedValue({ friends: [{ id, displayName: "明月仙友" }] });
    mount(load);
    expect(await screen.findByText(/名冊暫時無法讀取/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "重新讀取" }));
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("明月仙友")).toBeTruthy();
  });

  it("空名冊顯示沒有仙友，不顯示讀取失敗", async () => {
    mount(() => Promise.resolve({ friends: [] }));
    expect(await screen.findByText(/目前沒有雙向仙友/)).toBeTruthy();
    expect(screen.queryByText(/名冊暫時無法讀取/)).toBeNull();
  });

  it("接受平台信封格式的名冊", async () => {
    mount(() => Promise.resolve({ data: { friends: [{ id, displayName: "明月仙友" }] } }));
    expect(await screen.findByText("明月仙友")).toBeTruthy();
  });

  it("mobile reduced page size keeps visible roster and authoritative status query identical", async () => {
    const friends=Array.from({length:7},(_,i)=>({id:`10000000-0000-4000-8000-${String(i+1).padStart(12,"0")}`,displayName:`仙友${i+1}`}));
    const loadStatus=vi.fn(async(ids:readonly string[])=>({friends:ids.map(id=>({id,farmerActive:null,unlockedFields:Array(6).fill(null)}))}));
    vi.stubGlobal("matchMedia",mediaQuery);
    render(<FarmFriendsReleasedEntry load={async()=>({friends})} loadStatus={loadStatus} visit={visit} onClose={()=>{}}/>);
    expect(await screen.findByText("仙友1")).toBeTruthy();
    expect(screen.queryByText("仙友4")).toBeNull();
    await waitFor(()=>expect(loadStatus).toHaveBeenLastCalledWith(friends.slice(0,3).map(f=>f.id)));
    fireEvent.click(screen.getByRole("button",{name:"下一頁"}));
    expect(await screen.findByText("仙友4")).toBeTruthy();
    await waitFor(()=>expect(loadStatus).toHaveBeenLastCalledWith(friends.slice(3,6).map(f=>f.id)));
    expect(screen.queryByText("仙友1")).toBeNull();
  });
});

describe("仙緣閣三頁籤", () => {
  it("活躍榜實際讀取既有排行交易，區分失敗與空榜，且可返回名冊", async () => {
    vi.stubGlobal("matchMedia",mediaQuery);
    const board=vi.fn().mockRejectedValueOnce(new Error("unavailable")).mockResolvedValue({
      kind:"week",board:"social",scale:1,period:{key:"2026-W52",startsAt:"2026-12-21",endsAt:"2026-12-28",settled:false},
      history:[],slots:[{place:1,minimum:"100",score:null,vacant:true,mine:false}],
      personal:{place:null,score:null,toMinimum:null,toPrevious:null,toFirst:null,remainingSeconds:null}
    });
    render(<FarmFriendsReleasedEntry load={async()=>({friends:[]})} visit={visit} onClose={()=>{}} rankTransport={{board,peak:vi.fn()}}/>);
    fireEvent.click(screen.getByRole("button",{name:"仙緣活躍榜"}));
    expect(await screen.findByText(/暫時無法讀取仙緣活躍榜/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button",{name:"重讀活躍榜"}));
    expect(await screen.findByText(/目前尚無上榜紀錄/)).toBeTruthy();
    expect(board).toHaveBeenLastCalledWith("week","social",null);
    expect(screen.getByText("100")).toBeTruthy();
    fireEvent.click(screen.getByRole("button",{name:"仙友名冊"}));
    expect(await screen.findByText("目前沒有雙向仙友。")).toBeTruthy();
  });
  it("桌機每頁顯示多條規則，翻頁後顯示其餘規則", async () => {
    vi.stubGlobal("matchMedia",(query:string)=>({...mediaQuery(query),matches:true}));
    render(<FarmFriendsReleasedEntry load={async()=>({friends:[]})} visit={visit} onClose={()=>{}}/>);
    fireEvent.click(screen.getByRole("button",{name:"仙緣規則"}));
    expect(screen.getAllByRole("listitem").length).toBe(5);
    expect(within(screen.getByRole("list")).getByText("仙友容量")).toBeTruthy();
    fireEvent.click(screen.getByRole("button",{name:"下一頁"}));
    expect(within(screen.getByRole("list")).getByText("每日操作")).toBeTruthy();
  });
});
