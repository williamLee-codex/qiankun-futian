import {createHash} from "node:crypto";
import {it,expect,vi} from "vitest";
import {canonicalMountainWorkshop} from "./farm-v2-mountain-canonical-workshop";
import {farmAuthorityContext} from "./farm-v2-authority-context";

const actor="d3000000-0000-4000-8000-000000000001", permit="d3000000-0000-4000-8000-000000000002";
const command={kind:"plantMountain",species:1};
const definition="reviewed source";
const pin=createHash("sha256").update(definition).digest("hex");
const receipt={status:"committed",kind:"plantMountain",species:1,meritGain:500,auraGain:12,newRealms:[]};
const bound=(run:()=>unknown,userId=actor)=>farmAuthorityContext.run({operationId:permit,userId,qualification:0},run);
function fixture(answer=receipt,source=definition,loseCommit=false){
 const query=vi.fn(async(sql:string,_params?:unknown[])=>{
   if(sql.includes("pg_get_functiondef"))return {rows:[{ready:true,definition:source}]};
   if(sql.includes("as receipt"))return {rows:[{receipt:answer}]};
   if(loseCommit&&sql==="COMMIT")throw Error("Lost acknowledgement");
   return {rows:[]};
 });
 const release=vi.fn(),connect=vi.fn(async()=>({query,release}));
 return {query,release,connect,run:canonicalMountainWorkshop(connect,pin)};
}
it("does not write without existing exact workshop principal, permit and intent",async()=>{
 const f=fixture();
 expect(await f.run(actor,"same-key",command)).toBeNull();
 expect(await bound(()=>f.run(actor,"same-key",command),permit)).toBeNull();
 expect(await bound(()=>f.run(actor,"same-key",{...command,meritGain:1000}))).toBeNull();
 expect(f.connect).not.toHaveBeenCalled();
});
it("uses the already-approved authority and returns its exact settlement after commit",async()=>{
 const f=fixture();
 expect(await bound(()=>f.run(actor,"same-key",command))).toMatchObject({status:"committed",requestId:"same-key",meritGain:500,permanentAuraGain:12});
 expect(f.query.mock.calls.at(2)?.[1]).toEqual([permit,actor,"same-key",JSON.stringify(command)]);
 expect(f.query.mock.calls.at(-1)?.[0]).toBe("COMMIT");
 expect(f.release).toHaveBeenCalledWith(false);
});
it("rolls back changed definitions and invalid receipt data, and never retries lost commit",async()=>{
 const drift=fixture(receipt,"changed");
 expect(await bound(()=>drift.run(actor,"same-key",command))).toBeNull();
 expect(drift.query.mock.calls.at(-1)?.[0]).toBe("ROLLBACK");
 const wrong=fixture({...receipt,species:2});
 expect(await bound(()=>wrong.run(actor,"same-key",command))).toBeNull();
 expect(wrong.query.mock.calls.at(-1)?.[0]).toBe("ROLLBACK");
 const lost=fixture(receipt,definition,true);
 await expect(bound(()=>lost.run(actor,"same-key",command))).rejects.toThrow("Lost acknowledgement");
 expect(lost.connect).toHaveBeenCalledTimes(1);
 expect(lost.release).toHaveBeenCalledWith(true);
});
