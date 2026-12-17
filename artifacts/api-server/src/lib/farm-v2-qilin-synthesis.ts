import { randomInt, randomUUID } from "node:crypto";
import { createFarmPetState, reconcileMilestonePets } from "../../../qiankun-farm/src/game/v2/petRuntime";
import { planWorkshopMutation, workshopPublicState, workshopState, type WorkshopCommand, type WorkshopWarehouse } from "../../../qiankun-farm/src/game/v2/workshopRuntime";
import { decodeFarmPetState } from "./farm-v2-json-codecs";

const eligible = new Set(["\u9ec3", "\u7384", "\u5730", "\u5929"]);
const qilin = "\u4e7e\u5764\u9e92\u9e9f";

export function planApprovedSpiritSynthesis(input: {
  warehouse: WorkshopWarehouse;
  command: Extract<WorkshopCommand, {kind:"synthesize"}>;
  primaryPotId: string;
  now: number;
  petState: unknown;
  effectivePaidCrystals: number;
}, random: {next:()=>number; allocateId:()=>string} = {next: () => randomInt(100) / 100, allocateId: randomUUID}) {
  const plan = planWorkshopMutation(input.warehouse, input.command, input.primaryPotId, input.now);
  if (process.env.FARM_V2_VERIFIED_SPIRIT_CHANCES !== "1" || !eligible.has(input.command.grade)) return plan;
  const raw = input.petState as {owned?:unknown} | null;
  const state = reconcileMilestonePets({
    state: Array.isArray(raw?.owned) ? decodeFarmPetState(raw) : createFarmPetState(),
    effectivePaidCrystals: Number.isSafeInteger(input.effectivePaidCrystals) && input.effectivePaidCrystals >= 0 ? input.effectivePaidCrystals : 0,
    now: input.now,
  });
  if (state.activePetId !== qilin || !state.owned.has(qilin) || !Number.isSafeInteger(state.activeUntil) || state.activeUntil! <= input.now ||
      !(random.next() < 0.1)) return plan;
  const workshop = workshopState(plan.warehouse);
  const primary = workshop.pots.find(p => p.id === input.primaryPotId);
  const id = random.allocateId();
  if (!primary || !id || workshop.pots.some(p => p.id === id) || workshopState(input.warehouse).pots.some(p => p.id === id))
    throw new Error("FARM_SPIRIT_SYNTHESIS_OUTPUT_CONFLICT");
  const warehouse = {...plan.warehouse, workshop:{...workshop, pots:[...workshop.pots,{...primary,id,displayed:false}]}};
  return {...plan, warehouse, ...workshopPublicState(warehouse), spiritSynthesisExtraPotId:id};
}
