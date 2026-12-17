import { describe, expect, it, vi } from "vitest";
import { mountFarmFriendBatchCandidate } from "./farm-v2-friend-batch-candidate";

const requestId = "11111111-1111-4111-8111-111111111111";
const actorId = "22222222-2222-4222-8222-222222222222";
const sid = "fvs1."+"Q".repeat(43);
const locals = { authenticatedUserId: actorId, authenticatedAppId:"qiankun-futian", launchToken:sid };
const origin = "https://farm-batch-fixture.vercel.app";
const borrow = "/farm/v2/friends/borrow-all-proof", assist = "/farm/v2/friends/assist-all-proof";
function setup(ready = true) {
  const handlers = new Map<string,(r:unknown,s:unknown)=>Promise<void>>();
  const batch = vi.fn(async (_request:Request,_input:unknown) =>
    Response.json({status:"pending",successful:1,skipped:0,pending:49}));
  mountFarmFriendBatchCandidate({all(path:string, fn:(r:unknown,s:unknown)=>Promise<void>){
    handlers.set(path,fn);
  }} as never, { ready:()=>ready, origin:()=>origin, batch });
  return { batch, handlers, async call(
    path:string, method:string, extra:Record<string,unknown> = {}, identity:unknown = locals,
  ) {
    const observed = {code:200, body:undefined as unknown};
    const res = {
      locals:identity, finished:false, once(){}, off(){}, setHeader(){}, status(code:number){ observed.code=code;return res; },
      json(body:unknown){observed.body=body;return res;},
    };
    await handlers.get(path)!({
      method,body:method==="POST"?{}:undefined,query:{},originalUrl:"/api"+path,
      get(name:string) { return name==="x-request-id" ? requestId : name==="authorization" ? "Bearer attacker" : undefined; },
      once(){},off(){},aborted:false,...extra,
    },res);
    return observed;
  }};
}
describe("candidate compatibility with existing Farm friend buttons", () => {
  it("keeps exact current paths closed without invoking an unverified runtime", async () => {
    const a=setup(false);
    expect([...a.handlers.keys()]).toEqual([assist,borrow]);
    expect((await a.call(borrow,"POST")).code).toBe(404);
    expect(a.batch).not.toHaveBeenCalled();
  });
  it("retains one POST identity and sends only authenticated Farm credential and method-bound intent",async()=>{
    const a=setup();
    expect((await a.call(borrow,"POST")).body).toMatchObject({status:"pending"});
    const [req, input]=a.batch.mock.calls[0];
    expect(req.headers.get("Authorization")).toBe("Bearer "+sid);
    expect(req.url).toBe(origin+"/api"+borrow);
    expect(input).toEqual({mode:"start",requestId,kind:"BORROW"});
    await a.call(assist,"GET");
    expect(a.batch.mock.calls[1][1]).toEqual({mode:"receipt",requestId,kind:"ASSIST"});
  });
  it("rejects other methods, injected player or target data, and invalid actor before provider",async()=>{
    const a=setup();
    expect((await a.call(borrow,"DELETE")).code).toBe(405);
    expect((await a.call(assist,"POST",{body:{targets:[actorId]}})).code).toBe(400);
    expect((await a.call(assist,"GET",{query:{kind:"BORROW"}})).code).toBe(400);
    expect((await a.call(borrow,"POST",{originalUrl:"//off-scope.invalid"})).code).toBe(400);
    expect((await a.call(borrow,"POST",{},{})).code).toBe(401);
    expect(a.batch).not.toHaveBeenCalled();
  });
});
