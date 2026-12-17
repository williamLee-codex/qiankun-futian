const path=require("node:path");
const assert=require("node:assert/strict");
const {pathToFileURL}=require("node:url");
const {chromium}=require(process.env.TERRACE_PLAYWRIGHT||"playwright-core");
const base=pathToFileURL(path.resolve(process.env.TERRACE_FIXTURE||"public/index.html"));
const exe=process.env.TERRACE_CHROMIUM;
const variant=process.env.TERRACE_MODE||"green";
const screenshot=process.env.TERRACE_SCREENSHOTS;
const widths=[[320,480],[320,568],[360,640],[375,667],[393,852],[430,932],[568,320]];
const mobileScenes=Array.from({length:11},(_,i)=>String(i+2).padStart(2,"0"));
const desktop=[[768,500],[1280,720],[1366,768]];
const skipAssets=process.env.TERRACE_GEOMETRY_ONLY==="1";
async function measure(page,viewport,device,scene,level,flavor=base){
 await page.setViewportSize({width:viewport[0],height:viewport[1]});
 await page.goto(flavor.href+"?variant="+device+"&scene="+scene+"&level="+level);
 await page.waitForSelector(".farm-terrace-hp");
 await page.evaluate(async()=>{await document.fonts.ready;await Promise.all([...document.images].map(i=>i.decode().catch(()=>{})))});
 const data=await page.evaluate(()=>{
  const ctx=document.createElement("canvas").getContext("2d");
  const rect=e=>{const q=e.getBoundingClientRect();return [q.x,q.y,q.width,q.height]};
  const stage=document.querySelector(".farm-terrace-stage"),grid=document.querySelector(".farm-terrace-grid");
  const cells=Array.from(grid.children).map(c=>{
   const hp=c.querySelector(".farm-terrace-hp"), b=c.querySelector("button"), where=rect(c);
   if(!hp)return {slot:Number(c.dataset.slot),where,text:null,btn:!!b};
   const style=getComputedStyle(hp), h=rect(hp);
   ctx.font=[style.fontWeight,style.fontSize,style.fontFamily].join(" ");
   const metrics=ctx.measureText(hp.textContent);
   const scaleY=style.transform==="none"?1:new DOMMatrixReadOnly(style.transform).d;
   const baseline=h[1]+h[3]/2+(metrics.fontBoundingBoxAscent-metrics.fontBoundingBoxDescent)/2*scaleY;
   const stroke=parseFloat(style.webkitTextStrokeWidth||0)||0;
   return {slot:Number(c.dataset.slot),where,text:hp.textContent,btn:!!b,size:parseFloat(style.fontSize),pt:style.pointerEvents,st:stroke,
    ink:[h[0]-metrics.actualBoundingBoxLeft-stroke/2,baseline-(metrics.actualBoundingBoxAscent+stroke/2)*scaleY,h[0]+metrics.actualBoundingBoxRight+stroke/2,baseline+(metrics.actualBoundingBoxDescent+stroke/2)*scaleY],
    clip:getComputedStyle(c).overflow!=="visible", matches:b?b.getAttribute("aria-label"):null};
  });
  const gridStyle=getComputedStyle(grid);
  return {cells,stage:rect(stage),grid:rect(grid),links:[...document.images].filter(e=>!e.src.endsWith("/gate-closed.webp")&&!e.src.endsWith("/gate-open.webp")).filter(e=>!e.complete||!e.naturalWidth).map(e=>e.src),
   docWidth:document.documentElement.scrollWidth,computed:[gridStyle.gridTemplateColumns.split(" ").length,gridStyle.gridTemplateRows.split(" ").length],
   pcount:grid.querySelectorAll("button").length};
 });
 return data;
}
function clipCount(data){
 return data.cells.filter(x=>x.clip&&x.ink&&(x.ink[1]<x.where[1]-.35||x.ink[3]>x.where[1]+x.where[3]+.35)).length;
}
function overlap(data){
 const rows=new Map(), seen=[];
 for(const c of data.cells){
  if(!c.ink)continue;
  if(c.ink[0]<data.grid[0]-.1||c.ink[2]>data.grid[0]+data.grid[2]+.1)seen.push([c.slot,"horizontal"]);
  const previous=rows.get(c.where[0]);
  if(previous&&c.ink[1]<previous.ink[3]-.15)seen.push([c.slot,"vertical",c.ink[1]-previous.ink[3]]);
  rows.set(c.where[0],c);
 }
 return seen;
}
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:exe,args:["--no-sandbox","--disable-dev-shm-usage"]});
 const page=await browser.newPage({deviceScaleFactor:1,hasTouch:true});
 try{
  if(variant==="red"){
   const old=await measure(page,[320,480],"mobile","11",12,new URL("baseline.html",base));
   const count=clipCount(old);
   if(screenshot) await page.screenshot({path:path.join(screenshot,"red-320x480.png")});
   assert.equal(count,0,"red proves the original clip:"+count);
   return;
  }
  let checked=0, max=0;const modeReport=[];
  for(const scene of mobileScenes)for(const size of widths){
   // A sideways viewport uses the existing landscape variant; this switch is supplied by the host.
   if(size[0]>size[1])continue;
   const d=await measure(page,size,"mobile",scene,12);
   if(!skipAssets)assert.deepEqual(d.links,[],scene+" assets");
   assert.equal(d.cells.length,120);assert.deepEqual(d.computed,[7,19]);
   assert.equal(d.docWidth,size[0]);assert.equal(d.cells[0].text,null);
   assert.equal(d.pcount,19);
   const issues=overlap(d);
   if(issues.length)throw Error("HP overlap "+JSON.stringify([scene,size,issues.slice(0,8)]));
   assert.equal(clipCount(d),0,scene+" "+size);
   for(const c of d.cells)if(c.ink){assert(c.size>=10&&c.ink[3]-c.ink[1]>=6.5,"dense minimum");assert.equal(c.pt,"none");}
   if(scene==="11"&&size[0]===320&&size[1]===480&&screenshot)await page.screenshot({path:path.join(screenshot,"green-320x480.png")});
   if(scene==="12"&&size[0]===393&&screenshot)await page.screenshot({path:path.join(screenshot,"green-393x852.png")});
   checked++;max=Math.max(max,d.cells.length);
  }
  for(const scene of ["08","11","12"])for(const size of [...desktop,[568,320]]){
   const d=await measure(page,size,"desktop",scene,12);
   if(!skipAssets)assert.deepEqual(d.links,[]);
   assert.deepEqual(d.computed,[19,7]);assert.equal(d.cells.length,120);checked++;
  }
  const mm=await measure(page,[320,568],"mobile","11",12);
  const old=await measure(page,[320,568],"mobile","11",12,new URL("baseline.html",base));
  assert.deepEqual(mm.cells.map(c=>[c.slot,c.where,c.btn]),old.cells.map(c=>[c.slot,c.where,c.btn]));
  assert.deepEqual(mm.grid,old.grid);assert.deepEqual(mm.stage,old.stage);
  await measure(page,[320,568],"mobile","11",12);
  const firstAllowed=".farm-terrace-cell[data-slot='2'] button";
  await page.locator(firstAllowed).focus();await page.keyboard.press("Enter");
  assert.equal(await page.evaluate(()=>globalThis.__lastHit),"2");
  assert.equal(await page.locator(".farm-terrace-cell[data-slot='120'] button").count(),0);
  await page.locator(firstAllowed).tap();assert.equal(await page.evaluate(()=>globalThis.__lastHit),"2");
  modeReport.push({viewports:checked+1,maxSlots:max,redControl:clipCount(mm),originalAssets:!skipAssets});
  console.log(JSON.stringify(modeReport[0]));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
