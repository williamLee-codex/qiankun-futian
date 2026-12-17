import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import vm from 'node:vm';
const archive=process.argv[2];
const bytes=readFileSync(archive);
assert.equal(createHash('sha1').update(bytes).digest('hex'),'36f85eb6997a0fb779300cc0bf7f01d9255b12e5');
assert.equal(createHash('sha256').update(bytes).digest('hex'),'901f5bfb7472aedbbaf9b77408aecf5d6e5d9129cafc92e2dbfa45ae3a0b0e5b');
const source=execFileSync('tar',['-xOzf',archive,'serverless.mjs'],{encoding:'utf8',maxBuffer:32*1024*1024});
function excerpt(start,end){
  const a=source.indexOf(start), b=source.indexOf(end,a+start.length);
  assert.ok(a>=0&&b>a); return source.slice(a,b);
}
assert.ok(source.includes('planWorkshopMutation(before, input.command, outputId, now, { collectionDisplay: collectionDisplayEnabled(), caveDisplay: true })'));
const code=excerpt('var DISPLAY_BONUS = {','// ../qiankun-farm/src/game/v2/workshopRuntime.ts')+'\n'+excerpt('function workshopState(w) {','function planFormationMutation(w, command, now) {')+'\n;({planWorkshopMutation,RELEASED_DECOR,DECOR_CATALOG,collectionPoints})';
// Execute only the exact synchronous pure planner and its dependencies. No server entry, HTTP, database, wallet or environment access.
const {planWorkshopMutation:plan,RELEASED_DECOR:released,DECOR_CATALOG:all,collectionPoints}=vm.runInNewContext(code,{structuredClone},{timeout:5000,contextCodeGeneration:{strings:false,wasm:false}});
const fixture=()=>({crops:{},workshop:{pots:Array.from({length:6},(_,i)=>({id:'p'+i,species:i+1,grade:'神',displayed:true,acquiredAt:1})),decor:[],decorGallery:{},potGallery:{},materials:{蘊靈砂:0,九霄玉髓:0},limitedDecor:[{id:'limit',name:'琳琅仙閣',source:'peak',acquiredAt:1}]}});
const prices=[88,188,288,588,888,1288,1888,2888,3888,5888,6888,7888,8888,9888,11888,13888,15888,18888];
test('production bundle only releases original 18 and preserves canonical prices',()=>{
 assert.equal(released.length,18);assert.deepEqual(Array.from(released,c=>c.price),prices);
 assert.equal(all.length,50);
});
for(const enabled of [false,true]){
 const opts={collectionDisplay:enabled,caveDisplay:true};
 for(const c of released){
  test('DF '+c.id+' purchase, receipt, all five positions, removal, repeat protection; collectionDisplay='+enabled,()=>{
   let w=fixture();const first=plan(w,{kind:'buyDecor',catalogId:c.id},'owned',100,opts);
   assert.equal(first.cost,c.price);assert.equal(first.reward,30);assert.equal(first.state.decorGallery[c.id],100);assert.equal(first.state.decor[0].id,'owned');
   w=first.warehouse;
   for(let slot=1;slot<=5;slot++){
    const p=plan(w,{kind:'placeDecor',decorId:'owned',slot},'unused',101+slot,opts);
    assert.equal(p.cost,0);assert.equal(p.reward,0);assert.equal(p.state.decor[0].slot,slot);assert.equal(p.state.decor.length,1);w=p.warehouse;
   }
   const r=plan(w,{kind:'placeDecor',decorId:'owned',slot:null},'unused',110,opts);
   assert.equal(r.state.decor[0].slot,null);assert.equal(r.state.decorGallery[c.id],100);
   assert.throws(()=>plan(r.warehouse,{kind:'placeDecor',decorId:'owned',slot:6},'unused',111,opts),/INVALID_DECOR_SLOT|DECOR_SLOT_INCOMPATIBLE/);
   const again=()=>plan(r.warehouse,{kind:'buyDecor',catalogId:c.id},'owned2',112,opts);
   if(c.repeatable){const x=again();assert.equal(x.reward,0);assert.equal(x.cost,c.price);assert.equal(x.state.decor.length,2);assert.equal(x.state.decorGallery[c.id],100);}
   else assert.throws(again,/DECOR_ALREADY_OWNED/);
  });
 }
 for(const c of all.slice(18)){test(c.id+' future SKU blocked; collectionDisplay='+enabled,()=>{const w=fixture(),snap=JSON.stringify(w);assert.throws(()=>plan(w,{kind:'buyDecor',catalogId:c.id},'no',100,opts),/DECOR_NOT_RELEASED/);assert.equal(JSON.stringify(w),snap);});}
 test('limited slot only owned and unlocked; collectionDisplay='+enabled,()=>{
  const w=fixture();
  const p=plan(w,{kind:'selectLimitedDecor',decorId:'limit'},'unused',100,opts);
  assert.equal(p.state.limitedDecorDisplayId,'limit');assert.equal(p.cost,0);assert.equal(p.reward,0);
  assert.throws(()=>plan(w,{kind:'selectLimitedDecor',decorId:'fake'},'unused',100,opts),/DECOR_NOT_OWNED/);
  w.workshop.pots=[];assert.throws(()=>plan(w,{kind:'selectLimitedDecor',decorId:'limit'},'unused',100,opts),/DECOR_SLOT_LOCKED/);
 });
}
import {planLinlangPurchase} from "../artifacts/api-server/src/lib/farm-v2-linlang-purchase.ts";
const plain=value=>JSON.parse(JSON.stringify(value));
for(const c of released){
 test("candidate parity with deployed "+c.id,()=>{
   const w=fixture();
   const old=plan(w,{kind:"buyDecor",catalogId:c.id},"owned",100,{collectionDisplay:false,caveDisplay:true});
   const next=planLinlangPurchase(w.workshop,c.id,"owned",100);
   assert.deepEqual(plain(next),plain({state:old.state,cost:old.cost,reward:old.reward,referenceId:old.referenceId}));
   if(c.repeatable){
     const old2=plan(old.warehouse,{kind:"buyDecor",catalogId:c.id},"owned2",200,{collectionDisplay:false,caveDisplay:true});
     const next2=planLinlangPurchase(next.state,c.id,"owned2",200);
     assert.deepEqual(plain(next2),plain({state:old2.state,cost:old2.cost,reward:old2.reward,referenceId:old2.referenceId}));
   }
 });
}
import {planLinlangDisplay} from "../artifacts/api-server/src/lib/farm-v2-linlang-display.ts";
for(const enabled of [false,true]){
 const opts={collectionDisplay:enabled,caveDisplay:true};
 test("display candidate matches deployed existing purchase, placement and mode sequence; collectionDisplay="+enabled,()=>{
   let w=fixture();let state=w.workshop;let i=0;
   const commands=[...released.map(c=>({kind:"buyDecor",catalogId:c.id})),
     ...released.slice(0,5).map((c,j)=>({kind:"placeDecor",decorId:"asset"+(j+1),slot:j+1})),
     {kind:"placeDecor",decorId:"asset1",slot:5},{kind:"placeDecor",decorId:"asset2",slot:null},
     ...(enabled?[{kind:"setDecorMode",mode:"auto"},{kind:"placeDecor",decorId:"asset3",slot:2},
       {kind:"setDecorMode",mode:"none"},{kind:"setDecorMode",mode:"manual"},{kind:"setDecorMode",mode:"auto"}]:[])];
   for(const command of commands){
     const id="asset"+(++i),now=100+i;
     const old=plan(w,command,id,now,opts),candidate=planLinlangDisplay(state,command,id,now,enabled);
     assert.deepEqual(plain(candidate),plain({state:old.state,cost:old.cost,reward:old.reward,referenceId:old.referenceId}),JSON.stringify(command));
     w=old.warehouse;state=candidate.state;
   }
 });
}
