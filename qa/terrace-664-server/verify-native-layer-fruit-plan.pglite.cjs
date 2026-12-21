const fs=require('fs'),cp=require('child_process'), assert=require('assert/strict');
const {PGlite}=require(process.argv[2]);
const spec=cp.execFileSync('git',['show','a1c9a92b:artifacts/qiankun-farm/src/game/v2/terrace664/terrace664Spec.ts'],{encoding:'utf8'});
const expected=Array.from(spec.split('const RAW:')[1].split('];')[0].matchAll(/\[([\d, ]+)\]/g),x=>x[1].split(',').map(Number)).map(x=>[x[0],...x.slice(-3)]);
(async()=>{const d=new PGlite();try{
 await d.exec('create schema farm_v2_terrace;create role anon;create role authenticated;create role farm_v2_runtime;create role service_role;'+fs.readFileSync('docs/sql/candidates/terrace-native-layer-fruit-plan.candidate.sql','utf8'));
 const r=await d.query('select layer,zhu,bodhi,creation from farm_v2_terrace.layer_fruit_plan_v1 order by layer');
 assert.equal(expected.length,12);assert.deepEqual(r.rows.map(Object.values),expected);
 await assert.rejects(d.exec('truncate farm_v2_terrace.layer_fruit_plan_v1'),/IMMUTABLE/);
 const acl=await d.query("select has_table_privilege('farm_v2_runtime','farm_v2_terrace.layer_fruit_plan_v1','SELECT') allowed");
 assert.equal(acl.rows[0].allowed,false);console.log('SEALED_664_FRUIT_PLAN_EXACT_OK');
 }finally{await d.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
