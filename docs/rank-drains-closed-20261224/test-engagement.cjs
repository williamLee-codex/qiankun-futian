const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{PGlite}=require(process.env.PGLITE_PATH || '@electric-sql/pglite');
const read=p=>fs.readFileSync(path.join(__dirname,p),'utf8');
const a='00000000-0000-4000-a000-000000000001',b='00000000-0000-4000-a000-000000000002';
const init=`
create schema farm_v2_rank;create schema farm_v2_friend_batch_release;
create table public.platform_friendships(user_a_id uuid,user_b_id uuid,status text,blocked_by_user_id uuid);
insert into public.platform_friendships values('${a}','${b}','active',null);
create table public.farm_v2_player_state(user_id text primary key,warehouse_state jsonb);
insert into public.farm_v2_player_state values('${a}','{"workshop":{"pots":[]}}'),('${b}','{"workshop":{"pots":[]}}');
create table farm_v2_rank.social_verified_exclusions(pair_low uuid,pair_high uuid);
create table farm_v2_rank.engagement_control(social_enabled bool,practice_enabled bool,intake_enabled bool,go_live_at timestamptz);insert into farm_v2_rank.engagement_control values(true,false,true,now()-interval '1 day');
create table farm_v2_rank.control(scoring_enabled bool);insert into farm_v2_rank.control values(true);
create table farm_v2_rank.participants(member_id uuid primary key,is_test bool);insert into farm_v2_rank.participants values('${a}',false),('${b}',false);
create table farm_v2_rank.rules(board text,kind text,weight int);insert into farm_v2_rank.rules values('social','week',1),('social','season',1);
create table farm_v2_rank.periods(id bigint primary key,kind text,starts_at timestamptz,ends_at timestamptz,finalized_at timestamptz);insert into farm_v2_rank.periods values(1,'week',now()-interval '1 day',now()+interval '1 day',null),(2,'season',now()-interval '1 day',now()+interval '1 day',null);
create table farm_v2_rank.engagement_events(id bigint generated always as identity primary key,actor uuid,peer uuid,board text,kind text,token text,game_day date,occurred_at timestamptz,nominal int,friend_cap int,disposition text default 'pending',credited int default 0,unique(actor,kind,token));
create table farm_v2_rank.score_events(id bigint generated always as identity primary key,board text,source_key text,member_id uuid references farm_v2_rank.participants(member_id),points bigint,occurred_at timestamptz,unique(board,source_key));
create table farm_v2_rank.period_events(period_id bigint,event_id bigint,primary key(period_id,event_id));
create table public.farm_v2_mutation(request_id text primary key,user_id text,action text,response jsonb,transaction_state text);
create table farm_v2_friend_batch_release.verified_holds(actor uuid,target uuid,child_request text,kind text,day_start bigint,verified_at_ms bigint,expires_at_ms bigint);
`;
async function count(db,t){return Number((await db.query('select count(*) n from '+t)).rows[0].n)}
async function hold(db,id,kind){await db.query("insert into farm_v2_friend_batch_release.verified_holds select $1::uuid,$2::uuid,$3,$4,((floor(extract(epoch from clock_timestamp())*1000)::bigint+10800000)/86400000)*86400000-10800000,floor(extract(epoch from clock_timestamp())*1000)::bigint-1000,floor(extract(epoch from clock_timestamp())*1000)::bigint+600000",[a,b,id,kind])}
async function receipt(db,id,kind,successful=true,selector='AUTO'){await db.query('insert into public.farm_v2_mutation values($1,$2,$3,$4::jsonb,$5)',[id,a,'FRIEND:'+kind+':'+b+':'+selector,JSON.stringify({successful,oneClick:selector==='AUTO',landIds:successful?[2,3]:[]}), 'COMPLETED'])}
(async()=>{const db=new PGlite();try{await db.exec(init);await db.exec(read('engagement-actual-functions.sql'));await db.exec("create trigger rank_friend_mutation after insert or update of transaction_state on public.farm_v2_mutation for each row execute function farm_v2_rank.engagement_friend_mutation()");
await hold(db,'farm-borrow-all:baseline','BORROW');await receipt(db,'farm-borrow-all:baseline','BORROW');assert.equal(await count(db,'farm_v2_rank.engagement_events'),0);console.log('RED: original real trigger ignores held AUTO receipt');
await db.exec(read('engagement-friend-after.sql'));
await receipt(db,'farm-borrow-all:nohold','BORROW');assert.equal(await count(db,'farm_v2_rank.engagement_events'),0);
await hold(db,'farm-borrow-all:skip','BORROW');await receipt(db,'farm-borrow-all:skip','BORROW',false);assert.equal(await count(db,'farm_v2_rank.engagement_events'),0);
await db.exec('begin');await hold(db,'farm-borrow-all:rollback','BORROW');await receipt(db,'farm-borrow-all:rollback','BORROW');assert.equal(await count(db,'farm_v2_rank.engagement_events'),2);await db.exec('rollback');assert.equal(await count(db,'farm_v2_rank.engagement_events'),0);
await hold(db,'farm-borrow-all:ok','BORROW');await receipt(db,'farm-borrow-all:ok','BORROW');await hold(db,'farm-borrow-all:replay','BORROW');await receipt(db,'farm-borrow-all:replay','BORROW');assert.equal(await count(db,'farm_v2_rank.engagement_events'),2);
await hold(db,'farm-assist-all:ok','ASSIST');await receipt(db,'farm-assist-all:ok','ASSIST');assert.equal(await count(db,'farm_v2_rank.engagement_events'),3);
const first=await db.query('select * from farm_v2_rank.drain_engagement(500)');assert.deepEqual(first.rows.map(x=>x.points).sort((x,y)=>x-y),[1,1,10]);assert.equal(await count(db,'farm_v2_rank.score_events'),3);assert.equal(await count(db,'farm_v2_rank.period_events'),6);
const again=await db.query('select * from farm_v2_rank.drain_engagement(500)');assert.equal(again.rows.length,0);console.log('GREEN: real trigger+queue+drain+record_score, held borrow/assist 1+1, reverse active10, two period links each; no hold, skipped, duplicate same-day and rollback rejected, no repeated score'); console.log((await db.query("select md5(pg_get_functiondef('farm_v2_rank.engagement_friend_mutation()'::regprocedure)) hash")).rows); 
}finally{await db.close()}})().catch(e=>{console.error(e.message);process.exit(1)});