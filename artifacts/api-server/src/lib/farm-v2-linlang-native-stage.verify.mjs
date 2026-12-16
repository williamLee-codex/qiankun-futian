import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {randomUUID} from "node:crypto";
import {resolve,join} from "node:path";
import {pathToFileURL} from "node:url";
const rq=createRequire(import.meta.url);
const target=new URL(process.env.DATABASE_URL);
assert.equal(target.hostname,"127.0.0.1");assert.equal(target.pathname,"/farm_v2_chaos_qa");
process.env.FARM_V2_LOCAL_COINS_ENABLED="1";
process.env.FARM_V2_LINLANG_EXPANDED_PURCHASE_ENABLED="1";
process.env.FARM_V2_LINLANG_DISPLAY_ENABLED="1";
globalThis.fetch=()=>{throw Error("REMOTE_FETCH_FORBIDDEN");};
const root=process.cwd(), bundle=join(process.env.QA_OUTPUT,"linlang-native.cjs");
await rq(process.env.QA_ESBUILD).build({bundle:true,platform:"node",format:"cjs",outfile:bundle,nodePaths:process.env.QA_NODE_PATHS.split(";"),alias:{"@workspace/db":resolve(root,"lib/db/src/index.ts")},
 stdin:{resolveDir:root,contents:"export {mutateFarmV2Workshop} from './artifacts/api-server/src/lib/farm-v2-workshop';export {pool} from './lib/db/src/index';export {workshopState} from './artifacts/qiankun-farm/src/game/v2/workshopRuntime';"}});
const {mutateFarmV2Workshop,pool,workshopState}=rq(bundle);
const a=randomUUID(), b=randomUUID(), price=19888, reward=30;
const base=()=>{const s=structuredClone(workshopState({}));s.decorGallery=Object.fromEntries(Array.from({length:8},(_,i)=>["DF"+String(i+1).padStart(3,"0"),i+1]));s.pots=[1,2,3,4,5,6].map(species=>({id:"p"+species,species,grade:"\u795e",displayed:true,acquiredAt:1}));return{workshop:s};};
try{
 for(const [actor,coins] of [[a,price],[b,price-reward]]){
  await pool.query("insert into auth.users(id) values($1)",[actor]);await pool.query("insert into core.users(auth_user_id,status) values($1,'active')",[actor]);
  await pool.query("insert into public.core_wallets(owner_id) values($1)",[actor]);
  await pool.query("insert into public.farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state) values($1,'{}',$2,'{}','{}','{}')",[actor,base()]);await pool.query("insert into farm_v2_bank.wallets(user_id,balance) values($1,$2)",[actor,coins]);
 }
 const run=(actor,command,requestId=randomUUID())=>mutateFarmV2Workshop({userId:actor,command,requestId,launchToken:"synthetic-no-network"});
 const state=async(actor)=>(await pool.query("select warehouse_state->'workshop' as state from public.farm_v2_player_state where user_id=$1",[actor])).rows[0].state;
 const money=async actor=>(await pool.query("select balance,(select count(*)::int from farm_v2_bank.ledger where user_id=$1) as count from farm_v2_bank.wallets where user_id=$1",[actor])).rows[0];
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
 assert.equal((await pool.query("select coin_balance from public.core_wallets where owner_id=$1",[a])).rows[0].coin_balance,0);
 console.log("PASS exact maintained native DF019 buy/ownership/gallery + place/remove in same DB; gross guard rollback, replay and unchanged central wallet");
}finally{await pool.end();}
