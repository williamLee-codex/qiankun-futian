import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {randomUUID} from "node:crypto";
import {resolve,join} from "node:path";
import {pathToFileURL} from "node:url";
const rq=createRequire(import.meta.url);
const target=new URL(process.env.DATABASE_URL);
assert.equal(target.hostname,"127.0.0.1");
const acl=target.pathname==="/farm_v2_linlang_acl_qa";
if(acl)assert.equal(target.username,"farm_v2_runtime");
else assert.equal(target.pathname,"/farm_v2_chaos_qa");
process.env.FARM_V2_LOCAL_COINS_ENABLED="1";
process.env.FARM_V2_LINLANG_EXPANDED_PURCHASE_ENABLED="1";
process.env.FARM_V2_LINLANG_DISPLAY_ENABLED="1";
globalThis.fetch=()=>{throw Error("REMOTE_FETCH_FORBIDDEN");};
const root=process.cwd(), bundle=join(process.env.QA_OUTPUT,"linlang-native.cjs");
await rq(process.env.QA_ESBUILD).build({bundle:true,platform:"node",format:"cjs",outfile:bundle,nodePaths:process.env.QA_NODE_PATHS.split(";"),alias:{"@workspace/db":resolve(root,"lib/db/src/index.ts")},
 stdin:{resolveDir:root,contents:"export {mutateFarmV2Workshop} from './artifacts/api-server/src/lib/farm-v2-workshop';export {pool} from './lib/db/src/index';export {Pool} from 'pg';export {LINLANG_SERIES_ITEMS} from './artifacts/qiankun-farm/src/game/v2/linlangSeriesRules';export {RELEASED_DECOR} from './artifacts/qiankun-farm/src/game/v2/decorCatalog';export {workshopState} from './artifacts/qiankun-farm/src/game/v2/workshopRuntime';"}});
