import { addWholeHarvestToReceipt } from "../../../qiankun-farm/src/game/v2/farmHarvestCarry";
import { redeemArmedDouble } from "./farm-v2-double-harvest-receipt";

type DoubleInput = Parameters<typeof redeemArmedDouble>[1];
type Input<Land, Missions> = {
  userId: string;
  requestId: string;
  landId: DoubleInput["landId"];
  now: Date;
  lockedVersion: number;
  settled: {
    land: Land & {landId: DoubleInput["landId"]};
    warehouse: DoubleInput["warehouse"];
    missions: Missions;
    creditedQuantity: number;
    newcomerExtraQuantity: number;
    harvestCarry?: Parameters<typeof addWholeHarvestToReceipt>[0];
  };
};

// Standalone 0051 finalize adapter, not mounted. Caller must provide the
// verified owner-settlement output, original locks and one idempotent tx.
// The two persistence callbacks and evidence callback must bind to that tx.
export async function finalizeFarmV2ManualHarvest0051<L, M>(
  tx: Parameters<typeof redeemArmedDouble>[0],
  input: Input<L,M>,
  persistence: {
    writeLand(land: Input<L,M>["settled"]["land"], lockedVersion: number): Promise<number>;
    writePlayer(warehouse: DoubleInput["warehouse"], missions: M, now: Date): Promise<void>;
  },
  captureEvidence?: (input: {userId:string; requestId:string; occurredAt:number; part:string;
    landId:DoubleInput["landId"]; creditedQuantity:number; newcomerExtraQuantity:number}) => unknown,
  env: Record<string,string|undefined> = {},
) {
  const {settled} = input;
  if (!Number.isSafeInteger(settled.newcomerExtraQuantity) ||
      !Number.isSafeInteger(settled.creditedQuantity) ||
      settled.land.landId !== input.landId)
    throw new Error("FARM_0051_HARVEST_SETTLEMENT_NOT_VERIFIED");
  const doubled = await redeemArmedDouble(tx,{actorId:input.userId, requestId:input.requestId, landId:settled.land.landId, warehouse:settled.warehouse}, env);
  if (await persistence.writeLand(settled.land,input.lockedVersion) !== 1)
    throw new Error("FARM_LAND_CONCURRENT_MODIFICATION");
  await persistence.writePlayer(doubled.warehouse,settled.missions,input.now);

  const creditedQuantity = settled.creditedQuantity + doubled.bonus;
  const result = {
    land: settled.land, warehouse: doubled.warehouse, missions: settled.missions, creditedQuantity,
    ...(settled.harvestCarry ? {harvestCarry:addWholeHarvestToReceipt(settled.harvestCarry,doubled.bonus)} : {}),
  };
  const evidence = captureEvidence?.({
    userId:input.userId, requestId:input.requestId, occurredAt:input.now.getTime(),
    part:"manual:" + input.landId, landId:input.landId, creditedQuantity,
    newcomerExtraQuantity:settled.newcomerExtraQuantity,
  });
  return {result,evidence};
}
