import { expect, it, vi } from "vitest";
import { createFarmTerraceAutoHuntPurchase, TERRACE_AUTO_HUNT_PURCHASE_SQL } from "./farm-v2-terrace-auto-hunt-purchase";

const actor = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const transactionId = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
const yes = { FARM_V2_TERRACE_AUTO_HUNT_ENABLED: "1", FARM_V2_TERRACE_AUTO_HUNT_PURCHASE_ENABLED: "1" };
async function call(opts: { env?: Record<string,string>; ready?: boolean; actor?: string; app?: string; body?: object; header?: string; queryFields?: object; result?: unknown } = {}) {
  const query = vi.fn(async () => ({ rows: [{ result: opts.result ?? { status: "purchased", transactionId, privateBalance: 120 } }] }));
  const out: { code?: number; body?: unknown; cache?: string } = {};
  const request = { method: "POST", header: () => opts.header ?? "buy-1", body: opts.body ?? { requestId: "buy-1" }, query: opts.queryFields };
  const response = {
    locals: { authenticatedUserId: opts.actor ?? actor, authenticatedAppId: opts.app ?? "qiankun-futian" },
    setHeader(_key: string,val: string) { out.cache=val; }, status(code: number) { out.code=code; return this; },
    json(body: unknown) { out.body=body; },
  };
  const handler = createFarmTerraceAutoHuntPurchase({ env: opts.env ?? yes, rolloutReady: () => opts.ready ?? true, query }) as unknown as (rq: unknown, rs: unknown) => Promise<void>;
  await handler(request,response);
  return { ...out, query };
}

it.each([{env:{}},{env:{...yes,FARM_V2_TERRACE_AUTO_HUNT_ENABLED:"0"}},{ready:false}])
("does not call Core before both switches and authority readiness", async opts => {
  const got=await call(opts); expect(got.code).toBe(404); expect(got.query).not.toHaveBeenCalled();
});
it.each([{actor:"bad"},{app:"other"}])("refuses unverified Farm identity", async opts => {
  const got=await call(opts); expect(got.code).toBe(403); expect(got.query).not.toHaveBeenCalled();
});
it.each([{body:{requestId:"buy-1",actorId:transactionId}},{body:{requestId:"buy-1",price:1}},{queryFields:{team:"self"}},{header:"other"}])
("refuses inputs other than identical opaque request ID",async opts=>{
  const got=await call(opts); expect(got.code).toBe(400); expect(got.query).not.toHaveBeenCalled();
});
it("uses only trusted actor in the fixed entitlement SQL and strips unrelated response data",async()=>{
  const got=await call();
  expect(got.query.mock.calls).toEqual([[TERRACE_AUTO_HUNT_PURCHASE_SQL,[actor]]]);
  expect(got.body).toEqual({status:"purchased",requestId:"buy-1",transactionId});
  expect(got.cache).toBe("private, no-store");
});
it("reports terminal ownership and funds decisions, not malformed success",async()=>{
  expect((await call({result:{status:"already_owned",transactionId}})).code).toBe(200);
  expect((await call({result:{status:"insufficient_funds"}})).code).toBe(409);
  expect((await call({result:{status:"purchased"}})).code).toBe(503);
});
