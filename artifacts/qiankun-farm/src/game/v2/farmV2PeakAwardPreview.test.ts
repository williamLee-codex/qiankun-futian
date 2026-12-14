import {describe,it,expect} from "vitest";
import {describePeakRank,peakRewardResources} from "./farmV2PeakAwardPreview";

describe("archived 0024 award display only",()=>{
 it.each([["1","至尊",300],["2","仙尊",200],["3","仙尊",200],["4","神尊",100],["10","神尊",100],
 ["11","仙君",50],["50","仙君",50],["51","真人",30],["100","真人",30],["101","圓滿修士",10],
 ["9223372036854775807","圓滿修士",10]])("uses the exact bracket at %s",(place,title,coins)=>{
  const rule=describePeakRank("farm_complete",place);
  expect(rule?.title).toBe(title);
  expect(rule?.resources.coins).toBe(coins);
 });
 it("shows only nonzero resources and the exact achievement's own decor",()=>{
  expect(describePeakRank("heaven_complete","1")?.decoration).toEqual({rarity:"神",label:"萬法歸元神座"});
  expect(describePeakRank("divine_plants","3")?.decoration?.label).toBe("萬植仙壇");
  const beyond=describePeakRank("farm_complete","51")!;
  expect(beyond.decoration).toBeNull();
  expect(peakRewardResources(beyond)).toEqual([["金幣",30]]);
 });
 it.each(["0","-1","NaN","01","1e2","9223372036854775808"])("refuses invalid permanent place %s",raw=>{
  expect(describePeakRank("farm_complete",raw)).toBeNull();
 });
});
