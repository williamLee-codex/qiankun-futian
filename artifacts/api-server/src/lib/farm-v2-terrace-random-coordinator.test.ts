import {test,expect,vi} from "vitest";
import {runNativeRandomCoordinator,type ExactRandomAdapters,type RandomState,type RandomScope} from "./farm-v2-terrace-random-coordinator";
const id=(n:number)=>`aaaaaaaa-aaaa-aaaa-aaaa-${String(n).padStart(12,"0")}`;
const scope:RandomScope={actorId:id(1),attemptId:id(2),requestId:"same-id",week:"2026-12-21"};const op=id(3),core=id(4),revert=id(5),team=id(6),captain=id(7);
function deps(over:Partial<ExactRandomAdapters>={}){
 const state:RandomState={intent:{...scope,operationId:op,teamId:team,captainId:captain,captainSeatedAt:"2026-12-21T05:00:00Z",reserveReceipt:"reserve:"+op,state:"farm_reserved"},steps:[{provider:"farm",step:"farm_reserve",receipt:"reserve:"+op}]};
 const d:ExactRandomAdapters={read:vi.fn(async()=>undefined),reserve:vi.fn(async()=>state),ensureFriend:vi.fn(async()=>({status:"created",receipt:core})),recordCore:vi.fn(async()=>{}),admit:vi.fn(async()=>({status:"joined",operationId:op,receipt:"admit:"+op,teamId:team,week:scope.week,seat:2})),refuse:vi.fn(async()=>({status:"refused",operationId:op,receipt:"refuse:"+op+":team_full"})),confirm:vi.fn(async()=>({status:"confirmed",receipt:core,farmReceipt:"admit:"+op})),revert:vi.fn(async()=>({status:"reverted",receipt:revert})),release:vi.fn(async()=>({status:"released",operationId:op,receipt:"release:"+op})),...over};return {d,state};
}
test("returns joined only after matching definitive Core and Farm receipts",async()=>{
 const {d}=deps();expect((await runNativeRandomCoordinator(scope,d)).status).toBe("joined");expect(d.recordCore).toHaveBeenCalledWith(expect.anything(),"core_create",core);expect(d.revert).not.toHaveBeenCalled();
 const bad=deps({confirm:vi.fn(async()=>({status:"confirmed",receipt:id(8),farmReceipt:"admit:"+op}))}).d;expect((await runNativeRandomCoordinator(scope,bad)).status).toBe("unconfirmed");expect(bad.revert).not.toHaveBeenCalled();
});
test("resumes same persisted request, never opens alternative operation on timeout or forged refusal",async()=>{
 const {d,state}=deps({ensureFriend:vi.fn(async()=>{throw Error("timeout")})});d.read=vi.fn(async()=>state);expect((await runNativeRandomCoordinator(scope,d)).status).toBe("unconfirmed");expect(d.reserve).not.toHaveBeenCalled();expect(d.admit).not.toHaveBeenCalled();expect(d.release).not.toHaveBeenCalled();
 const x=deps({admit:vi.fn(async()=>({status:"unconfirmed"})),refuse:vi.fn(async()=>({status:"refused",operationId:id(9),receipt:"refuse:"+op+":team_full"}))}).d;expect((await runNativeRandomCoordinator(scope,x)).status).toBe("unconfirmed");expect(x.revert).not.toHaveBeenCalled();
});
test("only exact Farm definitive refusal authorizes owned Core compensation",async()=>{
 const d=deps({admit:vi.fn(async()=>({status:"unconfirmed"}))}).d;expect((await runNativeRandomCoordinator(scope,d)).status).toBe("not_available");expect(d.revert).toHaveBeenCalledWith(expect.anything(),core,"refuse:"+op+":team_full");expect(d.release).toHaveBeenCalledWith(expect.anything(),revert);
 const e=deps({ensureFriend:vi.fn(async()=>({status:"existing",receipt:core})),admit:vi.fn(async()=>({status:"unconfirmed"}))}).d;expect((await runNativeRandomCoordinator(scope,e)).status).toBe("not_available");expect(e.revert).not.toHaveBeenCalled();expect(e.release).toHaveBeenCalledWith(expect.anything(),"refuse:"+op+":team_full");
});
