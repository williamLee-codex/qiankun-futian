import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import {join} from "node:path";
import {promises as fs} from "node:fs";
import {createServer} from "node:http";
import {tmpdir} from "node:os";
import assert from "node:assert/strict";
// Bundled candidate UI and isolated mock HTTP, not a hosted deployment.
const root=fileURLToPath(new URL("../..",import.meta.url));
const {build}=createRequire(join(root,"package.json"))("esbuild");
const require=createRequire(join(root,"package.json"));
const {chromium}=require(process.env.QA_PLAYWRIGHT||"playwright");
const dir=await fs.mkdtemp(join(tmpdir(),"fruit-browser-qa-"));
await build({stdin:{contents:`
 import React from "react";
 import {createRoot} from "react-dom/client";
 import {FarmFruitShopPanel} from "./artifacts/qiankun-farm/src/game/v2/FarmFruitShopPanel";
 import {createFarmV2Api} from "./artifacts/qiankun-farm/src/game/v2/farmV2ApiClient";
 const api = createFarmV2Api({baseUrl:location.origin+"/api/",launchToken:"loopback-fixture-only"});
 createRoot(document.getElementById("root")).render(<FarmFruitShopPanel transport={api.terraceFruitShopTransport}/>);
 `,sourcefile:"qa/terrace-shops/isolated-fruit-browser.tsx",resolveDir:root,loader:"tsx"},
 outfile:join(dir,"bundle.js"),bundle:true,platform:"browser",jsx:"automatic",target:"chrome120",
 define:{"import.meta.env":JSON.stringify({BASE_URL:"/"})},logLevel:"silent"});
let attempts=[], receipt=null;
const catalog=Array.from({length:24},(_,i)=>({ordinal:i+1,sku:i===0?"select-heaven-planter":"qa-"+i,label:i===0?"自選天級盆栽":"隔離測試商品",
 grade:"妙藏",zhu:540,bodhi:270,creation:90,stockPeriod:"season",stockCap:2,piece:null,periodKey:"qa-season",
 remaining:i===0?2:0,soldInPeriod:0,...(i===0?{choiceSpecies:[1,2,3,4,5,6]}:{})}));
const balance={zhuguo:3000,putiguo:1500,zaohuaguo:500};
const server=createServer(async(req,res)=>{
 const json=(x,status=200)=>{res.writeHead(status,{"Content-Type":"application/json"});res.end(JSON.stringify(x));};
 if(req.url==="/"){res.writeHead(200,{"Content-Type":"text/html;charset=utf-8"});return res.end('<!doctype html><html lang="zh-Hant"><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><link rel=stylesheet href=/bundle.css><div id=root></div><script src=/bundle.js></script></html>');}
 if(req.url==="/bundle.js"||req.url==="/bundle.css"){res.writeHead(200,{"Content-Type":req.url.endsWith(".css")?"text/css":"text/javascript"});return res.end(await fs.readFile(join(dir,req.url.slice(1))));}
 if(req.url==="/api/farm/v2/session")return json({userId:"loopback-fixture-account",sessionToken:"fvs1.loopback-only",reauthenticateUrl:"https://fixture.invalid/login"});
 if(req.url!=="/api/farm/v2/terrace/fruit-shop"){res.writeHead(404);return res.end();}
 if(req.method==="GET")return json({balance:receipt?.balance??balance,catalog:catalog.map((x,i)=>i===0&&receipt?{...x,remaining:0,soldInPeriod:2}:x)});
 let data="";for await (const chunk of req)data+=chunk;
 const body=JSON.parse(data);attempts.push(body);
 if(body.requestId!==req.headers["x-request-id"]||body.sku!=="select-heaven-planter"||JSON.stringify(body.selectedSpecies)!=="[2,6]")return json({error:"QA_INTENT_MISMATCH"},400);
 receipt??={...body,status:"ordered",label:catalog[0].label,grade:"妙藏",periodKey:"qa-season",remaining:0,piece:null,
   cost:{zhu:1080,bodhi:540,creation:180},balance:{zhuguo:1920,putiguo:960,zaohuaguo:320},
   delivery:{pots:[{species:2,grade:"天"},{species:6,grade:"天"}]}};
 if(body.requestId!==receipt.requestId)return json({error:"QA_INTENT_MISMATCH"},400);
 if(attempts.length<=2)return json({error:"FARM_FRUIT_UNAVAILABLE"},503);
 return json(receipt);
});
let browser;
try{
 await new Promise(r=>server.listen(0,"127.0.0.1",r));
 const origin="http://127.0.0.1:"+server.address().port;
 browser=await chromium.launch({headless:true,...(process.env.QA_CHROMIUM?{executablePath:process.env.QA_CHROMIUM}:{})});
 for (const viewport of [{width:1366,height:900},{width:390,height:844},{width:320,height:576}]){
  attempts=[];receipt=null;
  const mobile=viewport.width<500,c=await browser.newContext({viewport,hasTouch:mobile,isMobile:mobile});
  await c.route("**/*",r=>r.request().url().startsWith(origin+"/")?r.continue():r.abort());
  const page=await c.newPage();page.setDefaultTimeout(8000);page.on("pageerror",e=>console.log("UI error",e.message));await page.goto(origin+"/");
  const buy=page.getByRole("button",{name:"兌換 自選天級盆栽",exact:true});
  await buy.waitFor();assert.equal(await buy.isDisabled(),true);
  await page.getByRole("spinbutton",{name:"自選天級盆栽 數量"}).fill("2");
  const first=page.getByRole("combobox",{name:"第 1 盆品種"});
  const second=page.getByRole("combobox",{name:"第 2 盆品種"});
  await second.selectOption("6");assert.equal(await buy.isDisabled(),true);
  await first.focus();await first.press("ArrowDown");await first.press("ArrowDown");
  assert.equal(await first.inputValue(),"2");assert.equal(await buy.isEnabled(),true);
  const w=await page.evaluate(()=>({viewport:document.documentElement.clientWidth,
    page:document.documentElement.scrollWidth,card:document.querySelector(".terrace-panel__item").scrollWidth,
    cardBox:document.querySelector(".terrace-panel__item").clientWidth,
    touch:[...document.querySelectorAll("select")].map(x=>x.getBoundingClientRect().height)}));
  assert.ok(w.page<=w.viewport && w.card<=w.cardBox+1,JSON.stringify(w));
  if(mobile)assert.ok(w.touch.every(h=>h>=44),JSON.stringify(w));
  await buy.click();await page.getByRole("button",{name:"重試原兌換"}).waitFor();
  await page.reload();await page.getByRole("button",{name:"重試原兌換"}).click();
  await page.getByText("已兌換 月海曇、混沌晶華（朱果 1080、菩提果 540、造化果 180）").waitFor();
  assert.equal(attempts.length,3);assert.deepEqual(attempts[0],attempts[1]);assert.deepEqual(attempts[1],attempts[2]);
  assert.equal(await buy.isDisabled(),true);
  console.log("FRUIT_LOCAL_REAL_CHROME_PASS",viewport.width,viewport.height,JSON.stringify(w));
  await c.close();
 }
}finally{await browser?.close();await new Promise(r=>server.close(r));
}
