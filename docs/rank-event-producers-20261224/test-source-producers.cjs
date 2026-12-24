const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{PGlite}=require(process.env.PGLITE_PATH||'C:/Users/willi/farm-boards-pglite-36035a3/node_modules/@electric-sql/pglite');
const read=p=>fs.readFileSync(path.join(__dirname,p),'utf8');const id=n=>'00000000-0000-4000-a000-'+String(n).padStart(12,'0'),a=id(1),b=id(2),c=id(3),d=id(4),i=id(11),j=id(12),k=id(13);
const init=`
create schema farm_v2_rank;create schema core;
create table core.users(auth_user_id uuid primary key,status text,deleted_at timestamptz);insert into core.users values('${a}','active',null),('${b}','active',null),('${c}','active',null),('${d}','active',null);
create table public.platform_friendships(user_a_id uuid,user_b_id uuid,status text,blocked_by_user_id uuid,updated_at timestamptz,primary key(user_a_id,user_b_id));
create table public.platform_friend_invites(id uuid primary key,sender_id uuid,recipient_id uuid,status text,resolved_at timestamptz);
create table public.farm_v2_player_state(user_id text primary key,warehouse_state jsonb);
create function public.farm_v2_identity_active(uuid) returns bool language sql stable as $$ select exists(select from core.users where auth_user_id=$1 and status='active' and deleted_at is null) $$;
create table farm_v2_rank.social_verified_exclusions(pair_low uuid,pair_high uuid);
create table farm_v2_rank.engagement_control(social_enabled bool,practice_enabled bool,intake_enabled bool,go_live_at timestamptz);insert into farm_v2_rank.engagement_control values(true,false,true,now()-interval '1 day');
create table farm_v2_rank.control(scoring_enabled bool);insert into farm_v2_rank.control values(true);
create table farm_v2_rank.participants(member_id uuid primary key,is_test bool);insert into farm_v2_rank.participants values('${a}',true);
create table farm_v2_rank.rules(board text,kind text,weight int);insert into farm_v2_rank.rules values('social','week',1),('social','season',1);
create table farm_v2_rank.periods(id bigint primary key,kind text,starts_at timestamptz,ends_at timestamptz,finalized_at timestamptz);insert into farm_v2_rank.periods values(1,'week',now()-interval '1 day',now()+interval '1 day',null),(2,'season',now()-interval '1 day',now()+interval '1 day',null);
create table farm_v2_rank.engagement_events(id bigint generated always as identity primary key,actor uuid,peer uuid,board text,kind text,token text,game_day date,occurred_at timestamptz,nominal int,friend_cap int,disposition text default 'pending',credited int default 0,unique(actor,kind,token));
create table farm_v2_rank.score_events(id bigint generated always as identity primary key,board text,source_key text,member_id uuid references farm_v2_rank.participants(member_id),points bigint,occurred_at timestamptz,unique(board,source_key));
create table farm_v2_rank.period_events(period_id bigint,event_id bigint,primary key(period_id,event_id));
`;
(async()=>{const db=new PGlite();try{
await db.exec(init);await db.exec(read('engagement-actual-functions.sql'));await db.exec(read('source-actual-functions.sql'));
const candidate=read('source-producers-closed-candidate.sql');const patch=candidate.slice(candidate.indexOf('CREATE FUNCTION farm_v2_rank.note_new_verified_farm_participant()')).replace(/COMMIT;\s*$/,'');
await db.exec('create role anon;create role authenticated;create role service_role;');await db.exec(patch);
const player=async x=>db.query('insert into public.farm_v2_player_state values($1,$2::jsonb)',[x,'{"workshop":{"pots":[]}}']);
await player(a);await player(b);await player(c);
assert.deepEqual((await db.query('select is_test from farm_v2_rank.participants order by member_id')).rows.map(x=>x.is_test),[true,false,false]);
const invite=async (key,x,y)=>db.query("insert into public.platform_friend_invites values($1,$2,$3,'pending',null)",[key,x,y]);const resolve=async(key,y)=>db.query("select public.platform_friend_resolve_invite($1,$2,'accept')",[y,key]);
await invite(i,a,b);await resolve(i,b);
const rows=await db.query('select kind,nominal from farm_v2_rank.engagement_events order by id');assert.deepEqual(rows.rows,[{kind:'new',nominal:10},{kind:'new',nominal:10}]);
await db.query("delete from public.platform_friendships where user_a_id=$1 and user_b_id=$2",[a,b]);await invite(j,a,b);await resolve(j,b);
assert.equal(Number((await db.query("select count(*) n from farm_v2_rank.engagement_events")).rows[0].n),2);
await invite(k,a,d);await resolve(k,d);assert.equal(Number((await db.query("select count(*) n from farm_v2_rank.engagement_events")).rows[0].n),2);
console.log('PASS actual Core invitation accept: deferred Farm-only event creates first-pair +10 each, re-add and non-Farm friend no event; test classification retained, new verified Farm players only normal');
const drained=await db.query('select * from farm_v2_rank.drain_engagement(500)');assert.deepEqual(drained.rows.map(x=>x.points),[10,10]);assert.equal(Number((await db.query('select count(*) n from farm_v2_rank.period_events')).rows[0].n),4);
console.log('PASS actual original rank drain links both period scores; no synthetic production history');
 // Exercise exact compiled authenticated route + existing SQL source helper with
 // fixture authority/reads (no production identity or external call).
 const runtime=fs.readFileSync(process.argv[2],'utf8');
 const extract=(a,b)=>{let i=runtime.indexOf(a),j=runtime.indexOf(b,i);assert(i>=0&&j>i);return runtime.slice(i,j)};
 let allow=true,paid=999,enabled={1:true},rankCalls=0,handler;
 const fixturePlayer={warehouseState:{},farmerState:{get enabledByLand(){return enabled}},petState:{}};
 const fixtureDb={select:()=>({from:t=>({where:()=>t==='player'?Promise.resolve([fixturePlayer]):{orderBy:async()=>[]}})})};
 const view=new Function('readAuthority','db','farmV2PlayerStateTable','farmV2LandTable','eq','workshopPublicState','settleWorkshopTimedRights','publicPets',extract('async function visitFarmV2Cave(input) {','// src/lib/farm-v2-bonus-sources.ts')+';return visitFarmV2Cave')(
   async()=>{if(!allow)throw Error('FRIEND_AUTHORITY_UNAVAILABLE');return {targetPaidCrystals:paid}},fixtureDb,'player','land',()=>true,()=>({state:{pots:[],decor:[]},lingyun:0}),x=>x,()=>[]);
 const pool={query:(q,args)=>{if(q.includes('farm_v2_note_rank_cave_visit')){rankCalls++;return db.query(q,args)}return Promise.resolve({rows:[{result:{status:'ready'}}]})}};
 new Function('router2','authorizedRoute','visitFarmV2Cave','recurringTasksOpen','pool','countFarmTask',extract('router2.get(\n  "/farm/v2/friends/:targetId/cave",','var commitMountainWorkshop'))({get:(route,h)=>{assert.equal(route,'/farm/v2/friends/:targetId/cave');handler=h}},h=>h,view,()=>true,pool,async()=>({}));
 const visit=async taskVisit=>{let result;await handler({params:{targetId:b},query:taskVisit?{taskVisit}:{}},{locals:{launchToken:'authorized-fixture',authenticatedUserId:a},setHeader(){},json(x){result=x}});return result};
 await visit();assert.equal(rankCalls,0);
 allow=false;await assert.rejects(visit(id(21)),/FRIEND_AUTHORITY_UNAVAILABLE/);assert.equal(rankCalls,0);
 allow=true;paid=998;assert.equal((await visit(id(22))).readOnly,true);assert.equal(rankCalls,1);
 assert.equal(Number((await db.query("select count(*) n from farm_v2_rank.engagement_events where kind='farmer_visit'")).rows[0].n),0);
 paid=999;enabled={1:false};await visit(id(23));assert.equal(Number((await db.query("select count(*) n from farm_v2_rank.engagement_events where kind='farmer_visit'")).rows[0].n),0);
 enabled={1:true};const out=await visit(id(24));assert.equal(out.ownerId,b);assert.equal(out.farmerActive,undefined);await visit(id(25));
 assert.equal(Number((await db.query("select count(*) n from farm_v2_rank.engagement_events where kind='farmer_visit'")).rows[0].n),1);
 assert.equal(Number((await db.query("select count(*) n from farm_v2_rank.engagement_events where kind='active'")).rows[0].n),1);
 const caveScores=await db.query('select * from farm_v2_rank.drain_engagement(500)');assert.deepEqual(caveScores.rows.map(x=>x.points).sort((x,y)=>x-y),[2,10]);
 console.log('PASS compiled cave route + real isolated SQL: explicit authenticated visit only; paid/switch authority, no leaked flag, reverse active +10, farmer +2, dedupe.');
console.log((await db.query("select proname,md5(pg_get_functiondef(oid)) hash from pg_proc where proname in ('note_new_verified_farm_participant','note_farm_friend_accept_deferred') order by proname")).rows);
}finally{await db.close()}})().catch(e=>{console.error(e.message);process.exit(1)});