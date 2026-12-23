import { afterEach, expect, it, vi } from "vitest";
import { createFarmV2Api } from "./farmV2ApiClient";
afterEach(()=>vi.unstubAllGlobals());
const session={userId:"user-1",sessionToken:"fvs1.session",reauthenticateUrl:"https://platform.test/api/apps/qiankun-futian/launch?farmV2=1"};
const id="22222222-2222-4222-8222-222222222222";
it("retains an unconfirmed fruit command and disallows a new command until exact receipt",async()=>{
  const result={status:"ordered",requestId:id,sku:"spirit-beast-food",label:"靈獸飼料",grade:"凡",quantity:1,periodKey:"2026-W52",cost:{zhu:5,bodhi:0,creation:0},piece:null,balance:{zhuguo:10,putiguo:0,zaohuaguo:0}};
  const fetchMock=vi.fn().mockResolvedValueOnce(Response.json(session)).mockResolvedValueOnce(Response.json({...result,requestId:"wrong"})).mockResolvedValueOnce(Response.json(result));
  vi.stubGlobal("fetch",fetchMock);
  const api=createFarmV2Api({baseUrl:"https://example.test/api",launchToken:"token"});
  await expect(api.terraceFruitShopTransport.order("spirit-beast-food",1,id)).rejects.toThrow("FARM_TERRACE_RECEIPT_INVALID");
  expect(api.terraceFruitShopTransport.pending?.()).toEqual([{sku:"spirit-beast-food",quantity:1,requestId:id}]);
  await expect(api.terraceFruitShopTransport.order("spirit-beast-food",2)).rejects.toThrow("FARM_TERRACE_SHOP_PENDING");
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(await api.terraceFruitShopTransport.order("spirit-beast-food",1,id)).toMatchObject({requestId:id});
  expect(api.terraceFruitShopTransport.pending?.()).toEqual([]);
  expect(fetchMock.mock.calls[2][1].headers["x-request-id"]).toBe(id);
});
