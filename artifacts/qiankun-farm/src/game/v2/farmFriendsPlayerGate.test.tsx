// @vitest-environment jsdom
import {afterEach,expect,it,vi} from "vitest";
import {cleanup,render,screen,waitFor} from "@testing-library/react";
import FarmFriendsReleasedEntry from "./FarmFriendsReleasedEntry";
import type {ReleasedFriendBatchJournal} from "./farmReleasedFriendBatchTransport";
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
it("shows verified individual batch gates and capacity without fabricating unknown totals",async()=>{
  vi.stubGlobal("matchMedia",(media:string)=>({matches:false,media,addEventListener(){},removeEventListener(){}}));
  const id="10000000-0000-4000-8000-000000000007";
  const batch={inspect:async(kind:string)=>({requestId:null,result:{status:kind==="ASSIST"?"ready":"unavailable"}}),submit:vi.fn(),acknowledge:vi.fn()} as unknown as ReleasedFriendBatchJournal;
  render(<FarmFriendsReleasedEntry load={async()=>({friends:[{id,displayName:"仙友"}]})} loadStatus={async()=>({friends:[{id,farmerActive:false,unlockedFields:[true,false,false,false,false,false]}]})} visit={async()=>{throw Error("unused")}} onClose={()=>{}} batch={batch} viewerMetrics={{capacity:15,growth:null,harvest:null}}/>);
  expect(await screen.findByRole("button",{name:/一鍵協助收成.*30 位好友.*未達/})).toBeTruthy();
  expect(screen.getByText("1／15")).toBeTruthy();
  expect((screen.getByRole("button",{name:/一鍵協助收成/}) as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole("button",{name:/一鍵借運.*50 位好友.*尚未確認/}) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getAllByText("未提供").length).toBeGreaterThan(0);
  expect(screen.queryByText(/協助收成已開放.*30 位仙友/)).toBeNull();
  expect(screen.queryByText(/借運與協助收成尚未開放/)).toBeNull();
});

it.each([[29,false,false],[30,true,false],[49,true,false],[50,true,true]] as const)("preserves both exact batch gates at %i friends",async(count,assist,borrow)=>{
 vi.stubGlobal("matchMedia",(media:string)=>({matches:true,media,addEventListener(){},removeEventListener(){}}));
 const friends=Array.from({length:count},(_,i)=>({id:`10000000-0000-4000-8000-${String(i+1).padStart(12,"0")}`,displayName:`仙友${i+1}`}));
 const batch={inspect:async()=>({requestId:null,result:{status:"ready"}}),submit:vi.fn(),acknowledge:vi.fn()} as unknown as ReleasedFriendBatchJournal;
 render(<FarmFriendsReleasedEntry load={async()=>({friends})} visit={async()=>{throw Error("unused")}} onClose={()=>{}} batch={batch}/>);
 await screen.findByRole("button",{name:/一鍵協助收成.*30 位好友.*(已達|未達)/});
 await waitFor(()=>expect((screen.getByRole("button",{name:/一鍵借運.*50 位好友.*(已達|未達)/}) as HTMLButtonElement).disabled).toBe(!borrow));
 expect((screen.getByRole("button",{name:/一鍵協助收成.*30 位好友/}) as HTMLButtonElement).disabled).toBe(!assist);
 expect(document.querySelectorAll('[data-roster-slot]')).toHaveLength(8);
 expect(batch.submit).not.toHaveBeenCalled();
});
