import {expect,it,vi} from "vitest";
import {mountainInstanceAuthority} from "./farm-v2-mountain-instance-authority";
const owner="d1000000-0000-4000-8000-000000000001",other="d1000000-0000-4000-8000-000000000002";
const requestId="d1000000-0000-4000-8000-000000000010";
it("never opens the legacy database path or enables a plant without both gates",async()=>{
 const sql=vi.fn<Parameters<typeof mountainInstanceAuthority>[0]>();
 const closed=mountainInstanceAuthority(sql,()=>({}));
 expect(await closed.read(owner)).toBeNull();
 expect(await closed.plant(owner,requestId,1)).toBeNull();
 const readOnly=mountainInstanceAuthority(sql,()=>({FARM_V2_MOUNTAIN_STATE_V1_ENABLED:"1"}));
 expect(await readOnly.plant(owner,requestId,1)).toBeNull();
 expect(sql).not.toHaveBeenCalled();
});
it("exposes only the requested authenticated owner's snapshot and exact mutation receipt",async()=>{
 const sql=vi.fn<Parameters<typeof mountainInstanceAuthority>[0]>()
  .mockResolvedValueOnce({rows:[{result:{ownerId:other,snapshot:{}}}]})
  .mockResolvedValueOnce({rows:[{result:{ownerId:owner,snapshot:{}}}]})
  .mockResolvedValueOnce({rows:[{result:{status:"committed",requestId:other,species:1}}]})
  .mockResolvedValueOnce({rows:[{result:{status:"committed",requestId,species:1}}]});
 const ready=mountainInstanceAuthority(sql,()=>({FARM_V2_MOUNTAIN_STATE_V1_ENABLED:"1",FARM_V2_MOUNTAIN_PLANT_V1_ENABLED:"1"}));
 expect(await ready.read(owner)).toBeNull();
 expect(await ready.read(owner)).toEqual({ownerId:owner,snapshot:{}});
 expect(await ready.plant(owner,requestId,1)).toBeNull();
 expect(await ready.plant(owner,requestId,1)).toEqual({status:"committed",requestId,species:1});
 expect(sql.mock.calls.map(x=>x[1])).toEqual([[owner],[owner],[owner,requestId,1],[owner,requestId,1]]);
});
