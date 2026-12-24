const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {PGlite}=require('C:/Users/willi/farm-boards-pglite-36035a3/node_modules/@electric-sql/pglite');
const read=n=>fs.readFileSync(path.join(__dirname,n),'utf8');
const a='00000000-0000-4000-a000-000000000001', b='00000000-0000-4000-a000-000000000002';
(async()=>{const db=new PGlite();try{
 await db.exec(`create schema farm_v2_terrace; create role farm_v2_runtime;
 create table public.active_actor(id uuid primary key); insert into public.active_actor values('${a}'),('${b}');
 create function public.farm_v2_identity_active(uuid) returns bool language sql stable as $$select exists(select from public.active_actor where id=$1)$$;
 create table public.farm_v2_player_state(user_id text primary key,first_farm_entered_at timestamptz,effective_paid_crystals integer,access_state jsonb,pet_state jsonb);
 create table public.farm_v2_mutation(user_id text,request_id text,action text,transaction_state text,response jsonb,updated_at timestamptz);
 create table public.platform_friendships(user_a_id uuid,user_b_id uuid,status text,blocked_by_user_id uuid);
 insert into public.platform_friendships values('${a}','${b}','active',null);`);
 await db.exec(read('power-original.sql'));
 await db.exec(read('grid-candidate.sql').split('CREATE OR REPLACE FUNCTION farm_v2_terrace.read_native_grid_base_at_v1')[0]);
 const access={historicallyUnlocked:[1,2,3,4,5,6],firstUnlockedAt:{1:0,2:1,3:1,4:1,5:1,6:1}},pets={owned:['尋星犬','辟邪狻猊','噬時諦聽','乾坤麒麟']};
 for(const id of [a,b]){await db.query('insert into public.farm_v2_player_state values($1,$2,999,$3,$4)',[id,'2026-12-20T00:00:00Z',access,pets]);await db.query("insert into public.farm_v2_mutation values($1,'farm-v2:core-paid-refresh:v1','paid-access:core-authoritative','COMPLETED',$2,$3)",[id,{effectivePaidCrystals:999},id===a?'2026-12-24T12:00:00Z':'2026-12-23T12:00:00Z']);}
 const get=async(id)=> (await db.query('select farm_v2_terrace.read_native_seat_power_preview_v1($1,$2) v',[id,'2026-12-24T14:00:00Z'])).rows[0].v;
 const expected=(await db.query('select farm_v2_terrace.compute_native_base_power_v1($1,$2,999,1,0) min, farm_v2_terrace.compute_native_base_power_v1($1,$2,999,1,1) max',[access,pets])).rows[0];
 const pa=await get(a),pb=await get(b);assert.deepEqual(pa,{min:expected.min,max:expected.max,qualification_as_of:'2026-12-24T12:00:00Z',fresh:true});assert.deepEqual(pb,{min:expected.min,max:expected.max,qualification_as_of:'2026-12-23T12:00:00Z',fresh:false});
 assert.equal((await db.query("select has_function_privilege('farm_v2_runtime','farm_v2_terrace.read_native_seat_power_preview_v1(uuid,timestamptz)','EXECUTE') v")).rows[0].v,false);
 await db.query('update public.farm_v2_player_state set effective_paid_crystals=1 where user_id=$1',[a]);assert.equal(await get(a),null);
 await db.query('delete from public.active_actor where id=$1',[b]);assert.equal(await get(b),null);
 assert(!JSON.stringify(pa).includes('999'));
 console.log('Verified actual native formula: range matches deterministic endpoints, stale timestamp explicit, mismatched/unauthorized inputs fail closed, no qualification exposed; private helper denies runtime direct execution.');
}finally{await db.close()}})().catch(e=>{console.error(e);process.exitCode=1});
