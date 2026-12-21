import {expect,it,vi} from "vitest";
import {createManualTerraceTap,MANUAL_TAP_ACTION,MANUAL_TAP_SQL} from "./farm-v2-terrace-manual-tap";
const actorId="a1111111-1111-4111-8111-111111111111",op="a2222222-2222-4222-8222-222222222222";
const command={actorId,requestId:"tap-1",teamId:op,week:"2026-12-14",layer:1,parameters:{auto:false,slot:0}};
it("uses the launch session and exact manual attempt on the one native authority",async()=>{
 const authorize=vi.fn((_input:unknown,run:()=>Promise<unknown>)=>run());
 const query=vi.fn(async()=>({rows:[{receipt:{status:"ok",event:null}}]}));
 const run=createManualTerraceTap({authorize,authority:()=>({userId:actorId,operationId:op}),query});
 expect(await run(command,"trusted-session")).toEqual({status:"ok",event:null});
 expect(authorize.mock.calls[0]?.[0]).toEqual({userId:actorId,requestId:"tap-1",launchToken:"trusted-session",action:MANUAL_TAP_ACTION});
 expect(query.mock.calls).toEqual([[MANUAL_TAP_SQL,[actorId,op,"tap-1",op,"2026-12-14",1,0]]]);
});
it("does not enter Core for auto intent, prefix collision or missing launch session",async()=>{
 const authorize=vi.fn(),query=vi.fn();
 const run=createManualTerraceTap({authorize,authority:()=>undefined,query});
 for(const c of [{...command,parameters:{auto:true,slot:null}},{...command,requestId:"auto-hunt:v1:reserved"}])expect(await run(c,"trusted")).toEqual({status:"unconfirmed"});
 expect(await run(command,undefined)).toEqual({status:"unconfirmed"});
 expect(authorize).not.toHaveBeenCalled();
});
it("rejects mismatched context and unexpected event receipts",async()=>{
 const authorize=vi.fn((_input:unknown,run:()=>Promise<unknown>)=>run());
 const query=vi.fn(async()=>({rows:[{receipt:{status:"ok",event:{tier:1}}}]}));
 const args={authorize,query};
 expect(await createManualTerraceTap({...args,authority:()=>({userId:op,operationId:op})})(command,"trusted")).toEqual({status:"unconfirmed"});
 expect(query).not.toHaveBeenCalled();
 expect(await createManualTerraceTap({...args,authority:()=>({userId:actorId,operationId:op})})(command,"trusted")).toEqual({status:"unconfirmed"});
});
