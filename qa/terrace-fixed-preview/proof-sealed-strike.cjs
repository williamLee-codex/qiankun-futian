const {PGlite}=require(process.env.PGP+"/node_modules/@electric-sql/pglite"),fs=require("node:fs"),crypto=require("node:crypto"),assert=require("node:assert/strict");
const get=n=>fs.readFileSync(process.env.D+"/"+n,"utf8");
const build="a".repeat(40);
const soil=[12,14,15,16,22,24,28,32,34,37,38,41],root=[4,4,6,8,12,16,21,24,28,32,36,43],rock=[0,1,1,1,2,4,5,8,14,19,26,36];
const synthetic=JSON.stringify({version:"terrace-664-v1",layers:soil.map((s,i)=>{
 const n=s+root[i]+rock[i], columns=Math.ceil(Math.sqrt(n));
 return {layer:i+1,columns,rows:Math.ceil(n/columns),tiles:Array.from({length:n},(_,slot)=>({
 slot,kind:slot<s?"soil":slot<s+root[i]?"root":"rock",row:Math.floor(slot/columns),col:slot%columns,waterEdge:slot<columns
 }))};
})})+"\n";
const raw=process.env.MANIFEST ? fs.readFileSync(process.env.MANIFEST,"utf8") : synthetic;
const hash=crypto.createHash("sha256").update(raw).digest("hex");
(async()=>{ const d=new PGlite();try{
 await d.exec("create role farm_v2_runtime; create role farm_terrace_664_preview; create role anon; create role authenticated;");
 const localDB=(await d.query('select current_database() as n')).rows[0].n;
 assert.match(localDB,/^[a-z0-9]+$/);
 const guard=(s)=>s.replace("current_database()<>'neondb'","current_database()<>'"+localDB+"'");
 const fixture=(s)=>guard(s).replace(/ OR \(SELECT count\(\*\) FROM pg_catalog.pg_settings[\s\S]*?\)<>2/,'');
 await d.exec("set neon.project_id='cool-heart-51218275'; set neon.branch_id='br-billowing-star-bi0jjh9p'");
 await assert.rejects(d.exec(guard(get("setup.sql"))),/TARGET_UNVERIFIED/);
 await d.exec(fixture(get("setup.sql")));
 await d.query("insert into farm_v2_terrace_template_preview.manifest_approval(manifest_sha256,build_sha) values($1,$2)",[hash,build]);
 const open=async data=>{await d.exec("begin");await d.query("select set_config('farm_v2.preview_terrain_manifest',$1,true),set_config('farm_v2.preview_terrain_build_sha',$2,true),set_config('farm_v2.preview_terrain_console',$3,true)",[data,build,"cool-heart-51218275/br-billowing-star-bi0jjh9p/neondb"]);};
 await open(raw);await assert.rejects(d.exec(guard(get("import.sql"))),/TARGET_UNVERIFIED/);await d.exec("rollback");
 await open(raw+" ");await assert.rejects(d.exec(fixture(get("import.sql"))),/NOT_APPROVED/);await d.exec("rollback");
 await open(raw);await d.exec(fixture(get("import.sql")));
 assert.deepEqual((await d.query("select count(*)::int as n,min(slot) as first,max(slot) as last from farm_v2_terrace_template_preview.manifest_tile")).rows[0],{n:664,first:0,last:119});
 await d.exec("rollback");assert.equal((await d.query("select count(*)::int as n from farm_v2_terrace_template_preview.manifest_tile")).rows[0].n,0);
 await open(raw);await d.exec(fixture(get("import.sql")));await d.exec("commit");
 await open(raw);await assert.rejects(d.exec(fixture(get("import.sql"))),/NOT_APPROVED/);await d.exec("rollback");
 assert.equal((await d.query("select has_table_privilege('farm_terrace_664_preview','farm_v2_terrace_template_preview.manifest_tile','SELECT,INSERT') as grant")).rows[0].grant,false);
 for(const file of ["terrace-grid-read-v1-up.sql","terrace-team-seats-v1-up.sql","terrace-live-counters-v1-up.sql","terrace-private-tap-lock-v1-up.sql","terrace-grid-seat-authority-v1-up.sql"]) await d.exec(fs.readFileSync(process.env.BASE+"/"+file,"utf8"));
 await d.exec(fixture(get("read-direct-grid-v1.sql")));
 const actor="27c600af-0d47-402f-bcb8-ad34679a2acc", team="b2000000-0000-4000-8000-000000000001", aud="verified-synthetic-test";
 await d.exec("alter role farm_terrace_664_preview login");
 await d.exec(fixture(get("preview-bound-grid-gateway-v1.sql")));
 await d.exec(fs.readFileSync(process.env.GAME,"utf8"));
 await d.query("insert into farm_v2_terrace_template_preview.gateway_binding_v1(audience,build_sha,actor_id) values($1,$2,$3)",[aud,build,actor]);
 const begin=async()=>{await d.exec("begin");await d.query("select set_config('farm_v2.preview_publisher_team',$1,true),set_config('farm_v2.preview_publisher_build',$2,true),set_config('farm_v2.preview_publisher_audience',$3,true),set_config('farm_v2.preview_terrain_console','cool-heart-51218275/br-billowing-star-bi0jjh9p/neondb',true)",[team,build,aud]);};
 const hp=async()=> (await d.query("select count(*)::int n, coalesce(sum(barrier),0)::int hp from farm_v2_terrace.live_tiles_v1")).rows[0];
 const script=get("publish-test-team.sql");
 await begin();await assert.rejects(d.exec(guard(script)),/TARGET_UNVERIFIED/);await d.exec("rollback");
 await begin();await assert.rejects(d.exec(fixture(script)),/FARM_LAUNCH_REQUIRED/);await d.exec("rollback");
 await d.query("insert into public.farm_v2_player_state(user_id,first_farm_entered_at,access_state,warehouse_state,mission_state,pet_state,farmer_state) values($1,now(),'{}','{}','{}','{}','{}')",[actor]);
 await d.query("insert into public.farm_v2_land(user_id,land_id,lifecycle,access_active) select $1,i,'EMPTY',false from generate_series(1,6) i",[actor]);
 await begin();await d.exec(fixture(script));assert.deepEqual(await hp(),{n:664,hp:142860});await d.exec("rollback");assert.deepEqual(await hp(),{n:0,hp:0});
 await begin();await d.exec(fixture(script));await d.exec("commit");
 await begin();await assert.rejects(d.exec(fixture(script)),/WOULD_OVERWRITE/);await d.exec("rollback");
 const got=(await d.query("select farm_v2_terrace_template_preview.read_direct_grid_v1($1,$2) result",[actor,build])).rows[0].result;
 const {parseTerraceSnapshot}=await import(require("node:url").pathToFileURL(process.env.PARSER).href);
 const parsed=parseTerraceSnapshot(got);
 assert.deepEqual(parsed.quota,{stampRemaining:3,assistRemaining:3,remaining:6});
 assert.equal(parsed.layers[0].remaining,2440);assert.equal(parsed.slots.length,16);
 assert.equal((await d.query("select enabled from farm_v2_terrace_template_preview.gateway_binding_v1")).rows[0].enabled,false);
 for(const file of ["terrace-mutation-receipts-v1-up.sql","terrace-personal-score-receipts-v1-up.sql","terrace-clock-safe-tap-v1-up.sql"]) await d.exec(fs.readFileSync(process.env.BASE+"/"+file,"utf8"));
 await d.exec("set farm_v2.local_exact_base_fixture='1'");
 await d.exec(get("sealed-strike-fixture.sql"));
 await d.query("insert into terrace_sealed_strike_fixture.draws values($1,212,8000,2)",[actor]);
 const doTap=async(k,slot,auto=false,fail=false)=>(await d.query("select terrace_sealed_strike_fixture.strike($1,$2,$3,(select week from farm_v2_terrace.week_clock_v1(now())),$4::smallint,$5,$6) as r",[actor,k,team,slot,auto,fail])).rows[0].r;
 const runState=async()=> (await d.query(`select (select sum(barrier) from farm_v2_terrace.live_tiles_v1)::int hp,
 (select count(*) from farm_v2_terrace.mutation_receipts_v1)::int receipts,
 (select count(*) from farm_v2_terrace.personal_score_receipts_v1)::int personal_receipts,
 (select marks from farm_v2_terrace.live_actor_team_scores_v1)::int marks,
 (select effective_base_breaks from farm_v2_terrace.live_actor_team_scores_v1)::int score,
 (select harmony from farm_v2_terrace.live_team_scores_v1)::int harmony`)).rows[0];
 const min=await doTap("min",0); assert.equal(min.damage,115);assert.equal(min.barrier_left,5);assert.equal(min.marks,2);
 await d.query("update terrace_sealed_strike_fixture.draws set wave_basis_points=10000,mark_result=4 where actor=$1",[actor]);
 const mid=await doTap("mid",1); assert.equal(mid.damage,136);assert.equal(mid.barrier_left,114);assert.equal(mid.marks,4);
 await d.query("update terrace_sealed_strike_fixture.draws set wave_basis_points=12000,mark_result=5 where actor=$1",[actor]);
 assert.deepEqual(await doTap("mid",1),mid);
 const pre=await runState();await assert.rejects(doTap("high",null,true,true),/FIXTURE_ROUTE_AFTER_RECEIPT/);
 assert.deepEqual(await runState(),pre);
 const high=await doTap("high",null,true);assert.equal(high.slot,5);assert.equal(high.damage,157);assert.equal(high.kind,"auto");assert.equal(high.marks,5);
 const assist=await doTap("assist",2);assert.equal(assist.damage,120);assert.equal(assist.marks,0);assert.equal(assist.kind,"assist");
 assert.deepEqual(await runState(),{hp:142332,receipts:4,personal_receipts:3,marks:11,score:408,harmony:528});
 const {registerHooks}=require("node:module");
 registerHooks({resolve(spec,ctx,next){return spec.startsWith(".")&&!/\.[a-z]+$/i.test(spec)?next(spec+".ts",ctx):next(spec,ctx);}});
 const {createFarmTerraceGridWrite}=await import(require("node:url").pathToFileURL(process.env.WRITE_ROUTE).href);
 const r={locals:{authenticatedUserId:actor,authenticatedAppId:"qiankun-futian"},setHeader(){},status(n){this.code=n;return this;},json(v){this.body=v;return this;}};
 await createFarmTerraceGridWrite("tap",()=>true,cmd=>doTap(cmd.requestId,cmd.parameters.slot,cmd.parameters.auto))(
 {query:{},body:{requestId:"high",scope:{teamId:team,week:got.week,layer:1},slot:null,auto:true},header:()=>"high"},r,()=>{});
 assert.deepEqual(r.body,high);
 console.log("PASS exact sealed receipt vertical: damage 115/136/157, auto slot 5, marks 11, personal 408, harmony 528, rollback/replay, unchanged write HTTP validator");
}finally{await d.close();}})().catch(e=>{console.error(e.message,e.where);process.exitCode=1});