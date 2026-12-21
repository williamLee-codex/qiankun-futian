const fs=require('fs'), cp=require('child_process'), assert=require('assert/strict');
const {PGlite}=require(process.argv[2]);
const approved='a1c9a92b';
const path='deploy/farm-v2-api/migrations/terrace-private-layer-fruit-v1-up.sql';
const spec=cp.execFileSync('git',['show',approved+':artifacts/qiankun-farm/src/game/v2/terrace664/terrace664Spec.ts'],{encoding:'utf8'});
const expected=Array.from(spec.split('const RAW:')[1].split('];')[0].matchAll(/\[([\d, ]+)\]/g),x=>x[1].split(',').map(Number)).map(x=>x.slice(-3));
const source=fs.readFileSync(path,'utf8').replace(/\r\n/g,'\n');
assert.equal(source,cp.execFileSync('git',['show',approved+':'+path],{encoding:'utf8'}));
const schedule=source.match(/CREATE FUNCTION farm_v2_terrace\.layer_base_fruit_v1[\s\S]*?\$base\$;/)?.[0];
assert.ok(schedule);
(async()=>{const d=new PGlite();try{
 await d.exec('create schema farm_v2_terrace;'+schedule);
 const r=await d.query('select farm_v2_terrace.layer_base_fruit_v1(i::smallint) as fruits from generate_series(1,12) i order by i');
 assert.equal(expected.length,12);assert.deepEqual(r.rows.map(x=>x.fruits),expected);
 const invalid=await d.query('select farm_v2_terrace.layer_base_fruit_v1(13::smallint) as fruits');
 assert.equal(invalid.rows[0].fruits,null);
 console.log('CANONICAL_664_FRUIT_SCHEDULE_EXACT_OK');
 }finally{await d.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
