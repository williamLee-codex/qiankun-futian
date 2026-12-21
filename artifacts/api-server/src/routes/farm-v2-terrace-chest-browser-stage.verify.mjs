import assert from "node:assert/strict";
import {createServer} from "node:http";
import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {randomBytes,randomUUID} from "node:crypto";
import {readFile,mkdir} from "node:fs/promises";
import {resolve,join} from "node:path";
import {createRequire} from "node:module";
import {pathToFileURL} from "node:url";
const reqmod=createRequire(import.meta.url);
const build=reqmod(process.env.QA_ESBUILD).build;
const {chromium}=await import(pathToFileURL(process.env.QA_PLAYWRIGHT).href);
const work=process.cwd(), output=process.env.QA_BROWSER_EVIDENCE;
await mkdir(output,{recursive:true});
const root=resolve(work,"artifacts/qiankun-farm"), api=resolve(work,"artifacts/api-server/src");
const nodePaths=process.env.QA_NODE_PATHS.split(";");
const asset=(name)=>readFile(join(root,"public/images/farm/terrace/chest",name));
await build({bundle:true,platform:"node",format:"cjs",outfile:join(output,"native.cjs"),nodePaths,
 stdin:{resolveDir:api,contents:"export {requireFarmV2LaunchIdentity} from './middlewares/farm-v2-launch-auth'; export {mountFarmTerraceChest} from './routes/farm-v2-terrace-chest';"}});
await build({bundle:true,platform:"browser",format:"esm",jsx:"automatic",outfile:join(output,"view.js"),nodePaths,alias:{react:join(nodePaths[0],"react"),"react-dom":join(nodePaths[1],"react-dom")},
 stdin:{resolveDir:root,loader:"tsx",contents:`
 import React from "react";import {createRoot} from "react-dom/client";
 import {FarmTerraceChestBag} from "./src/game/v2/FarmTerraceChestBag";
 const token=location.hash.slice(1);
 async function send(method,body){
  const r=await fetch("/api/farm/v2/terrace/chests",{method,headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:body&&JSON.stringify(body)});
  if(!r.ok)throw Error("chest unavailable");return r.json();
 }
 createRoot(document.getElementById("root")).render(<FarmTerraceChestBag assetBase="/" artwork transport={{read:()=>send("GET"),open:cmd=>send("POST",cmd)}}/>);`}});
const {mountFarmTerraceChest,requireFarmV2LaunchIdentity}=reqmod(join(output,"native.cjs"));
const pg=async(sql)=>(await promisify(execFile)(process.env.QA_PSQL,["-X","-h","127.0.0.1","-p","56443","-U","postgres","-d","postgres","-v","ON_ERROR_STOP=1","-qAt","-c",sql])).stdout.trim();
const userA=randomUUID(),userB=randomUUID(),sourceA=randomUUID(),sourceB=randomUUID();
const mode="SET farm_v2.terrace_isolated='synthetic-proof-only'; SET terrace_chest.qa='disposable'; SET farm_v2.terrace_chest_http_stage='verified-local';";
await pg(mode+`INSERT INTO auth.users(id) VALUES('${userA}'),('${userB}');
 INSERT INTO core.users(auth_user_id,status) VALUES('${userA}','active'),('${userB}','active');
 INSERT INTO public.core_wallets(owner_id) VALUES('${userA}'),('${userB}');
 INSERT INTO public.farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state)
 VALUES('${userA}','{}','{}','{}','{}','{}'),('${userB}','{}','{}','{}','{}','{}');
 SELECT terrace_chest.award_seeded('${userA}','${sourceA}','rank',1::smallint,'X',0,0,0,0);
 SELECT terrace_chest.award_seeded('${userB}','${sourceB}','rank',1::smallint,'X',0,1000,0,0);
 SELECT terrace_chest.award_seeded('${userB}','${sourceB}','rank',2::smallint,'X',0,2500,0,0);`);
