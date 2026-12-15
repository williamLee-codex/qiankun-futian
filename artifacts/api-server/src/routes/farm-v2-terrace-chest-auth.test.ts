import {expect,it,vi} from "vitest";
import {createFarmTerraceChestHandler} from "./farm-v2-terrace-chest";
import type {Request,Response} from "express";
const actor="51000000-0000-4000-8000-000000000088";
const id="51000000-0000-4000-8000-000000000099";
const command={tier:"F",mode:"all",id};
const local={authenticatedUserId:actor,authenticatedAppId:"qiankun-futian"};
function response(locals:Record<string,unknown>) {
 const res={locals, status:vi.fn(), json:vi.fn(), setHeader:vi.fn()};
 res.status.mockReturnValue(res);
 return res;
}
it("uses only the verified Farm session's account on read and excludes unopened rewards",async()=>{
 const read=vi.fn().mockResolvedValue({status:"ok",sealed:{F:2},totals:{T01:2},items:[{}]});
 const open=vi.fn();
 const h=createFarmTerraceChestHandler({read,open,enabled:()=>true});
 const r=response(local);
 await h({method:"GET",query:{}} as Request,r as unknown as Response,vi.fn());
 expect(read).toHaveBeenCalledExactlyOnceWith(actor);
 expect(open).not.toHaveBeenCalled();
 expect(r.json).toHaveBeenCalledExactlyOnceWith({status:"ok",sealed:{F:2,L:0,X:0}});
 expect(r.setHeader).toHaveBeenCalledWith("Cache-Control","private, no-store");
});
it("rejects alternate accounts, forged identities, and writes when disabled",async()=>{
 const read=vi.fn(),open=vi.fn();
 for(const [locals,enabled,body,code] of [
  [{},true,command,403],
  [{...local,authenticatedAppId:"another-app"},true,command,403],
  [local,false,command,503],
  [local,true,{...command,userId:id},400],
 ] as const){
  const res=response(locals);
  await createFarmTerraceChestHandler({read,open,enabled:()=>enabled})(
   {method:"POST",query:{},body} as Request,res as unknown as Response,vi.fn());
  expect(res.status).toHaveBeenCalledWith(code);
 }
 expect(read).not.toHaveBeenCalled(); expect(open).not.toHaveBeenCalled();
});
it("passes the same request ID to the atomic writer and returns only the opened outcome", async()=>{
 const open=vi.fn().mockResolvedValue({status:"opened",items:[{chest_id:id,reward:"T01",amount:1}],totals:{T01:1},unopened:{T02:8}});
 const r=response(local);
 const h=createFarmTerraceChestHandler({read:vi.fn(),open,enabled:()=>true});
 for(let i=0;i<2;i++)await h({method:"POST",query:{},body:command} as Request,r as unknown as Response,vi.fn());
 expect(open.mock.calls).toEqual([[actor,command],[actor,command]]);
 expect(r.json).toHaveBeenCalledWith({status:"opened",items:[{chest_id:id,reward:"T01",amount:1}],totals:{T01:1}});
});