const {mutateFarmV2Workshop,pool,Pool,workshopState,LINLANG_SERIES_ITEMS,RELEASED_DECOR}=rq(bundle);
const adminUri=new URL(target);adminUri.username="postgres";
const admin=acl?new Pool({connectionString:adminUri.toString()}):pool;
const a=randomUUID(), b=randomUUID(), price=19888, reward=30;
const base=()=>{const s=structuredClone(workshopState({}));s.decorGallery=Object.fromEntries(Array.from({length:8},(_,i)=>["DF"+String(i+1).padStart(3,"0"),i+1]));s.pots=[1,2,3,4,5,6].map(species=>({id:"p"+species,species,grade:"\u795e",displayed:true,acquiredAt:1}));return{workshop:s};};
try{
 if(acl){
  const role=(await pool.query("select current_user as current,session_user as session,rolsuper,rolbypassrls from pg_roles where rolname=current_user")).rows[0];
  assert.deepEqual(role,{current:"farm_v2_runtime",session:"farm_v2_runtime",rolsuper:false,rolbypassrls:false});
  assert.equal((await pool.query("select farm_v2_bank.read_balances(gen_random_uuid()) as result")).rows[0].result.coins,0);
  await assert.rejects(pool.query("select 1 from farm_v2_bank.ledger limit 1"),{code:"42501"});
 }
 for(const [actor,coins] of [[a,price],[b,price-reward]]){
  await admin.query("insert into auth.users(id) values($1)",[actor]);await admin.query("insert into core.users(auth_user_id,status) values($1,'active')",[actor]);
  await admin.query("insert into public.core_wallets(owner_id) values($1)",[actor]);
  await admin.query("insert into public.farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state) values($1,'{}',$2,'{}','{}','{}')",[actor,base()]);await admin.query("insert into farm_v2_bank.wallets(user_id,balance) values($1,$2)",[actor,coins]);
 }
 const run=(actor,command,requestId=randomUUID())=>mutateFarmV2Workshop({userId:actor,command,requestId,launchToken:"synthetic-no-network"});
 const state=async(actor)=>(await admin.query("select warehouse_state->'workshop' as state from public.farm_v2_player_state where user_id=$1",[actor])).rows[0].state;
 const money=async actor=>(await admin.query("select balance,(select count(*)::int from farm_v2_bank.ledger where user_id=$1) as count from farm_v2_bank.wallets where user_id=$1",[actor])).rows[0];
 const id=randomUUID();
 await assert.rejects(run(b,{kind:"buyDecor",catalogId:"DF019"}),/FARM_COIN_INSUFFICIENT/);
 assert.deepEqual(await money(b),{balance:price-reward,count:0});assert.equal((await state(b)).decor.length,0);
 const record=await run(a,{kind:"buyDecor",catalogId:"DF019"},id);
 assert.deepEqual(await run(a,{kind:"buyDecor",catalogId:"DF019"},id),record);
 const purchased=await state(a);assert.equal(purchased.decor.length,1);assert.ok(purchased.decorGallery.DF019);
 assert.deepEqual(await money(a),{balance:reward,count:1});
 const decorId=purchased.decor[0].id; await assert.rejects(run(b,{kind:"placeDecor",decorId,slot:1}),/DECOR_NOT_OWNED/);
 await run(a,{kind:"placeDecor",decorId,slot:1});assert.equal((await state(a)).decor[0].slot,1);
 await run(a,{kind:"placeDecor",decorId,slot:null});assert.equal((await state(a)).decor[0].slot,null);
 assert.deepEqual(await money(a),{balance:reward,count:1});
 assert.equal((await admin.query("select coin_balance from public.core_wallets where owner_id=$1",[a])).rows[0].coin_balance,0);
 console.log("PASS exact maintained native DF019 buy/ownership/gallery + place/remove in same DB; gross guard rollback, replay and unchanged central wallet");
 if(acl){console.log("PASS actual farm_v2_runtime LOGIN native DF019; denied raw ledger");process.exitCode=0;}else{
 // New actor starts with no discovery/instances. Every unlock comes from native buys.
 const c=randomUUID(), initial=4000000;
 const fresh=base();fresh.workshop.decorGallery={};
 await admin.query("insert into auth.users(id) values($1)",[c]);
 await admin.query("insert into core.users(auth_user_id,status) values($1,'active')",[c]);
 await admin.query("insert into public.core_wallets(owner_id) values($1)",[c]);
 await admin.query("insert into public.farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state) values($1,'{}',$2,'{}','{}','{}')",[c,fresh]);
 await admin.query("insert into farm_v2_bank.wallets(user_id,balance) values($1,$2)",[c,initial]);
 assert.equal(LINLANG_SERIES_ITEMS.length,50);
 assert.equal(new Set(LINLANG_SERIES_ITEMS.map(x=>x.id)).size,50);
 let balance=initial, count=0, repeats=0, caps=0;
 const receipt7=new Map([[7,"DF019"],[17,"DF021"],[27,"DF031"],[37,"DF041"]]);
 const outcomes=[];
 for(const [i,item] of LINLANG_SERIES_ITEMS.entries()){
  const sku=item.id;
  assert.equal(sku,"DF"+String(i+1).padStart(3,"0"));
  if(receipt7.has(i)){
   const locked={kind:"buyDecor",catalogId:receipt7.get(i)};
   await assert.rejects(run(c,locked),/LINLANG_SERIES_LOCKED/);
   assert.deepEqual(await money(c),{balance,count});
   assert.equal((await state(c)).decorGallery[locked.catalogId],undefined);
  }
  const command={kind:"buyDecor",catalogId:sku}, requestId=randomUUID();
  const receipt=await run(c,command,requestId);
  assert.deepEqual(await run(c,command,requestId),receipt,sku+" replay");
  const after=await state(c), stamp=after.decorGallery[sku];
  const purchased=after.decor.filter(x=>x.catalogId===sku);
  assert.ok(Number.isSafeInteger(stamp)&&stamp>0,sku);
  assert.equal(purchased.length,1,sku);
  assert.equal(purchased[0].slot,null,sku);
  balance-=item.price-30;count++;
  assert.deepEqual(await money(c),{balance,count},sku);
  const decorId=purchased[0].id;
  const slot=1+i%5;
  await run(c,{kind:"placeDecor",decorId,slot});
  assert.equal((await state(c)).decor.find(d=>d.id===decorId).slot,slot,sku);
  await run(c,{kind:"placeDecor",decorId,slot:null});
  assert.equal((await state(c)).decor.find(d=>d.id===decorId).slot,null,sku);
  if(RELEASED_DECOR.find(x=>x.id===sku)?.repeatable){
   await run(c,command); balance-=item.price;count++;repeats++;
   const repeat=await state(c);
   assert.equal(repeat.decor.filter(x=>x.catalogId===sku).length,2,sku);
   assert.equal(repeat.decorGallery[sku],stamp,sku);
  }else{
   await assert.rejects(run(c,command),/DECOR_ALREADY_OWNED/);
   assert.equal((await state(c)).decor.filter(x=>x.catalogId===sku).length,1,sku);
   caps++;
  }
  assert.deepEqual(await money(c),{balance,count},sku);
  outcomes.push(sku);
 }
 const final=await state(c);
 assert.equal(Object.keys(final.decorGallery).length,50);
 assert.equal(final.decor.length,50+repeats);
 assert.ok(final.decor.every(d=>d.slot===null));
 await assert.rejects(run(c,{kind:"placeDecor",decorId:final.decor[0].id,slot:6}),/INVALID_DECOR_SLOT/);
 await assert.rejects(run(c,{kind:"buyDecor",catalogId:"DF051"}),/DECOR_NOT_RELEASED/);
 assert.deepEqual(await money(c),{balance,count});
 assert.equal((await admin.query("select coin_balance from public.core_wallets where owner_id=$1",[c])).rows[0].coin_balance,0);
 console.log(JSON.stringify({nativeSkuPass:outcomes.length,first:outcomes[0],last:outcomes.at(-1),failedSkus:[],progressionBoundaryDenials:receipt7.size,firstReceipts:50,replays:50,displayAndRemove:50,repeatWithoutGift:repeats,cappedSecondPurchase:caps,ledgerRows:count,syntheticNetDebited:initial-balance,centralBalance:0}));
 }
}finally{await pool.end();if(acl)await admin.end();}
