import { describe, expect, it } from "vitest";
import {
  acquireDirectPet,
  createFarmPetState,
  feedAndActivatePet,
} from "./petRuntime";
import {
  getActiveFarmPetEffects,
  isFarmPetEffectActive,
} from "./petEffectsRuntime";

describe("Farm V2 active pet effects", () => {
  it("does not grant effects from ownership alone", () => {
    const owned = acquireDirectPet(createFarmPetState(), "辟邪狻猊");
    expect(getActiveFarmPetEffects(owned, 0)).toEqual({
      suanniProtection: false,
      tingSecondField: false,
      qilinBlock: false,
    });
  });

  it("grants only the currently active pet effect", () => {
    const owned = acquireDirectPet(createFarmPetState(), "辟邪狻猊");
    const fed = feedAndActivatePet({
      state: owned,
      petId: "辟邪狻猊",
      foodAvailable: 2,
      now: 1000,
    }).state;
    expect(getActiveFarmPetEffects(fed, 1001)).toEqual({
      suanniProtection: true,
      tingSecondField: false,
      qilinBlock: false,
    });
  });

  it("expires exactly at activeUntil", () => {
    const owned = acquireDirectPet(createFarmPetState(), "尋星犬");
    const fed = feedAndActivatePet({
      state: owned,
      petId: "尋星犬",
      foodAvailable: 1,
      now: 0,
    }).state;
    expect(isFarmPetEffectActive(fed, "尋星犬", 24 * 60 * 60 * 1000 - 1)).toBe(
      true,
    );
    expect(isFarmPetEffectActive(fed, "尋星犬", 24 * 60 * 60 * 1000)).toBe(
      false,
    );
  });
});

it("counts only a currently active owned dog or Qilin on lands 1–5",async()=>{
 const {deterministicFarmSpiritYieldPercent}=await import("./petEffectsRuntime");
 const now=1000;
 const dog={owned:new Set(["尋星犬"] as const),activePetId:"尋星犬" as const,activeUntil:now+120};
 const qilin={owned:new Set(["乾坤麒麟"] as const),activePetId:"乾坤麒麟" as const,activeUntil:now+300};
 for(let land=1;land<=5;land++){
   expect(deterministicFarmSpiritYieldPercent(dog,land,now)).toBe(10);
   expect(deterministicFarmSpiritYieldPercent(qilin,land,now)).toBe(15);
 }
 expect(deterministicFarmSpiritYieldPercent(qilin,6,now)).toBe(0);
 expect(deterministicFarmSpiritYieldPercent(dog,1,now+120)).toBe(0);
 expect(deterministicFarmSpiritYieldPercent({...dog,activeUntil:null},1,now)).toBe(0);
 expect(deterministicFarmSpiritYieldPercent({...dog,owned:new Set<never>()},1,now)).toBe(0);
});
