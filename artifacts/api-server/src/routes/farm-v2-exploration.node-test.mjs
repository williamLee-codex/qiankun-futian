import test from "node:test";
import assert from "node:assert/strict";
import { mountFarmV2Exploration } from "./farm-v2-exploration.ts";

const user="11111111-1111-4111-8111-111111111111";
const requestId="11111111-1111-4111-8111-111111111112";
function fixture(reply={status:"ready"}) {
 const routes=new Map();const reads=[];
 mountFarmV2Exploration({get:(p,h)=>routes.set(p,h),post:(p,h)=>routes.set(p,h)},async (sql,values)=>{reads.push({sql,values});return {rows:[{result:reply}]}});
 async function invoke(path,body,allowed=true,header=requestId) {
  let out;
  const res={locals:allowed?{authenticatedAppId:"qiankun-futian",authenticatedUserId:user}:{},setHeader(){},status(n){this.code=n;return this},json(b){out={code:this.code??200,body:b}}};
  await routes.get(path)({body,header:()=>header},res);
  return out;
 }
 return {invoke,reads};
}
test("reject unverified identity and injected fields",async()=>{const f=fixture();assert.equal((await f.invoke("/farm/v2/exploration",undefined,false)).code,403);assert.equal((await f.invoke("/farm/v2/exploration/collect",{guideId:"ch1-guide-01",requestId,userId:"victim"})).code,400);assert.equal(f.reads.length,0)});
test("48 stable IDs use parameterized actor-scoped query",async()=>{const f=fixture({status:"collected"});for(const [ch,n] of [[1,20],[2,28]])for(let i=1;i<=n;i++){const guideId="ch"+ch+"-guide-"+String(i).padStart(2,"0");assert.equal((await f.invoke("/farm/v2/exploration/collect",{guideId,requestId})).code,200);assert.deepEqual(f.reads.at(-1).values,[user,guideId,requestId]);}assert.equal(f.reads.length,48);assert.equal((await f.invoke("/farm/v2/exploration/collect",{guideId:"ch2-guide-29",requestId})).code,400)});
test("12 chest IDs and 18 choices",async()=>{const f=fixture({status:"claimed"});for(const ch of [1,2])for(let i=1;i<=6;i++){const chestId="ch"+ch+"-chest-0"+i;assert.equal((await f.invoke("/farm/v2/exploration/claim",{chestId,requestId})).code,200)}for(const grade of ["yellow","mystic","earth"])for(let species=1;species<=6;species++)assert.equal((await f.invoke("/farm/v2/consumables/choice-pot",{grade,species,requestId})).code,200);assert.equal(f.reads.length,30);assert.equal((await f.invoke("/farm/v2/consumables/choice-pot",{grade:"heaven",species:1,requestId})).code,400);assert.equal((await f.invoke("/farm/v2/consumables/choice-pot",{grade:"earth",species:7,requestId})).code,400)});
test("request header mismatch, unavailable authority and not-ready response",async()=>{const f=fixture({status:"not_ready"});assert.equal((await f.invoke("/farm/v2/exploration/claim",{chestId:"ch1-chest-01",requestId},true,"bad")).code,400);assert.equal((await f.invoke("/farm/v2/exploration/claim",{chestId:"ch1-chest-01",requestId})).code,409);const m=fixture(null);assert.equal((await m.invoke("/farm/v2/exploration",null)).code,503)});
