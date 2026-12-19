import { expect,it,vi } from "vitest";
import { createFarmTerraceGridBoards } from "./farm-v2-terrace-grid-boards";

const actor="00000000-0000-0000-0000-000000000001";
const target={harmony:[{rank:1,player:"Team",team:"Team",value:50,internalActor:actor}],craft:[],breach:[]};
async function run(enabled:boolean,query:Parameters<typeof createFarmTerraceGridBoards>[1],
  {app="qiankun-futian",params={}}:{app?:string;params?:Record<string,unknown>}={}){
  const req={query:params};
  const res={locals:{authenticatedUserId:actor,authenticatedAppId:app},setHeader:vi.fn(),status:vi.fn(),json:vi.fn()};
  res.status.mockReturnValue(res);
  await createFarmTerraceGridBoards(()=>enabled,query)(req as never,res as never,vi.fn());
  return res;
}

it("rejects disabled, wrong-app and injected query actor before touching database",async()=>{
 const query=vi.fn();
 expect((await run(false,query)).status).toHaveBeenCalledWith(404);
 expect((await run(true,query,{app:"wrong-app"})).status).toHaveBeenCalledWith(403);
 expect((await run(true,query,{params:{actorId:actor}})).status).toHaveBeenCalledWith(400);
 expect(query).not.toHaveBeenCalled();
});

it("requires native attestation and real completed score data, and returns only the OH client projection",async()=>{
 const source=vi.fn().mockResolvedValueOnce({rows:[{attested:false}]});
 expect((await run(true,source)).status).toHaveBeenCalledWith(503);
 expect(source).toHaveBeenCalledTimes(1);
 const noData=vi.fn().mockResolvedValueOnce({rows:[{attested:true}]}).mockResolvedValueOnce({rows:[{result:null}]});
 expect((await run(true,noData)).status).toHaveBeenCalledWith(503);
 const good=vi.fn().mockResolvedValueOnce({rows:[{attested:true}]}).mockResolvedValueOnce({rows:[{result:target}]});
 const res=await run(true,good);
 expect(res.setHeader).toHaveBeenCalledWith("Cache-Control","private, no-store");
 expect(res.json).toHaveBeenCalledWith({harmony:[{rank:1,player:"Team",team:"Team",value:50}],craft:[],breach:[]});
 expect(good.mock.calls[1][1]).toEqual([actor]);
});
