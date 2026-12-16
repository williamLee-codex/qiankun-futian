import {expect,it,vi} from "vitest";
import {createFarmTerraceChestHandler,mountFarmTerraceChest} from "./farm-v2-terrace-chest";
import type {IRouter,Request,Response} from "express";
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

it("mounts both HTTP verbs and uses only the authoritative RPCs, failing closed",async()=>{
 const get=vi.fn(),post=vi.fn(),query=vi.fn();
 mountFarmTerraceChest({get,post} as unknown as Pick<IRouter,"get"|"post">,{query});
 expect(get).toHaveBeenCalledExactlyOnceWith("/farm/v2/terrace/chests",expect.any(Function));
 expect(post).toHaveBeenCalledExactlyOnceWith("/farm/v2/terrace/chests",get.mock.calls[0][1]);
 const dispatch=async(method:string,locals:Record<string,unknown>,body?:unknown)=>{
   const res=response(locals);
   await (method==="GET"?get:post).mock.calls[0][1]({method,query:{},body},res);
   return res;
 };
 try{
   vi.stubEnv("FARM_V2_TERRACE_CHEST_ENABLED",undefined);
   expect((await dispatch("GET",local)).status).toHaveBeenCalledWith(503);
   vi.stubEnv("FARM_V2_TERRACE_CHEST_ENABLED","1");
   expect((await dispatch("POST",{},command)).status).toHaveBeenCalledWith(403);
   expect(query).not.toHaveBeenCalled();
   query.mockResolvedValueOnce({rows:[{result:{status:"ok",sealed:{F:1}}}]});
   await dispatch("GET",local);
   expect(query).toHaveBeenLastCalledWith("SELECT farm_v2_terrace_chest_delivery.read_mine($1::uuid) AS result",[actor]);
   query.mockRejectedValueOnce(new Error("undefined function"));
   expect((await dispatch("POST",local,{...command,mode:"one"})).json).toHaveBeenCalledWith({error:"TERRACE_CHEST_UNCONFIRMED"});
   expect(query).toHaveBeenLastCalledWith("SELECT farm_v2_terrace_chest_delivery.open_mine($1::uuid,$2::uuid,$3::text,$4::integer) AS result",[actor,id,"F",1]);
 }finally{vi.unstubAllEnvs();}
});
