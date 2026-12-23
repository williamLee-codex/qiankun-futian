// @vitest-environment jsdom
import {afterEach,expect,it,vi} from "vitest";
import {cleanup,render,screen} from "@testing-library/react";
import FarmFriendsReleasedEntry from "./FarmFriendsReleasedEntry";
import type {ReleasedFriendBatchJournal} from "./farmReleasedFriendBatchTransport";
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
it("shows verified individual batch gates and capacity without fabricating unknown totals",async()=>{
  vi.stubGlobal("matchMedia",(media:string)=>({matches:false,media,addEventListener(){},removeEventListener(){}}));
  const id="10000000-0000-4000-8000-000000000007";
  const batch={inspect:async(kind:string)=>({requestId:null,result:{status:kind==="ASSIST"?"ready":"unavailable"}}),submit:vi.fn(),acknowledge:vi.fn()} as unknown as ReleasedFriendBatchJournal;
  render(<FarmFriendsReleasedEntry load={async()=>({friends:[{id,displayName:"仙友"}]})} loadStatus={async()=>({friends:[{id,farmerActive:false,unlockedFields:[true,false,false,false,false,false]}]})} visit={async()=>{throw Error("unused")}} onClose={()=>{}} batch={batch} viewerMetrics={{capacity:15,growth:null,harvest:null}}/>);
  expect(await screen.findByText(/協助收成已開放.*30 位仙友.*借運狀態尚未確認/)).toBeTruthy();
  expect(screen.getByText("1／15")).toBeTruthy();
  expect((screen.getByRole("button",{name:/一鍵協助收成/}) as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole("button",{name:/一鍵借運.*尚未確認/}) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.queryByText(/借運與協助收成尚未開放/)).toBeNull();
});
