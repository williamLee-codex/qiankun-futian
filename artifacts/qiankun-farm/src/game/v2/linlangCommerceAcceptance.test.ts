import {describe,expect,it} from "vitest";
import {createEmptyFarmWarehouse} from "./warehouseRuntime";
import {planWorkshopMutation,workshopState,type WorkshopWarehouse} from "./workshopRuntime";
import {RELEASED_DECOR} from "./decorCatalog";
import {LINLANG_CATALOG,linlangDiscovery} from "./linlangCatalog";
import {treasureBagSlots} from "./treasureBagInventory";
import {caveDecorArtwork,caveDecorChoices,caveDecorLabel} from "./caveDecorPlacement";
import type {FarmLandId} from "./canonicalLandData";

function fixture():WorkshopWarehouse {
  const w:WorkshopWarehouse=createEmptyFarmWarehouse();
  w.workshop={...workshopState(w),pots:([1,2,3,4,5,6] as FarmLandId[]).map(species=>({
    id:"pot"+species,species,grade:"神",displayed:true,acquiredAt:1,
  })),limitedDecor:[{id:"award",name:"琳琅仙閣",acquiredAt:1,source:"peak"}],limitedDecorDisplayId:"award"};
  return w;
}
describe("Linlang V2 existing commerce with approved portrait assets (in-memory; no wallet or database)",()=>{
  it.each(RELEASED_DECOR)("$id $name purchase, first receipt, bag, placement and removal",catalog=>{
    const w=fixture(), snapshot=structuredClone(w), id="owned-"+catalog.id, now=12345;
    const purchased=planWorkshopMutation(w,{kind:"buyDecor",catalogId:catalog.id},id,now);
    expect(w).toEqual(snapshot);
    expect(purchased.cost).toBe(catalog.price);
    expect(purchased.reward).toBe(30);
    expect(purchased.state.decorGallery).toEqual({[catalog.id]:now});
    expect(linlangDiscovery(purchased.warehouse)).toEqual([catalog.id]);
    expect(purchased.state.decor).toEqual([{id,catalogId:catalog.id,slot:null,acquiredAt:now}]);
    const image="/farm-v2/images/farm/decor/"+catalog.id+".png";
    expect(treasureBagSlots(purchased.warehouse,"/farm-v2/").items.find(x=>x.id==="decor-"+id)).toMatchObject({name:catalog.name,icon:image,quantity:1});
    const slot=catalog.allowedSlots.find(x=>x<=5)!;
    const choice=caveDecorChoices(purchased.warehouse,slot,"/farm-v2/").find(x=>x.command.kind==="placeDecor"&&x.command.decorId===id)!;
    expect(choice.item.icon).toBe(image);
    const placed=planWorkshopMutation(purchased.warehouse,choice.command,"unused",now+1);
    expect(placed.cost).toBe(0);
    expect(placed.reward).toBe(0);
    expect(caveDecorArtwork(placed.warehouse,slot,"/farm-v2/")).toEqual({path:image,embeddedLabel:true});
    expect(caveDecorLabel(placed.warehouse,slot)).toBe(catalog.name);
    expect(caveDecorLabel(placed.warehouse,6)).toBe("琳琅仙閣");
    const removed=planWorkshopMutation(placed.warehouse,{kind:"placeDecor",decorId:id,slot:null},"unused",now+2);
    expect(removed.state.decor).toEqual(purchased.state.decor);
    expect(caveDecorArtwork(removed.warehouse,slot)).toBeUndefined();
    expect(linlangDiscovery(removed.warehouse)).toEqual([catalog.id]);
    const second=()=>planWorkshopMutation(removed.warehouse,{kind:"buyDecor",catalogId:catalog.id},"second",now+3);
    if(catalog.repeatable){
      const repeat=second();
      expect(repeat.cost).toBe(catalog.price);
      expect(repeat.reward).toBe(0);
      expect(repeat.state.decor).toHaveLength(2);
      expect(repeat.state.decorGallery).toEqual({[catalog.id]:now});
    }else expect(second).toThrow("DECOR_ALREADY_OWNED");
  });
  it.each(LINLANG_CATALOG.filter(x=>x.status==="pending"))("$id $name cannot be bought or create a receipt",entry=>{
    const w=fixture(), snapshot=structuredClone(w);
    expect(()=>planWorkshopMutation(w,{kind:"buyDecor",catalogId:entry.id},"no",12345)).toThrow("DECOR_NOT_RELEASED");
    expect(w).toEqual(snapshot);
    expect(linlangDiscovery(w)).toEqual([]);
  });
});
