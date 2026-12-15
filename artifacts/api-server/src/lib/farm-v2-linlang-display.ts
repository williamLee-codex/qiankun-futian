// Candidate extension of the verified 0051 pure planner. No live mutations.
// A trusted server must supply the persisted state and its existing feature
// decision; this is not a standalone API or an alternative wallet transaction.
import {LINLANG_ORDINARY_SLOT_LINGYUN,LINLANG_SERIES_ITEMS,linlangCollectionPoints,linlangDisplayBonus} from "../../../qiankun-farm/src/game/v2/linlangSeriesRules";
import {workshopLingyun,type DecorAsset,type WorkshopState} from "../../../qiankun-farm/src/game/v2/workshopRuntime";
import {planLinlangPurchase} from "./farm-v2-linlang-purchase";

export type LinlangMode="auto"|"manual"|"none";
export type LinlangState=WorkshopState&{decorMode?:LinlangMode};
export type LinlangDisplayCommand=
  |{kind:"buyDecor";catalogId:string}
  |{kind:"placeDecor";decorId:string;slot:number|null}
  |{kind:"setDecorMode";mode:LinlangMode};
const catalogue=new Map(LINLANG_SERIES_ITEMS.map(item=>[item.id,item]));
const isGeneral=(asset:DecorAsset)=>catalogue.has(asset.catalogId);
export function linlangOrdinarySlots(aura:number,collectionDisplay:boolean){
  // Preserve both currently deployed branches. Collection mode opens slots
  // at 20/40/60/80/100, older cave mode at 0/20/40/60/80.
  return LINLANG_ORDINARY_SLOT_LINGYUN.filter(gate=>aura>=gate-(collectionDisplay?0:20)).length;
}
function normalize(decor:DecorAsset[],mode:LinlangMode,unlocked:number){
  const allocated=new Map<string,number>();
  if(mode==="auto"){
    const eligible=decor.filter(isGeneral).sort((a,b)=>
      linlangCollectionPoints(catalogue.get(b.catalogId)!.price)-linlangCollectionPoints(catalogue.get(a.catalogId)!.price)
      ||a.acquiredAt-b.acquiredAt||(a.id<b.id?-1:a.id>b.id?1:0));
    const seen=new Set<string>();
    for(const d of eligible){
      if(allocated.size>=unlocked)break;
      if(seen.has(d.catalogId))continue;
      seen.add(d.catalogId);allocated.set(d.id,allocated.size+1);
    }
  }else if(mode==="manual"){
    const occupied=new Set<number>();
    for(const d of decor){
      if(!isGeneral(d)||d.slot===null||!Number.isInteger(d.slot)||d.slot<1||d.slot>unlocked||occupied.has(d.slot))continue;
      occupied.add(d.slot);allocated.set(d.id,d.slot);
    }
  }
  return decor.map(d=>isGeneral(d)?{...d,slot:allocated.get(d.id)??null}:d);
}
export function reconcileLinlangDisplay(state:LinlangState,_collectionDisplay:boolean):LinlangState{
  const aura=workshopLingyun(state);
  // Slot six never grants ordinary bonuses. In legacy mode preserve the
  // deployed 0051 storage behavior, including pre-existing old slot six.
  return {...state,decor:state.decorMode?normalize(state.decor,state.decorMode,linlangOrdinarySlots(aura,true)):
    state.decor.map(d=>d.slot!==null&&aura<(d.slot-1)*20?{...d,slot:null}:d)};
}
export function planLinlangDisplay(before:LinlangState,command:LinlangDisplayCommand,id:string,now:number,collectionDisplay:boolean){
  if(new Set(before.decor.map(x=>x.id)).size!==before.decor.length)throw new Error("LINLANG_ASSET_ID_CONFLICT");
  let s=structuredClone(before),cost=0,reward=0,referenceId="";
  if(command.kind==="buyDecor"){
    const next=planLinlangPurchase(s,command.catalogId,id,now);
    s=next.state;cost=next.cost;reward=next.reward;referenceId=next.referenceId;
  }else if(command.kind==="setDecorMode"){
    if(!collectionDisplay)throw new Error("FARM_COLLECTION_DISPLAY_DISABLED");
    if(!["auto","manual","none"].includes(command.mode))throw new Error("INVALID_WORKSHOP_COMMAND");
    s.decorMode=command.mode;
  }else if(command.kind==="placeDecor"){
    if(!collectionDisplay&&s.decorMode)throw new Error("FARM_COLLECTION_DISPLAY_DISABLED");
    const asset=s.decor.find(d=>d.id===command.decorId);
    if(!asset||collectionDisplay&&!isGeneral(asset))throw new Error("DECOR_NOT_OWNED");
    if(!isGeneral(asset))throw new Error("DECOR_NOT_RELEASED");
    const slot=command.slot;
    if(slot!==null){
      if(!Number.isInteger(slot)||slot<1||slot>6||collectionDisplay&&slot===6)throw new Error("INVALID_DECOR_SLOT");
      if(slot===6)throw new Error("DECOR_SLOT_INCOMPATIBLE");
      if(slot>linlangOrdinarySlots(workshopLingyun(s),collectionDisplay))throw new Error("DECOR_SLOT_LOCKED");
    }
    if(collectionDisplay)s.decor=normalize(s.decor,"manual",linlangOrdinarySlots(workshopLingyun(s),true));
    const placed=s.decor.find(d=>d.id===asset.id)!;
    if(slot!==null){
      const occupant=s.decor.find(d=>d.id!==asset.id&&d.slot===slot&&(!collectionDisplay||isGeneral(d)));
      if(occupant){
        const swapSlot=!collectionDisplay&&placed.slot===6?null:placed.slot;
        if(swapSlot!==null&&!isGeneral(occupant))throw new Error("DECOR_SLOT_INCOMPATIBLE");
        occupant.slot=swapSlot;
      }
    }
    placed.slot=slot;
    if(collectionDisplay)s.decorMode="manual";
  }else throw new Error("INVALID_WORKSHOP_COMMAND");
  return {state:reconcileLinlangDisplay(s,collectionDisplay),cost,reward,referenceId};
}
export function verifiedLinlangDisplayBonus(state:LinlangState,collectionDisplay:boolean){
  const unlocked=linlangOrdinarySlots(workshopLingyun(state),collectionDisplay||!!state.decorMode);
  // Only persisted placement is eligible; do not virtually auto-place an
  // unplaced item on a read. Invalid/duplicate slots or IDs cannot earn a bonus.
  if(state.decorMode==="none")return linlangDisplayBonus([]);
  const assets=state.decor.filter(d=>d.slot!==null&&d.slot<=unlocked&&
    state.decor.filter(x=>x.id===d.id).length===1&&state.decor.filter(x=>x.slot===d.slot).length===1&&
    Object.hasOwn(state.decorGallery,d.catalogId)&&Number.isSafeInteger(state.decorGallery[d.catalogId])&&state.decorGallery[d.catalogId]>0);
  return linlangDisplayBonus(assets);
}
