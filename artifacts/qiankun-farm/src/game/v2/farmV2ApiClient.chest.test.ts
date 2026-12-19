import {afterEach,expect,it,vi} from "vitest";
import {createFarmV2Api} from "./farmV2ApiClient";
afterEach(()=>vi.unstubAllGlobals());
it("calls the account-scoped bag routes using the existing authenticated session and fixed request ID",async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(Response.json({userId:"account-1",sessionToken:"fvs1.test",reauthenticateUrl:"https://farm.example/api/apps/qiankun-futian/launch"}))
   .mockResolvedValueOnce(Response.json({status:"ok",sealed:{F:1,L:0,X:0}}))
   .mockResolvedValueOnce(Response.json({status:"opened",items:[],totals:{}}));
 vi.stubGlobal("fetch",fetcher);
 const api=createFarmV2Api({baseUrl:"https://farm.example/api",launchToken:"launch"});
 const c={tier:"F",mode:"one",id:"51000000-0000-4000-8000-000000000099"} as const;
 await api.terraceChestTransport.read();
 await api.terraceChestTransport.open(c);
 expect(fetcher.mock.calls[1][0]).toBe("https://farm.example/api/farm/v2/terrace/chests");
 expect(fetcher.mock.calls[1][1].headers.Authorization).toBe("Bearer fvs1.test");
 expect(fetcher.mock.calls[1][1].body).toBeUndefined();
 expect(fetcher.mock.calls[2][0]).toBe(fetcher.mock.calls[1][0]);
 expect(JSON.parse(fetcher.mock.calls[2][1].body)).toEqual(c);
 expect(fetcher.mock.calls[2][1].headers["x-request-id"]).toBe(c.id);
});
