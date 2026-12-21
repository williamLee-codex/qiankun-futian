import express from "express";
import {once} from "node:events";
import {afterAll,beforeAll,beforeEach,describe,expect,it,vi} from "vitest";
import type {RequestHandler} from "express";
const h=vi.hoisted(()=>({
  actor:"00000000-0000-4000-a100-000000000010",
  second:"00000000-0000-4000-a100-000000000013",
  friend:"00000000-0000-4000-a100-000000000011",
  blocked:"00000000-0000-4000-a100-000000000012",
  key:"00000000-0000-4000-a100-000000000001",
  query:vi.fn(), roster:vi.fn(), authority:vi.fn(), mutate:vi.fn(),
}));
vi.mock("@workspace/db",()=>({db:{},pool:{options:{connectionString:"postgres://test@127.0.0.1:5439/farm_v2_friend_one_click"},query:h.query,connect:async()=>({query:async()=>({rows:[{acquired:true}]}),release:()=>{}})},farmV2LandTable:{},farmV2PlayerStateTable:{}}));
vi.mock("../middlewares/farm-v2-launch-auth",()=>({requireFarmV2LaunchIdentity:((req,res,next)=>{
  const token=req.header("authorization");
  if(token!=="Bearer 1"&&token!=="Bearer 2"){res.sendStatus(401);return;}
  Object.assign(res.locals,{authenticatedUserId:token==="Bearer 1"?h.actor:h.second,authenticatedAppId:"qiankun-futian",launchToken:token});
  next();
}) satisfies RequestHandler}));
vi.mock("./farm-v2-platform",()=>({farmV2PlatformConnection:()=>({base:"http://127.0.0.1:8900",secret:"local"}),farmV2OperationBridgeHeaders:()=>({})}));
vi.mock("./farm-v2-platform-fetch",()=>({farmV2PlatformFetch:h.roster}));
vi.mock("./farm-v2-friend-authority",()=>({withFarmFriendAuthority:h.authority}));
vi.mock("./farm-v2-friend-actions",()=>({mutateFarmV2FriendOneClick:h.mutate}));
import {createFarmFriendOneClickHttpProof} from "./farm-friend-one-click-http-proof";

const holder=new Map<string,{plan:unknown;receipt:unknown;progress?:unknown}>();
const children=new Map<string,{action:string;response:unknown;transaction_state:string}>();
const synthetic=Array.from({length:49},(_,i)=>"00000000-0000-4000-aa00-"+String(i+100).padStart(12,"0"));
let count=50;
const core=(actorId:string)=>({ownerId:actorId,allowed:true,friends:
  [h.friend,h.blocked,...synthetic].slice(0,count).map(id=>({id,mutual:true,farmerEligible:false,paidFields:[true,true,true]}))});
