import { afterEach, expect, it, vi } from "vitest";
import type { Request, Response } from "express";
const { remote } = vi.hoisted(() => ({ remote: vi.fn() }));
vi.mock("../lib/farm-v2-platform-fetch", () => ({ farmV2PlatformFetch: remote }));
import { requireFarmV2LaunchIdentity } from "./farm-v2-launch-auth";
afterEach(() => {vi.useRealTimers();vi.unstubAllEnvs();remote.mockReset();});
function setup() {
 vi.useFakeTimers();
 vi.setSystemTime(1_000_000);
 vi.stubEnv("PLATFORM_BASE_URL","https://platform.example");
 vi.stubEnv("FARM_V2_BRIDGE_SHARED_SECRET","bridge-test");
 vi.stubEnv("FARM_V2_IDENTITY_CACHE_ENABLED","1");
 vi.stubEnv("FARM_V2_LOCAL_COINS_ENABLED","1");
}
async function check(token:string,path:string,action?:string,method="POST") {
 const req={method,path,body:{action},header:(name:string)=>name==="authorization"?"Bearer "+token:undefined} as unknown as Request;
 const res={locals:{},status:vi.fn().mockReturnThis(),json:vi.fn()} as unknown as Response;
 const next=vi.fn();
 await requireFarmV2LaunchIdentity(req,res,next);
 expect(next).toHaveBeenCalledWith();
}
it("coalesces ordinary mutations for 300 seconds but always checks sensitive routes remotely",async()=>{
 setup();
 remote.mockImplementation(async()=>Response.json({appId:"qiankun-futian",userId:"fixture",expiresAt:new Date(Date.now()+600_000).toISOString()}));
 const t="fvs1."+"q".repeat(43);
 await Promise.all([check(t,"/lands/1/sow"),check(t,"/lands/1/harvest"),check(t,"/quick-actions","smart")]);
 expect(remote).toHaveBeenCalledTimes(1);
 for(const path of ["/wallet/transfer","/first-purchase/claim","/workshop","/lands/2/unlock"])await check(t,path);
 await check(t,"/lands/1/sow",undefined,"GET");
 expect(remote).toHaveBeenCalledTimes(6);
 vi.advanceTimersByTime(299_999);
 await check(t,"/seeds/1/purchase");
 expect(remote).toHaveBeenCalledTimes(6);
 vi.advanceTimersByTime(1);
 await check(t,"/lands/1/sow");
 expect(remote).toHaveBeenCalledTimes(7);
});
it("never reuses validation beyond original expiry and never caches legacy wallet purchases",async()=>{
 setup();
 const expiry=new Date(Date.now()+1000).toISOString();
 remote.mockImplementation(async()=>Response.json({appId:"qiankun-futian",userId:"fixture",expiresAt:expiry}));
 const t="fvs1."+"w".repeat(43);
 await check(t,"/lands/1/sow");
 vi.advanceTimersByTime(1000);
 remote.mockResolvedValueOnce(Response.json({appId:"qiankun-futian",userId:"fixture",expiresAt:new Date(Date.now()+1000).toISOString()}));
 await check(t,"/lands/1/sow");
 vi.stubEnv("FARM_V2_LOCAL_COINS_ENABLED","0");
 await check(t,"/seeds/1/purchase");
 await check(t,"/seeds/1/purchase");
 expect(remote).toHaveBeenCalledTimes(4);
});
