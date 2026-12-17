import {pathToFileURL} from "node:url";
import {writeFileSync} from "node:fs";
import assert from "node:assert/strict";
import net from "node:net";
const [oldPath,newPath,reportPath]=process.argv.slice(2);
assert(oldPath&&newPath&&reportPath);
for(const name of Object.keys(process.env))if(/^(PG|FARM_|VERCEL_|REPLIT_|DATABASE_URL|PLATFORM_BASE_URL)/.test(name))delete process.env[name];
process.env.NODE_ENV="production";
process.env.FARM_DB_CONNECTION_MODE="direct";
process.env.DATABASE_URL="postgres://fixture:fixture@inventory.invalid:1/farm_v2_contract_inventory";
process.env.PLATFORM_BASE_URL="http://127.0.0.1:1";
globalThis.fetch=async()=>{throw new Error("Inventory forbids network calls");};
net.Socket.prototype.connect=function(){throw new Error("Inventory forbids socket connections");};
function routeList(app){
 const result=[];
 function walk(stack,level=0){
  for(const entry of stack??[]){
   if(entry.route){
    const path=entry.route.path;
    assert(typeof path==="string","Unexpected route path shape");
    const methods=Object.keys(entry.route.methods??{}).filter(m=>entry.route.methods[m]).sort();
    for(const method of methods)result.push(method.toUpperCase()+" "+path);
   }
   if(entry.handle?.stack&&level<12)walk(entry.handle.stack,level+1);
  }
 }
 walk(app.router?.stack??app.stack);
 assert(result.length>30,"Unexpected incomplete route inventory");
 return [...new Set(result)].sort();
}
const release=routeList((await import(pathToFileURL(oldPath).href)).default);
const candidate=routeList((await import(pathToFileURL(newPath).href)).default);
const missing=release.filter(x=>!candidate.includes(x));
const extra=candidate.filter(x=>!release.includes(x));
const shared=release.filter(x=>candidate.includes(x));
writeFileSync(reportPath,JSON.stringify({release,candidate,missing,extra,shared},null,2));
console.log(JSON.stringify({release:release.length,candidate:candidate.length,shared:shared.length,missing,extra},null,2));
