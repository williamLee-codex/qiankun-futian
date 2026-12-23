import {test} from "node:test";
import assert from "node:assert/strict";
import {createNativeTalisman} from "./farm-v2-terrace-native-talisman.ts";
const actor="493cf0da-ec31-4e32-b736-531430460113";
const scope={actorId:actor,teamId:"40a8c19f-1416-4c5a-8f18-626212abf8cf",week:"2026-12-21",layer:13,requestId:"receipt"};
test("stage13 route permits only the five approved mark/event codes, never damage",async()=>{
 const calls=[];
 const deps={authorize:async(input,run)=>run(),authority:()=>({userId:actor,operationId:actor}),query:async(sql,args)=>{calls.push(args);return {rows:[{receipt:{status:"ok"}}]};}};
 const mark=createNativeTalisman("talisman",deps),damage=createNativeTalisman("damage",deps);
 for(const id of ["T04","T05","T06","T07","T08","T09","T10"])assert.deepEqual(await mark({...scope,parameters:{id}},"session"),{status:"unconfirmed"});
 for(const id of ["T04","T06"])assert.deepEqual(await damage({...scope,parameters:{id,slot:id==="T04"?0:null}},"session"),{status:"unconfirmed"});
 assert.equal(calls.length,0);
 for(const id of ["T01","T02","T03","T11","T12"])assert.deepEqual(await mark({...scope,parameters:{id}},"session"),{status:"ok"});
 assert.deepEqual(calls.map(x=>[x[5],x[7]]),["T01","T02","T03","T11","T12"].map(id=>[13,id]));
});
