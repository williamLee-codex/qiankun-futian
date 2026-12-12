// @vitest-environment jsdom
import {act,cleanup,renderHook,waitFor} from "@testing-library/react";
import {afterEach,expect,it,vi} from "vitest";
import {useFarmV2Scene} from "./useFarmV2Scene";
const {createFarmV2Api}=vi.hoisted(()=>({createFarmV2Api:vi.fn()}));
vi.mock("./farmV2ApiClient",async()=>{
  const orig=await vi.importActual<typeof import("./farmV2ApiClient")>("./farmV2ApiClient");
  return {...orig,createFarmV2Api};
});
afterEach(cleanup);
const receipt={landId:1,cropHundredths:5040,creditedQuantity:50,carryIn:0,carryOut:40};
const snapshot=(userId:string,carry?:unknown)=>({
  player:{userId,warehouseState:{seeds:{1:0,2:0,3:0,4:0,5:0,6:0},crops:{1:50,2:0,3:0,4:0,5:0,6:0}}},
  lands:[1,2,3,4,5,6].map(landId=>({landId,lifecycle:landId===1?"EMPTY":"LOCKED",accessActive:landId===1,plantedQuantity:0,maturesAt:null})),
  ...(carry?{farmerHarvestCarry:carry}:{}),
});
const api=(readState:ReturnType<typeof vi.fn>)=>({
  readState,pendingWorkshop:()=>[],pendingFriends:()=>[],getReauthenticationUrl:()=>null,
});
it("keeps the latest confirmed receipt through refreshes of the same authenticated Farm only",async()=>{
  const first=vi.fn().mockResolvedValueOnce(snapshot("same-player",receipt)).mockResolvedValueOnce(snapshot("same-player"))
    .mockResolvedValueOnce(snapshot("different-player")).mockResolvedValueOnce(snapshot("same-player"));
  const other=vi.fn().mockResolvedValue(snapshot("same-player"));
  createFarmV2Api.mockImplementation((options:{launchToken:string})=>api(options.launchToken==="one"?first:other));
  const {result,rerender}=renderHook(({token})=>useFarmV2Scene("https://farm.test/api/",token),{initialProps:{token:"one"}});
  await waitFor(()=>expect(result.current.data?.farmerHarvestNotice).toBe("第 1 田入庫 50 株（留存 0.40 株）"));
  await act(async()=>{await result.current.refresh();});
  expect(result.current.data?.farmerHarvestNotice).toContain("50 株");
  await act(async()=>{await result.current.refresh();});
  expect(result.current.data?.farmerHarvestNotice).toBeNull();
  await act(async()=>{await result.current.refresh();});
  expect(result.current.data?.farmerHarvestNotice).toBeNull();
  rerender({token:"two"});
  await waitFor(()=>expect(other).toHaveBeenCalledOnce());
  await waitFor(()=>expect(result.current.data?.farmerHarvestNotice).toBeNull());
});
