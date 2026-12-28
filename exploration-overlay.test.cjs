const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const root=__dirname,receipt=JSON.parse(fs.readFileSync(path.join(root,'exploration-serverless-overlay-receipt.json'),'utf8'));
const base=fs.readFileSync(receipt.basePath,'utf8'),candidate=fs.readFileSync(path.join(root,'exploration-serverless.local-candidate.mjs'),'utf8');
const marker='/* FARM EXPLORATION V1 isolated append */',from=candidate.indexOf(marker),to=candidate.indexOf('mountFarmV2PlanterVouchers(',from);
const inserted=candidate.slice(from,to);
assert.equal(candidate.slice(0,from)+candidate.slice(to),base);
assert(base.slice(0,from).includes('router2.use("/farm/v2", requireFarmV2LaunchIdentity);'));
const routes=new Map(),calls=[];
vm.runInNewContext(inserted,{router2:{get:(p,h)=>routes.set(p,h),post:(p,h)=>routes.set(p,h)},pool:{query:async(sql,args)=>{calls.push({sql,args});return {rows:[{result:{status:"ready"}}]}}}});
const user="11111111-1111-4111-8111-111111111111",id="11111111-1111-4111-8111-111111111112";
async function invoke(route,locals,body) {
 let out;const res={locals,setHeader(){},status(n){this.code=n;return this},json(b){out={status:this.code??200,body:b}}};
 await routes.get(route)({body,header:()=>id},res);return out;
}
test("exact prebuilt insertion mounts four protected paths and denies anonymous/wrong app",async()=>{
 assert.equal(routes.size,4);
 assert.equal((await invoke("/farm/v2/exploration",{},{})).status,403);
 assert.equal((await invoke("/farm/v2/exploration",{authenticatedUserId:user,authenticatedAppId:"other"},{})).status,403);
 assert.equal((await invoke("/farm/v2/exploration",{authenticatedUserId:"wrong",authenticatedAppId:"qiankun-futian"},{})).status,403);
 assert.equal(calls.length,0);
});
test("trusted authenticated actor-only writes; body cannot override actor",async()=>{
 const locals={authenticatedUserId:user,authenticatedAppId:"qiankun-futian"};
 assert.equal((await invoke("/farm/v2/exploration/collect",locals,{guideId:"ch1-guide-01",requestId:id,userId:"victim"})).status,400);
 assert.equal((await invoke("/farm/v2/exploration/collect",locals,{guideId:"ch1-guide-01",requestId:id})).status,200);
 assert.deepEqual(Array.from(calls.at(-1).args),[user,"ch1-guide-01",id]);
 assert.equal((await invoke("/farm/v2/exploration/claim",locals,{chestId:"ch1-chest-01",requestId:id})).status,200);
 assert.equal((await invoke("/farm/v2/consumables/choice-pot",locals,{grade:"earth",species:6,requestId:id})).status,200);
 assert.equal(calls.length,3);
});
