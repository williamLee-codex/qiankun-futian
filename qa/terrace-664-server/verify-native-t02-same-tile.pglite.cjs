const fs=require('node:fs'),assert=require('node:assert/strict');
const {PGlite}=require(process.argv[2]);
(async()=>{const d=new PGlite();try{
 const s=fs.readFileSync('deploy/farm-v2-api/migrations/terrace-private-primary-tap-v1-up.sql','utf8');
 assert.equal((s.match(/INSERT INTO farm_v2_terrace.live_seat_day_v1/g)||[]).length,1);
 assert.match(s,/p_layer,atime,primary_kind,base,barrier_before\)/);
 assert.match(s,/native_mark_effect_uses_v1/);
 assert.equal((s.match(/complete_mutation_receipt_v1\(/g)||[]).length,1);
 const partial=s.match(/CREATE FUNCTION farm_v2_terrace\.apply_primary_same_tile_damage_v1[\s\S]*?\$damage\$;/)[0];
 await d.exec('create schema farm_v2_terrace;'+partial);
 const a=await d.query(`select farm_v2_terrace.apply_primary_same_tile_damage_v1(400,136,136,136,'mark') a,
 farm_v2_terrace.apply_primary_same_tile_damage_v1(180,136,136,136,'mark') b,
 farm_v2_terrace.apply_primary_same_tile_damage_v1(120,136,136,136,'mark') c,
 farm_v2_terrace.apply_primary_same_tile_damage_v1(400,136,272,136,'mark') d,
 farm_v2_terrace.apply_primary_same_tile_damage_v1(400,136,136,0,'assist') e`);
 assert.deepEqual(a.rows,[{a:272,b:180,c:120,d:400,e:136}]);
 await assert.rejects(d.exec("select farm_v2_terrace.apply_primary_same_tile_damage_v1(400,136,136,136,'assist')"),/EFFECT_UNVERIFIED/);
 await assert.rejects(d.exec("select farm_v2_terrace.apply_primary_same_tile_damage_v1(400,136,136,137,'mark')"),/EFFECT_UNVERIFIED/);
 console.log('NATIVE_T02_SAME_TILE_CAPPED_DAMAGE_OK');
 }finally{await d.close()}})().catch(e=>{console.error(e.message);process.exitCode=1});
