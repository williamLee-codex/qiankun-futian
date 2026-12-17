import {createHash} from "node:crypto";
import {it,expect,vi} from "vitest";
import {runNativeChest} from "./farm-v2-terrace-chest";
const actor="d4000000-0000-4000-8000-000000000010", id="d4000000-0000-4000-8000-000000000020";
const command={tier:"F",mode:"one",id} as const;
const definition="approved read and open pair";
const pin=createHash("sha256").update(definition).digest("hex");
const valid={status:"opened",items:[{chest_id:id,reward:"vermilion_fruit",amount:5}]};
function fixture(value:unknown=valid,source=definition,loseCommit=false){
 const query=vi.fn(async(sql:string,_args?:unknown[])=>{
  if(sql.includes("pg_get_functiondef"))return {rows:[{definition:source,ready:true}]};
  if(sql.includes("as result")||sql.includes("AS result"))return {rows:[{result:value}]};
  if(loseCommit&&sql==="COMMIT")throw Error("Lost commit");
  return {rows:[]};
 });
 const release=vi.fn(),connect=vi.fn(async()=>({query,release}));
 return {query,release,connect};
}
it("keeps native chest closed before connecting without an exact pin",async()=>{
 const f=fixture();
 await expect(runNativeChest(f,undefined,actor,command)).rejects.toThrow("CHEST_NATIVE_REQUIRED");
 expect(f.connect).not.toHaveBeenCalled();
});
it("verifies the native receipt before committing and returns only opened rewards",async()=>{
 const good=fixture();
 await expect(runNativeChest(good,pin,actor,command)).resolves.toMatchObject({status:"opened",totals:{vermilion_fruit:5}});
 expect(good.query.mock.calls.at(-1)?.[0]).toBe("COMMIT");
 expect(good.query.mock.calls.at(2)?.[1]).toEqual([actor,id,"F",1]);
 const bad=fixture({...valid,items:[...valid.items,{chest_id:actor,reward:"T01",amount:1}]});
 await expect(runNativeChest(bad,pin,actor,command)).rejects.toThrow("CHEST_NATIVE_RECEIPT");
 expect(bad.query.mock.calls.at(-1)?.[0]).toBe("ROLLBACK");
 const drift=fixture(valid,"unreviewed");
 await expect(runNativeChest(drift,pin,actor,command)).rejects.toThrow("CHEST_NATIVE_REQUIRED");
 expect(drift.query.mock.calls.at(-1)?.[0]).toBe("ROLLBACK");
 expect(drift.query.mock.calls).toHaveLength(3);
});
it("never retries an ambiguous commit and keeps the private read read-only",async()=>{
 const lost=fixture(valid,definition,true);
 await expect(runNativeChest(lost,pin,actor,command)).rejects.toThrow("Lost commit");
 expect(lost.query.mock.calls.filter(([s])=>s.includes("open_mine")&&!s.includes("pg_get_functiondef"))).toHaveLength(1);
 expect(lost.release).toHaveBeenCalledWith(true);
 const read=fixture({status:"ok",sealed:{F:2},reward:"hidden"});
 await expect(runNativeChest(read,pin,actor)).resolves.toEqual({status:"ok",sealed:{F:2,L:0,X:0}});
 expect(read.query.mock.calls.at(-1)?.[0]).toBe("ROLLBACK");
});
