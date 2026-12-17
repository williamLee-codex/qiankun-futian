import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import test from "node:test";
import {createFarmV2RankProductionRead,FarmRankReadNotReady} from "../src/lib/farm-v2-rank-production-read.ts";
import {gateFarmV2RankRead,runFarmV2PeakRead,runFarmV2RankRead} from "../src/lib/farm-v2-rank-read.ts";
const id="00000000-0000-4000-8000-000000000001";
const digest=createHash("sha256").update("trusted-definition").digest("hex");
const env={VERCEL_ENV:"production",FARM_V2_RANK_READ_PRODUCTION:"1",FARM_V2_RANK_BOARD_0026_SHA256:digest,FARM_V2_RANK_PEAK_0026_SHA256:digest};
const row={place:"1",mine:true,member_id:id};
const peak={achievement:"all_beasts",label:"Peak",next:null,entries:[row],mine:{place:"1",earnedAt:"2026-12-01T00:00:00Z",private:"secret"},private:"secret"};
const board={kind:"week",board:"harvest",scale:1,period:null,history:[],slots:[{place:1,minimum:"20",score:"50",vacant:false,mine:false,member_id:id}],personal:{place:null,score:null,toMinimum:null,toPrevious:null,toFirst:null,remainingSeconds:null}};
const input={achievement:"all_beasts",after:"0"};
const unused=async()=>{throw Error("not used");};
function fixture(result:unknown, allowed=true, definition="trusted-definition") {
  const calls:string[]=[];
  const read=createFarmV2RankProductionRead(async()=>({
    async query(sql){ calls.push(sql);
      if(sql.startsWith("SELECT pg_get_functiondef")) return {rows:[{definition,allowed}]};
      if(sql.startsWith("SELECT public"))return {rows:[{result}]};
      return {rows:[]};
    },
    release(destroy){calls.push("release:"+destroy);},
  }),unused,()=>env);
  return {read,calls};
}
test("production gate defaults closed; only an explicit correct environment passes",()=>{
  for(const [settings,ok] of [[{VERCEL_ENV:"production"},false],[env,true],[{...env,VERCEL_ENV:"development"},false]] as const){
    let status=0,next=false;
    const res={setHeader:(key:string,value:string)=>assert.deepEqual([key,value],["Cache-Control","private, no-store"]),status:(n:number)=>{status=n;return res;},json:()=>{}};
    gateFarmV2RankRead(()=>settings)({} as never,res as never,()=>{next=true;});
    assert.equal(next,ok); assert.equal(status,ok?0:404);
  }
});
test("qualified board and peak can read only within BEGIN READ ONLY + rollback and hide unapproved fields",async()=>{
  for(const [fixtureResult,invoke] of [[peak,(r:ReturnType<typeof fixture>["read"])=>runFarmV2PeakRead(id,input,r)],[board,(r:ReturnType<typeof fixture>["read"])=>runFarmV2RankRead(id,{kind:"week",board:"harvest",cycle:null},r)]] as const){
    const {read,calls}=fixture(fixtureResult);
    const out=await invoke(read); assert.equal(out.status,200);
    assert(!JSON.stringify(out.body).includes(id));
    assert(!JSON.stringify(out.body).includes("private"));
    assert.equal(calls[0],"BEGIN READ ONLY");
    assert(calls[3].startsWith("SELECT public.farm_v2_rank_read_"));
    assert.deepEqual(calls.slice(-2),["ROLLBACK","release:false"]);
  }
});
test("missing auth does not open DB; incorrect definition or ACL never calls projection",async()=>{
  const a=fixture(peak); assert.equal((await runFarmV2PeakRead(undefined,input,a.read)).status,401); assert.equal(a.calls.length,0);
  for(const f of [fixture(peak,false),fixture(peak,true,"changed")]){
    await assert.rejects(runFarmV2PeakRead(id,input,f.read),FarmRankReadNotReady);
    assert(!f.calls.some(x=>x.startsWith("SELECT public")));
    assert.deepEqual(f.calls.slice(-2),["ROLLBACK","release:false"]);
  }
});