const sessions=new Map([[ "fvs1."+randomBytes(32).toString("base64url"),userA],[ "fvs1."+randomBytes(32).toString("base64url"),userB]]);
const secret=randomBytes(32).toString("hex");
delete process.env.VERCEL_ENV;process.env.FARM_V2_BRIDGE_SHARED_SECRET=secret;process.env.FARM_V2_TERRACE_CHEST_ENABLED="1";
const handlers={};const calls=[];
mountFarmTerraceChest({get:(p,h)=>handlers["GET /api"+p]=h,post:(p,h)=>handlers["POST /api"+p]=h},{query:async(sql,values)=>{
 const bind=sql.replace(/\$(\d+)/g,(_,n)=>{const v=values[Number(n)-1];if(typeof v==="number"){assert(Number.isSafeInteger(v));return String(v);}assert.match(v,/^(?:[a-f0-9-]{36}|[FLX])$/);return "'"+v+"'";});
 return {rows:[{result:JSON.parse(await pg(mode+"SET ROLE farm_v2_runtime;"+bind))}]};
}});
let validations=0;
const server=createServer(async(req,res)=>{
 const url=new URL(req.url,"http://127.0.0.1");let data="";
 for await(const chunk of req)data+=chunk;
 const body=data?JSON.parse(data):undefined;
 res.status=(code)=>{res.statusCode=code;return res};
 res.json=(x)=>{res.setHeader("Content-Type","application/json");res.end(JSON.stringify(x));};
 if(url.pathname==="/api/replit/farm-v2/identity"){
  // Core endpoint fixture validates opaque token and server-only bridge secret.
  validations++;const actor=sessions.get(body?.launchToken);
  if(req.method!=="POST"||req.headers["x-farm-v2-shared-secret"]!==secret||!actor){res.status(401).json({});return;}
  res.json({appId:"qiankun-futian",userId:actor,expiresAt:new Date(Date.now()+60_000).toISOString()});return;
 }
 const h=handlers[req.method+" "+url.pathname];
 if(h){
  const wrapped={method:req.method,path:"/terrace/chests",query:Object.fromEntries(url.searchParams),body,header:k=>req.headers[k.toLowerCase()]};
  res.locals={};
  await requireFarmV2LaunchIdentity(wrapped,res,(err)=>{
   if(err){res.status(503).json({error:"local fixture failure"});return;}
   if(body)calls.push({actor:res.locals.authenticatedUserId,body});
   void h(wrapped,res);
  });return;
 }
 if(url.pathname==="/"){res.setHeader("Content-Type","text/html; charset=utf-8");res.end('<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/view.css"><main id="root"></main><script type="module" src="/view.js"></script>');return;}
 if(["/view.js","/view.css"].includes(url.pathname)){res.setHeader("Content-Type",url.pathname.endsWith("js")?"text/javascript":"text/css");res.end(await readFile(join(output,url.pathname.slice(1))));return;}
 const filename=url.pathname.split("/").at(-1);if(/^chest-(common|mystic|spirit)\.png$/.test(filename)){res.setHeader("Content-Type","image/png");res.end(await asset(filename));return;}
 res.statusCode=404;res.end();
});
await new Promise(r=>server.listen(0,"127.0.0.1",r));
const origin="http://127.0.0.1:"+server.address().port;
process.env.PLATFORM_BASE_URL=origin;
const browser=await chromium.launch({headless:true,executablePath:process.env.QA_CHROMIUM});
const endpoint=origin+"/api/farm/v2/terrace/chests";
try{
 let tokenIndex=0;
 for(const [token,owner] of sessions){
  const mobile=tokenIndex++===1;
  const page=await browser.newPage({viewport:mobile?{width:393,height:852}:{width:1366,height:768}});
  page.setDefaultTimeout(8000); page.on("pageerror", e=>console.error(e.message)); page.on("console", e=>{if(e.type()==="error")console.error(e.text());}); await page.goto(origin+"/#"+token);
  const button=page.locator(".farm-terrace-chest-tiers>div").nth(2).getByRole("button").nth(mobile?1:0);
  await button.waitFor();
  await page.waitForFunction(el=>!el.disabled,await button.elementHandle());
  assert.equal(await page.locator(".farm-terrace-chest-tiers img").count(),3);
  await page.screenshot({path:join(output,mobile?"mobile-sealed.png":"desktop-sealed.png")});
  const response=page.waitForResponse(r=>r.url()===endpoint&&r.request().method()==="POST");
  await button.click();const receipt=await (await response).json();
  assert.deepEqual(receipt.totals,mobile?{bodhi_fruit:6,creation_fruit:3}:{vermilion_fruit:12});
  await page.locator(".farm-terrace-chest-bag ul").waitFor();
  await page.screenshot({path:join(output,mobile?"mobile-batch.png":"desktop-single.png")});
  const recorded=calls.at(-1);assert.equal(recorded.actor,owner);
  const repeat=await page.evaluate(async({token,body})=>(await fetch("/api/farm/v2/terrace/chests",{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify(body)})).json(),{token,body:recorded.body});
  assert.deepEqual(repeat,receipt);
  assert.equal(await pg("select count(*) from terrace_chest.open_receipts where owner_id='"+owner+"';"),"1");
  await page.close();
 }
 const denied=await fetch(endpoint,{headers:{Authorization:"Bearer fvs1."+"z".repeat(43)}});assert.equal(denied.status,401);
 assert.ok(validations>=7);
 console.log("PASS unchanged desktop/mobile chest UI, actual canonical launch middleware and opaque localhost Core fixture, exact native RPC single and batch receipts, retry persists once; no browser mocks");
}finally{await browser.close();server.close();}
