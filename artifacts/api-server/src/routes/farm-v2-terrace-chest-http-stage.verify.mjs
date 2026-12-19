import assert from "node:assert/strict";
import {createServer} from "node:http";
import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {randomUUID} from "node:crypto";
import {mountFarmTerraceChest} from "./farm-v2-terrace-chest.ts";
const psql=async(sql)=> (await promisify(execFile)(process.env.QA_PSQL,["-X","-h","127.0.0.1","-p","56443","-U","postgres","-d","postgres","-v","ON_ERROR_STOP=1","-qAt","-c",sql])).stdout.trim();
const mode="SET farm_v2.terrace_isolated='synthetic-proof-only'; SET terrace_chest.qa='disposable'; SET farm_v2.terrace_chest_http_stage='verified-local';";
const actor=(n)=>"51000000-0000-4000-8000-00000000000"+n;
let calls=0;const handlers={};
mountFarmTerraceChest({get:(p,h)=>handlers["GET "+p]=h,post:(p,h)=>handlers["POST "+p]=h},{query:async(sql,values)=>{
 calls++;
 // Loopback psql fixture only; production handler uses genuine PG bind arguments.
 const body=sql.replace(/\$(\d+)/g,(_,i)=>{
  const value=values[Number(i)-1];
  if(typeof value==="number"){assert.equal(Number.isSafeInteger(value),true);return String(value);}
  assert.match(value,/^(?:[a-f0-9-]{36}|[FLX])$/);return "'"+value+"'";
 });
 return {rows:[{result:JSON.parse(await psql(mode+"SET ROLE farm_v2_runtime;"+body))}]};
}});
const server=createServer(async(req,res)=>{
 const addr=new URL(req.url,"http://127.0.0.1");const h=handlers[req.method+" "+addr.pathname];
 if(!h){res.statusCode=404;res.end();return;}
 const who=req.headers.authorization;
 // Inject synthetic verified launch middleware output in this harness; use
 // the canonical runtime resolver and real dispatch after that boundary.
 res.locals=who?{authenticatedAppId:who==="wrong"?"other":"qiankun-futian",authenticatedUserId:actor(who==="wrong"?1:Number(who))}:{};
 res.status=(n)=>{res.statusCode=n;return res;};res.json=(x)=>{res.setHeader("Content-Type","application/json");res.end(JSON.stringify(x));};
 let data="";for await(const chunk of req)data+=chunk;
 await h({method:req.method,query:Object.fromEntries(addr.searchParams),body:data?JSON.parse(data):undefined},res);
});
await new Promise(r=>server.listen(0,"127.0.0.1",r));
async function call(who,body,query="") {
 const r=await fetch("http://127.0.0.1:"+server.address().port+"/farm/v2/terrace/chests"+query,{method:body?"POST":"GET",headers:{Authorization:String(who),"Content-Type":"application/json"},body:body&&JSON.stringify(body)});
 assert.equal(r.headers.get("cache-control"),"private, no-store");return [r.status,await r.json()];
}
const balances=async(n)=>JSON.parse(await psql(mode+"select farm_v2_terrace.fruit_shop_balance_at('"+actor(n)+"',now());"));
const open=(m)=>({tier:"X",mode:m,id:randomUUID()});
try {
 delete process.env.FARM_V2_TERRACE_CHEST_ENABLED;
 assert.equal((await call(1))[0],503);assert.equal(calls,0);
 process.env.FARM_V2_TERRACE_CHEST_ENABLED="1";
 assert.equal((await call("wrong"))[0],403);assert.equal((await call(1,undefined,"?actor="+actor(2)))[0],400);assert.equal(calls,0);
 assert.equal((await call(1))[0],503); // RPC release gate still default closed
 await psql(mode+"UPDATE farm_v2_terrace_chest_delivery.stage_gate SET enabled=true");
 assert.equal(await psql("select has_function_privilege('authenticated','farm_v2_terrace_chest_delivery.open_mine(uuid,uuid,text,int)','EXECUTE') or has_table_privilege('farm_v2_runtime','terrace_chest.native_open_events','SELECT,INSERT');"),"f");
 assert.deepEqual(await call(1),[200,{status:"ok",sealed:{F:0,L:0,X:3}}]);
 assert.deepEqual(await call(2),[200,{status:"ok",sealed:{F:0,L:0,X:0}}]);
 assert.deepEqual(await balances(1),{zhuguo:0,putiguo:0,zaohuaguo:0});
 const one=open("one"), all=open("all");
 const [oneStatus,oneReceipt]=await call(1,one);assert.equal(oneStatus,200);assert.deepEqual(oneReceipt.totals,{vermilion_fruit:12});
 assert.deepEqual(await call(1,one),[200,oneReceipt]);
 const [allStatus,allReceipt]=await call(1,all);assert.equal(allStatus,200);assert.deepEqual(allReceipt.totals,{bodhi_fruit:6,creation_fruit:3});
 assert.deepEqual(await call(1,all),[200,allReceipt]);
 assert.deepEqual(await balances(1),{zhuguo:12,putiguo:6,zaohuaguo:3});
 const bad=open("all");assert.equal((await call(3,bad))[0],503);assert.equal((await call(3,bad))[0],503);
 assert.deepEqual(await call(3),[200,{status:"ok",sealed:{F:0,L:0,X:2}}]);assert.deepEqual(await balances(3),{zhuguo:0,putiguo:0,zaohuaguo:0});
 assert.equal(await psql("select count(*) from terrace_chest.open_receipts where request_id='"+bad.id+"';"),"0");
 console.log("PASS exact mounted HTTP chest GET/POST + native PG: closed before DB, native ACL, sealed privacy, 3 exact fruit rewards, FIFO single/batch replay, mixed fruit/material rollback");
}finally{server.close();}
