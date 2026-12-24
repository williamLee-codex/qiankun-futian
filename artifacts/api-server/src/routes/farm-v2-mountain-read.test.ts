import { expect, it, vi } from "vitest";
import { mountFarmV2MountainRead } from "./farm-v2-mountain-read";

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
it("advertises canonical Mountain workshop only after verified readiness", async () => {
  expect((await harness(async () => ({ownerId:owner,snapshot,plantReady:true}))()).body)
    .toMatchObject({plantEnabled:true,plantMode:"workshop"});
  expect((await harness(async () => ({ownerId:owner,snapshot,plantReady:false}))()).body)
    .not.toHaveProperty("plantEnabled");
});

it("reads redemption pots and their planting receipt without accepting malformed identifiers", async () => {
  const displayed = {id:`redemption:${owner}:farm.pot.4.6:1`, grade:"\u795e", species:4, displayed:true, acquiredAt:1};
  const spare = {...displayed, id:`redemption:${other}:farm.pot.4.6:1`, displayed:false};
  const projection = (pots: unknown[], plantInstances: unknown[] = []) =>
    harness(async () => ({ownerId:owner,plantReady:true,snapshot:{...snapshot,warehouseState:{workshop:{pots}},plantInstances}}))();
  const result = await projection([displayed,spare]);
  expect(result.status).toBe(200);
  expect(result.body).toMatchObject({plantEnabled:true,mountains:expect.arrayContaining([
    expect.objectContaining({species:4,held:2,available:1}),
  ])});
  const receipt = {id:"mountain_1", consumedPotId:spare.id, species:4, grade:"\u795e", plantedAt:2};
  expect((await projection([displayed],[receipt])).body).toMatchObject({merit:"1000",permanentAura:"24"});
  expect((await projection([displayed,spare],[receipt])).status).toBe(503);
  for (const id of [spare.id + ":extra", spare.id.replace("farm.pot","farm.crop"), spare.id.replace(".4.6:",".4.9:")]) {
    expect((await projection([displayed,{...spare,id}])).status).toBe(503);
  }
  expect((await projection([displayed],[{...receipt,id:spare.id}])).status).toBe(503);
});