let origin:string;
const app=express();
app.use(express.json(),createFarmFriendOneClickHttpProof());
let server:ReturnType<typeof app.listen>;
beforeAll(async()=>{
 server=app.listen(0,"127.0.0.1");await once(server,"listening");
 const addr=server.address();if(!addr||typeof addr==="string")throw new Error("missing localhost");
 origin="http://127.0.0.1:"+addr.port;
});
afterAll(async()=>{vi.unstubAllEnvs();await new Promise<void>(done=>server.close(()=>done()));});
beforeEach(()=>{
 vi.resetAllMocks(); holder.clear(); children.clear(); count=50;
 vi.stubEnv("NODE_ENV","test");vi.stubEnv("VERCEL_ENV","");
 vi.stubEnv("FARM_V2_ONE_CLICK_FRIEND_PROOF","1");
 vi.stubEnv("DATABASE_URL","postgres://test@127.0.0.1:5439/farm_v2_friend_one_click");
 vi.stubEnv("PLATFORM_BASE_URL","http://127.0.0.1:8900/");
 h.query.mockImplementation(async(sql:string,params:string[]=[] )=>{
  if(sql.includes("current_database()"))return {rows:[{isolated:true}]};
  const pair=params[0]+":"+params[1];
  if(sql.includes("from public.farm_v2_mutation"))return {rows:children.has(pair)?[children.get(pair)]:[]};
  if(sql.startsWith("insert"))holder.set(pair,holder.get(pair)??{plan:JSON.parse(params[2]),receipt:null});
  if(sql.includes("set progress="))holder.get(pair)!.progress=JSON.parse(params[2]);
  if(sql.includes("set receipt="))holder.get(pair)!.receipt??=JSON.parse(params[2]);
  return {rows:holder.has(pair)?[holder.get(pair)]:[]};
 });
 h.roster.mockImplementation(async(_url,init)=>new Response(JSON.stringify(core(
   JSON.parse(init.body).launchToken==="Bearer 1"?h.actor:h.second))));
 h.authority.mockImplementation(async(input,fn)=>{
  if(input.targetId!==h.friend)throw new Error("MUTUAL_FRIEND_REQUIRED");
  return fn();
 });
 h.mutate.mockImplementation(async(input,roster)=>{
  await roster();
  const response={oneClick:true,successful:true,landIds:[4]};
  children.set(input.userId+":"+input.requestId,{action:`FRIEND:${input.kind}:${input.targetId}:AUTO`,response,transaction_state:"COMPLETED"});
  return response;
 });
});
const call=(body:unknown={},token="Bearer 1",id=h.key,op="borrow")=>fetch(origin+"/farm/v2/friends/"+op+"-all-proof",{
 method:"POST",headers:{"content-type":"application/json",authorization:token,"x-request-id":id},body:JSON.stringify(body),
});

