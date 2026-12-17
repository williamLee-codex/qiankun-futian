import {expect,it,vi} from "vitest";
import {isFarmHarvestBatchStamped,parseHarvestCarryCutover,readFarmHarvestEnrollment} from "./farm-v2-harvest-carry-policy";

const cutoff=Date.UTC(2026,11,12);
const env={FARM_V2_ADDITIVE_HARVEST_ENABLED:"1",FARM_V2_ADDITIVE_HARVEST_FROM_MS:String(cutoff)};
it("does not consult any DB before the gate or cutover",async()=>{
 const tx={execute:vi.fn()};
 expect(await readFarmHarvestEnrollment(tx,cutoff,{})).toBeUndefined();
 expect(await readFarmHarvestEnrollment(tx,cutoff-1,env)).toBeUndefined();
 expect(tx.execute).not.toHaveBeenCalled();
});
it("requires the original routine, execute permission, and an exact epoch match",async()=>{
 const tx={execute:vi.fn()};
 tx.execute.mockResolvedValueOnce({rows:[{available:false}]});
 await expect(readFarmHarvestEnrollment(tx,cutoff,env)).rejects.toThrow("FARM_HARVEST_CARRY_NOT_READY");
 expect(tx.execute).toHaveBeenCalledTimes(1);
 tx.execute.mockResolvedValueOnce({rows:[{available:true}]}).mockResolvedValueOnce({rows:[{epoch:String(cutoff+1)}]});
 await expect(readFarmHarvestEnrollment(tx,cutoff,env)).rejects.toThrow("FARM_HARVEST_CARRY_NOT_READY");
 tx.execute.mockResolvedValueOnce({rows:[{available:true}]}).mockResolvedValueOnce({rows:[{epoch:String(cutoff)}]});
 expect(await readFarmHarvestEnrollment(tx,cutoff,env)).toBe(cutoff);
});
it("recognizes only the same persisted planted batch and rejects unsafe epochs",()=>{
 const warehouse={harvestSettlementV1:{batchByLand:{1:{plantedAt:cutoff}}}};
 expect(isFarmHarvestBatchStamped(warehouse,1,cutoff)).toBe(true);
 expect(isFarmHarvestBatchStamped(warehouse,1,cutoff+1)).toBe(false);
 expect(isFarmHarvestBatchStamped(warehouse,1,null)).toBe(false);
 expect(parseHarvestCarryCutover(cutoff)).toBeUndefined();
 expect(parseHarvestCarryCutover("8640000000000001")).toBeUndefined();
 expect(parseHarvestCarryCutover(String(cutoff))).toBe(cutoff);
});
