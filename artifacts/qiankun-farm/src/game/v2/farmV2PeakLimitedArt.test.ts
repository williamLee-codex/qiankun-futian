import {describe,expect,it} from "vitest";
import * as cave from "./caveDecorPlacement";
import type {WorkshopWarehouse} from "./workshopRuntime";

const claimed=(source="peak",selected="limited-1")=>({
 workshop:{decor:[],limitedDecorDisplayId:selected,
  limitedDecor:[{id:"limited-1",name:"乾坤豐穰鼎",source,acquiredAt:5},
   {id:"limited-2",name:"五穀玉盞",source:"peak",acquiredAt:4},
   {id:"limited-3",name:"2027.春・季榜",source:"season",acquiredAt:6}]},
}) as WorkshopWarehouse;
const prefix="/images/farm/peak-limited/";
const get=(cave as typeof cave&{caveDecorArtwork?:(w:WorkshopWarehouse,slot:number)=>{path:string;grade:string}|undefined}).caveDecorArtwork;

describe("approved awarded peak decoration artwork",()=>{
 it("shows the original image in the current sixth slot solely for an owned exact peak record",()=>{
   expect(get?.(claimed(),6)).toMatchObject({path:prefix+"farm_complete-divine.webp?v=20261214",grade:"神品"});
   expect(get?.(claimed(),5)).toBeUndefined();
   expect(get?.(claimed("season"),6)).toBeUndefined();
   expect(get?.(claimed("peak","unowned"),6)).toBeUndefined();
   expect(get?.(claimed("peak","limited-3"),6)).toBeUndefined();
 });
 it("shows only owned selectable peak graphics and does not change the selected command",()=>{
   const actual=cave.caveDecorChoices(claimed(),6);
   expect(actual).toHaveLength(2);
   expect(actual[0]?.item.icon).toBe(prefix+"farm_complete-rare.webp?v=20261214");
   expect(actual[0]?.item.detail).toMatchObject({grade:"珍品",image:prefix+"farm_complete-rare.webp?v=20261214"});
   expect(actual[0]?.command).toEqual({kind:"selectLimitedDecor",decorId:"limited-2"});
   expect(actual[1]?.item.icon).toBeUndefined();
 });
 it("fails closed when a selected inventory ID is duplicated",()=>{
   const w=claimed();
   const duplicate=w.workshop!.limitedDecor![0];
   if(duplicate)w.workshop!.limitedDecor!.push({...duplicate});
   expect(get?.(w,6)).toBeUndefined();
   expect(cave.caveDecorChoices(w,6).map(e=>e.command.decorId)).not.toContain("limited-1");
 });
});

it("propagates the approved plaque through existing owned rewards without changing award identity",()=>{
 const w=claimed();
 expect(get?.(w,6)).toMatchObject({grade:"神品",embeddedLabel:true});
 expect(cave.caveDecorChoices(w,6)[0]?.item.detail).toMatchObject({grade:"珍品",embeddedLabel:true});
 expect(cave.caveDecorChoices(w,6)[0]?.command).toEqual({kind:"selectLimitedDecor",decorId:"limited-2"});
 expect(get?.(claimed("merit"),6)).toBeUndefined();
 expect(get?.(claimed("terrace"),6)).toBeUndefined();
});
