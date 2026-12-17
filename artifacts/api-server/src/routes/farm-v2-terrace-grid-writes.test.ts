import { expect, it, vi } from "vitest";
import { createFarmTerraceGridWrite } from "./farm-v2-terrace-grid-writes";
const actor = "00000000-0000-4000-8000-000000000101";
const teamId = "00000000-0000-4000-8000-000000000201";
const scope = { teamId, week: "2026-12-14", layer: 12 };
const body = { requestId: "known", scope, slot: 119, auto: false };
type Handler = ReturnType<typeof createFarmTerraceGridWrite>;
const call = async (handler: Handler, payload: unknown = body, requestId = "known", app = "qiankun-futian") => {
  const req = { body: payload, query: {}, header: () => requestId };
  const res = { status: vi.fn().mockReturnThis(), json: vi.fn(), setHeader: vi.fn(),
    locals: {authenticatedUserId: actor, authenticatedAppId: app} };
  await handler(req as never, res as never, vi.fn());
  return { status: res.status.mock.calls[0]?.[0] ?? 200, data: res.json.mock.calls[0]?.[0] };
};

it("binds the verified actor and exact scope/request key for tap slot 119, without trusting effect/source fields", async () => {
 const run = vi.fn(async () => ({status:"slot_not_strikeable"}));
 const handler = createFarmTerraceGridWrite("tap",()=>true,run);
 expect(await call(handler)).toEqual({status:200,data:{status:"slot_not_strikeable"}});
 expect(run).toHaveBeenCalledExactlyOnceWith({actorId:actor,teamId,week:"2026-12-14",layer:12,requestId:"known",
    operation:"tap",parameters:{slot:119,auto:false}});
 expect((await call(handler,{...body,actorId:"untrusted"})).status).toBe(400);
 expect((await call(handler,{...body,damage:100})).status).toBe(400);
 expect((await call(handler,body,"different")).status).toBe(400);
 expect((await call(handler,body,"known","not-farm")).status).toBe(403);
 expect(run).toHaveBeenCalledTimes(1);
});

it("keeps auto, T04, T06, ordinary talismans and Gonggong distinct; validates zero-based input", async () => {
 const run = vi.fn(async () => ({status:"unconfirmed"}));
 const tap = createFarmTerraceGridWrite("tap",()=>true,run);
 expect((await call(tap,{...body,slot:0})).status).toBe(200);
 expect((await call(tap,{...body,slot:120})).status).toBe(400);
 expect((await call(tap,{...body,slot:0,auto:true})).status).toBe(400);
 expect((await call(tap,{...body,slot:null,auto:true})).status).toBe(200);
 const dmg = createFarmTerraceGridWrite("damage",()=>true,run);
 expect((await call(dmg,{requestId:"known",scope,id:"T04",slot:0})).status).toBe(200);
 expect((await call(dmg,{requestId:"known",scope,id:"T06",slot:0})).status).toBe(400);
 expect((await call(dmg,{requestId:"known",scope,id:"T06",slot:null})).status).toBe(200);
 const activate = createFarmTerraceGridWrite("talisman",()=>true,run);
 expect((await call(activate,{requestId:"known",scope,id:"T04"})).status).toBe(400);
 expect((await call(activate,{requestId:"known",scope:{...scope,layer:13},id:"T11"})).status).toBe(200);
 const mountain = createFarmTerraceGridWrite("gonggong",()=>true,run);
 expect((await call(mountain,{requestId:"known",scope})).status).toBe(400);
 expect((await call(mountain,{requestId:"known",scope:{...scope,layer:13}})).status).toBe(200);
});

it("disabled or missing provider never writes; unknown positive receipts are not shown as a settled mutation",async()=>{
 const run = vi.fn<() => Promise<unknown>>();
 expect((await call(createFarmTerraceGridWrite("tap",()=>false,run))).status).toBe(404);
 expect(run).not.toHaveBeenCalled();
 run.mockResolvedValueOnce(null).mockResolvedValueOnce({status:"ok",secret:"test"}).mockRejectedValueOnce(new Error("private"));
 const handler=createFarmTerraceGridWrite("tap",()=>true,run);
 for(let i=0;i<3;i++) expect(await call(handler)).toEqual({status:503,data:{error:"FARM_TERRACE_WRITE_UNAVAILABLE"}});
});
it("only returns an actual tier-matching sprite code and separately validates the event occurrence ID",async()=>{
  const event={tier:1,at:123,label:"水脈初通",sprite_code:"initial-04",event_id:"00000000-0000-4000-8000-000000000301"};
  const ok={status:"ok",slot:119,kind:"mark",damage:100,barrier_left:100,cleared:false,marks:2,
    quota:{stamp_remaining:2,assist_remaining:0,remaining:2},event};
  const run=vi.fn<()=>Promise<unknown>>().mockResolvedValueOnce(ok)
    .mockResolvedValueOnce({...ok,event:{...event,sprite_code:"resonance-01"}})
    .mockResolvedValueOnce({...ok,event:{...event,code:"initial-02"}})
    .mockResolvedValueOnce({...ok,event:{...event,event_id:undefined}})
    .mockResolvedValueOnce({...ok,event:{...event,label:"清風拂塵"}})
    .mockResolvedValueOnce({...ok,event:{...event,sprite_code:"initial-02",label:"清風拂塵"}});
  const handler=createFarmTerraceGridWrite("tap",()=>true,run);
  expect(await call(handler)).toMatchObject({status:200,data:{event}});
  for(let i=0;i<5;i++)expect((await call(handler)).status).toBe(503);
});

