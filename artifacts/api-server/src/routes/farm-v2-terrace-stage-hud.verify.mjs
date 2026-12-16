import assert from "node:assert/strict";
import {createServer} from "node:http";
import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {readFileSync} from "node:fs";
import {createFarmTerraceStageHud} from "./farm-v2-terrace-stage-hud.ts";
const id=(n)=>"51000000-0000-4000-8000-00000000000"+n;
let enabled=false,calls=0,denied=false;
const src=readFileSync(new URL("./farm-v2.ts",import.meta.url),"utf8");
assert.ok(src.indexOf('router.get("/farm/v2/terrace/hud"')>src.indexOf('router.use("/farm/v2", requireFarmV2LaunchIdentity)'));
const query=async(sql,params)=>{
 calls++;
 if(denied)return {rows:[{attested:false}]};
 if(params.length){assert.equal(params.length,1);assert.match(params[0],/^[a-f0-9-]{36}$/);sql=sql.replace("$1","'"+params[0]+"'");}
 const out=(await promisify(execFile)(process.env.QA_PSQL,["-X","-w","-h","127.0.0.1","-p","56440","-U","postgres","-d","farm_v2_terrace_664_stage","-qAt","-v","ON_ERROR_STOP=1","-c","BEGIN READ ONLY; SET LOCAL ROLE farm_v2_runtime; "+sql+";ROLLBACK"])).stdout.trim();
 return {rows:[params.length?{result:JSON.parse(out)}:{attested:out==="t"}]};
};
const h=createFarmTerraceStageHud(()=>enabled,query);
const server=createServer((req,res)=>{
 const path=new URL(req.url,"http://127.0.0.1");
 const who=req.headers.authorization;
 // Synthetic launch middleware output; actual route mount order checked above.
 res.locals=who?{authenticatedAppId:who==="wrong"?"other":"qiankun-futian",authenticatedUserId:id(who==="wrong"?1:Number(who))}:{};
 res.status=(c)=>{res.statusCode=c;return res;};
 res.json=(x)=>{res.setHeader("Content-Type","application/json");res.end(JSON.stringify(x));};
 void h({query:Object.fromEntries(path.searchParams)},res);
});
await new Promise(r=>server.listen(0,"127.0.0.1",r));
const f=async(who,path="")=>{
 const r=await fetch("http://127.0.0.1:"+server.address().port+"/farm/v2/terrace/hud"+path,{headers:who?{Authorization:who}:{}});
 assert.equal(r.headers.get("cache-control"),"private, no-store");return [r.status,await r.json()];
};
try{
 assert.equal((await f("1"))[0],404);enabled=true;
 assert.equal((await f())[0],403);assert.equal((await f("wrong"))[0],403);assert.equal((await f("1","?actor="+id(2)))[0],400);assert.equal(calls,0);
 denied=true;assert.deepEqual(await f("1"),[503,{error:"TERRACE_HUD_SCHEMA_UNVERIFIED"}]);assert.equal(calls,1);denied=false;
 const [one,a]=await f("1"),[two,b]=await f("2");
 assert.equal(one,200,JSON.stringify(a));assert.equal(two,200);assert.equal(a.teams.length,1);assert.equal(b.teams.length,1);
 assert.equal(a.teams[0].name,"visible");assert.equal(b.teams[0].name,"other");assert.equal(a.teams[0].obstacles.length,120);assert.equal(a.teams[0].obstacles[119].hp,37);
 assert.equal((await f("3"))[0],403);
 console.log("PASS actual loopback HTTP and EXECUTE-only PostgreSQL read: default-off/no calls, bad app and overrides, unattested closed, 120 slots, isolated teams and invalid actor");
}finally{server.close();}
