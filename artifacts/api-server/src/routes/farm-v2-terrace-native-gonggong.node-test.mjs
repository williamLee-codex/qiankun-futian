import test from 'node:test';
import assert from 'node:assert/strict';
import {createNativeGonggong, GONGGONG_ACTION, GONGGONG_SQL} from './farm-v2-terrace-native-gonggong.ts';
const actor='00000000-0000-4000-8000-000000000101',team='00000000-0000-4000-8000-000000000102',op='00000000-0000-4000-8000-000000000103';
const command={actorId:actor,teamId:team,week:'2026-12-21',requestId:'same',layer:13,parameters:{}};
test('Gonggong binds exact authorized action, operation and receipt; no fabricated identity',async()=>{
 let calls=0,ctx={userId:actor,operationId:op};
 const run=createNativeGonggong({authorize:async(input,fn)=>{assert.equal(input.action,GONGGONG_ACTION);assert.equal(input.requestId,'same');return fn()},authority:()=>ctx,query:async(sql,args)=>{calls++;assert.equal(sql,GONGGONG_SQL);assert.deepEqual(args,[actor,op,'same',team,'2026-12-21']);return {rows:[{receipt:{status:'ok',damage:200,marks:3}}]}}});
 assert.deepEqual(await run(command,'valid'),{status:'ok',damage:200,marks:3});
 ctx={userId:team,operationId:op};assert.deepEqual(await run(command,'valid'),{status:'unconfirmed'});
 assert.deepEqual(await run({...command,layer:12},'valid'),{status:'unconfirmed'});
 assert.deepEqual(await run({...command,requestId:'auto-hunt:v1:bad'},'valid'),{status:'unconfirmed'});
 assert.equal(calls,1);
});
test('Gonggong accepts T02 base+extra damage and rejects legacy HP-bearing or invalid receipt',async()=>{
 const answers=[{status:'ok',damage:314,marks:5},{status:'ok',damage:100,marks:3,barrier_left:0},{status:'ok',damage:315,marks:3}];
 const run=createNativeGonggong({authorize:async(_,fn)=>fn(),authority:()=>({userId:actor,operationId:op}),query:async()=>({rows:[{receipt:answers.shift()}]})});
 assert.deepEqual(await run(command,'valid'),{status:'ok',damage:314,marks:5});
 assert.deepEqual(await run(command,'valid'),{status:'unconfirmed'});
 assert.deepEqual(await run(command,'valid'),{status:'unconfirmed'});
});
