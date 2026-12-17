import { expect, it, vi } from "vitest";
import { mountFarmV2MountainPlant, mountFarmV2MountainRead } from "./farm-v2-mountain-read";

const owner = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const session = "fvs1." + "a".repeat(43);
const validLocals = { authenticatedUserId: owner, authenticatedAppId: "qiankun-futian", launchToken: session };
const snapshot = {authority:"verified-complete-mountain-snapshot-v1",
  warehouseState:{workshop:{pots:[]}},plantInstances:[],donations:[]};

function harness(read?: Parameters<typeof mountFarmV2MountainRead>[1]) {
  let handler: Function | undefined;
  mountFarmV2MountainRead({get(path: string, fn: Function) {
    expect(path).toBe("/farm/v2/mountain/state"); handler=fn;
  }} as never, read);
  return async (locals: Record<string, unknown> = validLocals) => {
    const result = { status:200, body:undefined as unknown };
    const headers: Record<string,string> = {};
    const res = {locals, setHeader(name:string,value:string) {headers[name]=value;},
      status(code:number) {result.status=code;return this;},
      json(body:unknown) {result.body=body; } };
    await handler!({query:{userId:other}, body:{userId:other},params:{userId:other}},res);
    expect(headers["Cache-Control"]).toBe("private, no-store");
    return result;
  };
}

it("only reads for the verified Farm session owner, never request input", async () => {
  const read = vi.fn(async () => ({ownerId:owner,snapshot}));
  const run = harness(read);
  expect((await run({})).status).toBe(401);
  expect((await run({...validLocals, launchToken:"legacy-launch"})).status).toBe(401);
  expect((await run({...validLocals, authenticatedAppId:"other"})).status).toBe(403);
  expect(read).not.toHaveBeenCalled();
  expect(await run()).toEqual({status:200,body:expect.objectContaining({merit:"0",permanentAura:"0",history:[]})});
  expect(read).toHaveBeenCalledExactlyOnceWith(owner);
});

it("returns no totals when authority is unavailable, incomplete, legacy, or throws", async () => {
  for (const use of [harness(),harness(async () => ({ownerId:owner,snapshot:{...snapshot,plantInstances:null}})),
    harness(async () => ({ownerId:owner,snapshot:{mountains:[{species:1,planted:true}]}})),
    harness(async () => ({ownerId:other,snapshot})),
    harness(async () => { throw Error("unreleased internal detail"); })]) {
    expect(await use()).toEqual({status:503,body:{error:"MOUNTAIN_AUTHORITY_UNAVAILABLE"}});
  }
});

it("only plants a server-authenticated owner's requested species with matching body and header",async()=>{
 let handler:((req:unknown,res:unknown)=>Promise<void>)|undefined,enabled=false;
 const requestId="dddddddd-dddd-4ddd-8ddd-dddddddddddd";
 const body={species:2,requestId};
 const plant=vi.fn(async()=>({status:"committed",...body}));
 mountFarmV2MountainPlant({post(path:string,fn:typeof handler){expect(path).toBe("/farm/v2/mountain/plant");handler=fn;}} as never,
   {plant,canPlant:()=>enabled});
 const call=async(p:unknown=body,locals:Record<string,unknown>=validLocals,header=requestId)=>{
   let status=200;
   const res={locals,setHeader:vi.fn(),json:vi.fn(),status(code:number){status=code;return res;}};
   await handler!({body:p,get:()=>header,query:{}},res);
   return status;
 };
 expect(await call()).toBe(404);
 enabled=true;
 expect(await call(body,{})).toBe(401);
 expect(await call({...body,owner:other})).toBe(400);
 expect(await call(body,validLocals,other)).toBe(400);
 expect(plant).not.toHaveBeenCalled();
 expect(await call()).toBe(200);
 expect(plant).toHaveBeenCalledExactlyOnceWith(owner,requestId,2);
});
