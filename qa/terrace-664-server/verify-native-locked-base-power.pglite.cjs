const fs=require('node:fs'),assert=require('node:assert/strict');
const {PGlite}=require(process.argv[2]);
const defs=fs.readFileSync('docs/sql/candidates/terrace-native-locked-base-power.candidate.sql','utf8');
(async()=>{const d=new PGlite();try{
 await d.exec('create schema farm_v2_terrace;create role anon;create role authenticated;create role service_role;create role farm_v2_runtime;'+defs);
 const state={historicallyUnlocked:[3,1,2,4,5,6],firstUnlockedAt:{1:0,2:1,3:1,4:1,5:1,6:1}};
 const pets={owned:['尋星犬','辟邪狻猊','噬時諦聽','乾坤麒麟']};
 const roll=async(a,p,q,n,w)=>(await d.query('select farm_v2_terrace.compute_native_base_power_v1($1::jsonb,$2::jsonb,$3,$4,$5) as result',[JSON.stringify(a),JSON.stringify(p),q,n,w])).rows[0].result;
 for(const [w,answer] of [[0,115],[0.5,136],[1,157]]) assert.equal(await roll(state,pets,999,80,w),answer);
 assert.equal(await roll(state,pets,449,0,0.5),65);
 assert.equal(await roll({...state,historicallyUnlocked:[1],firstUnlockedAt:{1:0}},{owned:[]},450,0,0.5),37);
 for(const invalid of [
  null,{...state,historicallyUnlocked:[1,1]}, {...state,historicallyUnlocked:[1,'2']},
  {...state,firstUnlockedAt:{...state.firstUnlockedAt,2:0}}, {...state,firstUnlockedAt:{...state.firstUnlockedAt,7:1}},
 ]) await assert.rejects(roll(invalid,pets,0,0,0.5),/FACTS_UNVERIFIED/);
 await assert.rejects(roll(state,{owned:['尋星犬','尋星犬']},0,0,0.5),/FACTS_UNVERIFIED/);
 await assert.rejects(roll(state,pets,0,81,0.5),/FACTS_UNVERIFIED/);
 await assert.rejects(roll(state,pets,null,80,0.5),/FACTS_UNVERIFIED/);
 const denied=await d.query("select has_function_privilege('farm_v2_runtime','farm_v2_terrace.resolve_locked_native_base_power_v1(uuid,text,uuid,date,date,smallint,smallint,timestamptz,boolean,uuid)','EXECUTE') as allowed");
 assert.equal(denied.rows[0].allowed,false);
 console.log('NATIVE_BASE_115_136_157_AND_MALFORMED_DENIAL_OK');
 }finally{await d.close()}})().catch(e=>{console.error(e.message);process.exitCode=1});