describe("borrow-all disposable HTTP entry",()=>{
 it.each([29,30,31,49,50,51])("uses only Core's effective friend count (%i)",async(n)=>{
  for(const [op,min] of [["assist",30],["borrow",50]] as const){
   count=n;holder.clear();children.clear();
   const r=await call({},"Bearer 1",h.key,op);
   expect(r.status).toBe(n<min?403:200);
   if(n<min){
    expect(await r.json()).toEqual({error:"FRIEND_BATCH_LOCKED",effectiveFriendCount:n,required:min});
    expect(holder.size).toBe(0);
   }else expect(await r.json()).toMatchObject({status:"complete",successful:1,skipped:n-1});
  }
 });
 it("pauses saved work immediately if a deletion drops below 50 and resumes the same batch",async()=>{
  h.authority.mockImplementationOnce(async(_input,fn)=>fn()).mockRejectedValueOnce(new Error("UPSTREAM_TEMPORARY_FAILURE"));
  expect(await (await call()).json()).toMatchObject({status:"pending",successful:1});
  count=49;
  expect(await (await call()).json()).toMatchObject({status:"pending",successful:1,blocked:"FRIEND_BATCH_LOCKED"});
  expect(h.mutate).toHaveBeenCalledOnce();
  count=50;
  expect(await (await call()).json()).toMatchObject({status:"complete",successful:1});
  count=49;
  expect(await (await call()).json()).toMatchObject({status:"complete",successful:1});
  expect(h.mutate).toHaveBeenCalledOnce();
 });
 it("fails closed in hosted environment and without a valid launch identity",async()=>{
  vi.stubEnv("VERCEL_ENV","preview");
  expect((await call()).status).toBe(404);
  vi.stubEnv("VERCEL_ENV","");
  expect((await call({},"")).status).toBe(401);
  expect(h.query).not.toHaveBeenCalled();
 });
 it("rejects client-controlled targets and invalid batch identifiers before accessing state",async()=>{
  expect((await call({targetId:h.friend})).status).toBe(400);
  expect((await call({},"Bearer 1","bad")).status).toBe(400);
  expect(h.query).not.toHaveBeenCalled();
 });
 it("refuses a non-isolated database scope before loading the roster",async()=>{
  h.query.mockResolvedValueOnce({rows:[{isolated:false}]});
  expect((await call()).status).toBe(409);
  expect(h.roster).not.toHaveBeenCalled();
  expect(h.authority).not.toHaveBeenCalled();
 });
 it("does not accept a roster whose signed Core response belongs to another actor",async()=>{
  h.roster.mockResolvedValueOnce(new Response(JSON.stringify(core(h.second))));
  expect((await call()).status).toBe(409);
  expect(holder.size).toBe(0);
  expect(h.mutate).not.toHaveBeenCalled();
 });
 it("binds the authenticated actor, attempts every verified friend with Core permits, and isolates receipt replay",async()=>{
  const initial=await call();
  expect(initial.status).toBe(200);
  expect(await initial.json()).toEqual({status:"complete",successful:1,skipped:49,failed:0,pending:0});
  expect(h.authority.mock.calls.slice(0,2).map(([x])=>[x.userId,x.targetId])).toEqual([[h.actor,h.friend],[h.actor,h.blocked]]);
  expect(h.mutate.mock.calls[0][0].requestId).toMatch(/^farm-borrow-all:/);
  expect(h.mutate).toHaveBeenCalledTimes(1);
  expect(h.mutate.mock.calls[0][0]).toMatchObject({kind:"BORROW",expectedFarmDayStart:expect.any(Number)});
  expect(await (await call()).json()).toEqual({status:"complete",successful:1,skipped:49,failed:0,pending:0});
  expect(h.authority).toHaveBeenCalledTimes(50);
  expect((await call({},"Bearer 2")).status).toBe(200);
  expect(h.mutate.mock.calls[1][0].userId).toBe(h.second);
  expect(holder.size).toBe(2);
 });
 it("counts an already committed child after its relationship changes during a pending batch",async()=>{
  h.authority.mockImplementationOnce(async(_input,fn)=>fn()).mockRejectedValueOnce(new Error("UPSTREAM_TEMPORARY_FAILURE"));
  expect(await (await call()).json()).toEqual({status:"pending",successful:1,skipped:0,failed:0,pending:49});
  h.authority.mockRejectedValue(new Error("MUTUAL_FRIEND_REQUIRED"));
  expect(await (await call()).json()).toEqual({status:"complete",successful:1,skipped:49,failed:0,pending:0});
  expect(h.mutate.mock.calls[0][0].requestId).toMatch(/^farm-borrow-all:/);
  expect(h.mutate).toHaveBeenCalledTimes(1);
 });
 it("reopens the same plan for a repeated request id without a second debit",async()=>{
  const first=await call(); const body=await first.json();
  expect(first.status).toBe(200);
  const debits=h.mutate.mock.calls.length;
  const again=await call(); const againBody=await again.json();
  expect(again.status).toBe(200);
  expect(againBody).toEqual(body);
  expect(h.mutate.mock.calls.length).toBe(debits);
 });

 it("never settles assets from a GET, whether or not a plan exists",async()=>{
  const before=await fetch(origin+"/farm/v2/friends/borrow-all-proof",{
    method:"GET",headers:{authorization:"Bearer 1","x-request-id":h.key}});
  expect(before.status).toBe(405);
  expect(h.mutate.mock.calls.length).toBe(0);
  expect(holder.size).toBe(0);
  const started=await call(); expect(started.status).toBe(200);
  const debits=h.mutate.mock.calls.length;
  const after=await fetch(origin+"/farm/v2/friends/borrow-all-proof",{
    method:"GET",headers:{authorization:"Bearer 1","x-request-id":h.key}});
  expect(after.status).toBe(405);
  expect(h.mutate.mock.calls.length).toBe(debits);
 });

 it("keeps one settlement when two starts race on the same request id",async()=>{
  const [a,b]=await Promise.all([call(),call()]);
  const [x,y]=await Promise.all([a.json(),b.json()]);
  expect(a.status).toBe(200); expect(b.status).toBe(200);
  expect(x).toEqual(y);
  expect(x).toMatchObject({status:"complete",successful:1});
  expect(h.mutate.mock.calls.length).toBe(1);
 });
});