it("does not display settled damage on a different or nonexistent cell",async()=>{
  const ok={status:"ok",slot:119,kind:"mark",damage:100,barrier_left:0,cleared:true,marks:2,
    quota:{stamp_remaining:2,assist_remaining:0,remaining:2},event:null};
  const run=vi.fn<()=>Promise<unknown>>().mockResolvedValueOnce({...ok,slot:118})
    .mockResolvedValueOnce({...ok,slot:120}).mockResolvedValueOnce({...ok,cleared:false})
    .mockResolvedValueOnce(ok);
  const handler=createFarmTerraceGridWrite("tap",()=>true,run);
  for(let i=0;i<3;i++) expect((await call(handler)).status).toBe(503);
  expect(await call(handler)).toEqual({status:200,data:ok});
});

it("T04 only accepts its chosen rock receipt; T06 returns one to three distinct existing slots",async()=>{
  const hit=(slot:number)=>({slot,damage:80,barrier_left:40,cleared:false});
  const run=vi.fn<()=>Promise<unknown>>()
    .mockResolvedValueOnce({status:"ok",targets:[hit(119)],marks:1})
    .mockResolvedValueOnce({status:"ok",targets:[hit(1),hit(2),hit(3),hit(4)],marks:1})
    .mockResolvedValueOnce({status:"ok",targets:[hit(1),hit(1)],marks:1})
    .mockResolvedValueOnce({status:"ok",targets:[hit(120)],marks:1})
    .mockResolvedValueOnce({status:"ok",targets:[hit(119)],marks:1});
  const dmg=createFarmTerraceGridWrite("damage",()=>true,run);
  expect((await call(dmg,{requestId:"known",scope,id:"T04",slot:118})).status).toBe(503);
  for(let i=0;i<3;i++) expect((await call(dmg,{requestId:"known",scope,id:"T06",slot:null})).status).toBe(503);
  expect((await call(dmg,{requestId:"known",scope,id:"T06",slot:null})).status).toBe(200);
});

it("accepts the exact native Gonggong receipt, not a fabricated barrier requirement", async () => {
  const native={status:"ok",damage:136,marks:2};
  const run=vi.fn<()=>Promise<unknown>>().mockResolvedValueOnce(native)
    .mockResolvedValueOnce({...native,barrier_left:"fake"})
    .mockResolvedValueOnce({...native,damage:0});
  const handler=createFarmTerraceGridWrite("gonggong",()=>true,run);
  const action={requestId:"known",scope:{...scope,layer:13}};
  expect(await call(handler,action)).toEqual({status:200,data:native});
  expect((await call(handler,action)).status).toBe(503);
  expect((await call(handler,action)).status).toBe(503);
});

it("maps only a matching native fruit queue to client success without exposing private queue fields",async()=>{
 const run=vi.fn<()=>Promise<unknown>>().mockResolvedValueOnce({status:"ok",activation:"queued",layer:12})
  .mockResolvedValueOnce({status:"ok",activation:"queued",layer:11})
  .mockResolvedValueOnce({status:"ok",activation:"queued",layer:12,fruit:"hidden"})
  .mockResolvedValueOnce({status:"no_eligible_fruit"})
  .mockResolvedValueOnce({status:"layer_talisman_already_queued"})
  .mockResolvedValueOnce({status:"weekly_limit"})
  .mockResolvedValueOnce({status:"ok",activation:"queued",layer:12});
 const handler=createFarmTerraceGridWrite("talisman",()=>true,run);
 const action={requestId:"known",scope,id:"T07"};
 expect(await call(handler,action)).toEqual({status:200,data:{status:"ok"}});
 expect((await call(handler,action)).status).toBe(503);
 expect((await call(handler,action)).status).toBe(503);
 for(const status of ["closed","closed","daily_limit"])
   expect(await call(handler,action)).toEqual({status:200,data:{status}});
 expect((await call(handler,{...action,id:"T01"})).status).toBe(503);
});
