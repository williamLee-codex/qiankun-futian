const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{PGlite}=require(process.env.PGLITE_PATH || '@electric-sql/pglite');
const read=f=>fs.readFileSync(path.join(__dirname,f),'utf8'),a='00000000-0000-4000-a000-000000000001',b='00000000-0000-4000-a000-000000000002';
(async()=>{const db=new PGlite();try{
await db.exec(`create table public.farm_v2_player_state(user_id text primary key,warehouse_state jsonb);create table public.platform_friendships(user_a_id uuid,user_b_id uuid,status text);create table public.active_id(id uuid primary key);insert into public.active_id values('${a}'),('${b}');create function public.farm_v2_identity_active(uuid) returns bool language sql stable as $$ select exists(select from public.active_id where id=$1) $$;insert into public.farm_v2_player_state values('${a}','{"workshop":{"pots":[]}}'),('${b}','{"workshop":{"pots":[]}}');`);
await db.exec(read('capacity-before.sql'));await db.exec(read('capacity-assert-original.sql'));
const pots=async(id,values)=>db.query('update public.farm_v2_player_state set warehouse_state=$2::jsonb where user_id=$1',[id,JSON.stringify({workshop:{pots:values}})]);
const cap=async id=>Number((await db.query('select public.farm_v2_friend_capacity($1::uuid) n',[id])).rows[0].n);
const grades=['黃','玄','地','天','仙','神'],expected=[35,40,45,50,60,80],pot=(species,grade,displayed=true)=>({id:'p'+species,species,grade,displayed});
await pots(a,[pot(1,'神'),pot(3,'黃'),pot(6,'神')]);assert.equal(await cap(a),79);console.log('RED old SQL returns 79 instead of approved 35');
await db.exec(read('capacity-after.sql'));
for(let i=0;i<6;i++){await pots(a,[pot(1,'神'),pot(3,grades[i]),pot(6,'神')]);assert.equal(await cap(a),expected[i]);}
await pots(a,[pot(1,'神'),pot(3,'神',false),pot(6,'神')]);assert.equal(await cap(a),30);
await pots(a,[1,2,3,4,5,6].map(n=>pot(n,'神')));assert.equal(await cap(a),80);
await pots(a,[pot(3,'玄'),pot(3,'神')]);await assert.rejects(cap(a),/FRIEND_CAPACITY_SOURCE_UNAVAILABLE/);
await pots(a,[pot(3,'神')]);await pots(b,[]);
await db.query("insert into public.platform_friendships select $1::uuid, gen_random_uuid(),'active' from generate_series(1,31)",[b]);
await assert.rejects(db.query('select public.farm_v2_assert_friend_capacity($1::uuid,$2::uuid)',[a,b]),/FRIEND_CAPACITY_FULL/);
assert.equal(Number((await db.query('select count(*) n from public.platform_friendships')).rows[0].n),31);
await assert.rejects(cap('00000000-0000-4000-a000-000000000099'),/FRIEND_NOT_ALLOWED/);
console.log('GREEN approved six grades, unshown and other plants give zero capacity; locked authority rejects duplicate displays and unverified actor; over-cap existing 31 friends retained, new admission rejected');
console.log((await db.query("select md5(pg_get_functiondef('public.farm_v2_friend_capacity(uuid)'::regprocedure)) hash")).rows);
}finally{await db.close()}})().catch(e=>{console.error(e.message);process.exit(1)});