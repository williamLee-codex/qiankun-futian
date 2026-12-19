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
 const actor="27c600af-0d47-402f-bcb8-ad34679a2acc", other="a1000000-0000-4000-8000-000000000002", team="b2000000-0000-4000-8000-000000000001";
 const {week,weekly_closed}=(await d.query("select week::text,weekly_closed from farm_v2_terrace.week_clock_v1(now())")).rows[0];
 assert.equal(weekly_closed,false,"run outside Taipei rest window");
 await d.query("insert into farm_v2_terrace.weeks_v1 values($1)",[week]);
 await d.query("insert into farm_v2_terrace.team_weeks_v1 values($1,$2)",[week,team]);
 const read=async(a,b)=> (await d.query("select farm_v2_terrace_template_preview.read_direct_grid_v1($1,$2) result",[a,b])).rows[0].result;
 assert.deepEqual(await read(actor,build),{status:"not_member"});
 await d.query("insert into farm_v2_terrace.team_seats_v1(week,team_id,seat_no,occupant_id,occupant_team_lane,seated_at,is_selected) values($1,$2,1,$3,1,now()-interval '1 day',true)",[week,team,actor]);
 assert.deepEqual(await read(actor,build),{status:"not_published"});
 const snapshot={slots:Array.from({length:16},()=>({})),quota:{stamp_remaining:2,assist_remaining:0,remaining:2,privateReceipt:"must-not-leak"},marks:4,breaks:44,harmony:44,secretContext:{token:"must-not-leak"},gonggong:{barrier:0,marks:0},effects:[],bag:{},seats:[],events:[]};
 await d.query("insert into farm_v2_terrace.grid_read_model_v1(actor_id,team_id,week,layer,snapshot) values($1,$2,$3,1,$4)",[actor,team,week,snapshot]);
 assert.deepEqual(await read(actor,build),{status:"layout_unavailable"});
 await d.query("insert into farm_v2_terrace.live_layers_v1(week,team_id,layer_no) select $1,$2,i from generate_series(1,12) i",[week,team]);
 await d.query("insert into farm_v2_terrace.live_tiles_v1 select l.week,l.team_id,m.layer,l.slot_count,m.slot,m.material,case m.material when 'soil' then 120 when 'root' then 250 else 400 end from farm_v2_terrace_template_preview.manifest_tile m join farm_v2_terrace.live_layers_v1 l on l.layer_no=m.layer where l.week=$1 and l.team_id=$2",[week,team]);
 await d.query("insert into farm_v2_terrace.live_tile_geometry_v1 select l.week,l.team_id,m.layer,m.slot,m.grid_row,m.grid_col,m.water_edge from farm_v2_terrace_template_preview.manifest_tile m join farm_v2_terrace.live_layers_v1 l on l.layer_no=m.layer where l.week=$1 and l.team_id=$2",[week,team]);
 const initial=await read(actor,build); assert.deepEqual(initial.layers[0],{layer:1,remaining:2440,cleared:false});
 await d.query("update farm_v2_terrace.live_tiles_v1 set barrier=17 where week=$1 and team_id=$2 and layer_no=1 and slot=0",[week,team]);
 await d.exec("begin read only");
 const got=await read(actor,build);
 assert.equal(got.status,"ok");assert.equal(got.teamId,team);assert.equal(got.week,week);assert.equal(got.layers.length,12);
 assert.equal(got.slots.length,16);assert.equal(got.slots[0].slot,0);assert.equal(got.slots[0].barrier,17);
 const {parseTerraceSnapshot}=await import(require("node:url").pathToFileURL(process.env.PARSER).href);
 const parsed=parseTerraceSnapshot(got); assert.equal(parsed.layers[0].remaining,2440-initial.slots[0].barrier+17);
 assert.equal(parsed.slots[0].barrier,17); assert.equal(got.layers[0].remaining,2440-initial.slots[0].barrier+17); assert.equal(got.layers[0].cleared,false);
 assert.equal(got.marks,4);assert.deepEqual(await read(other,build),{status:"not_member"});
 assert.deepEqual(await read(actor,"b".repeat(40)),{status:"preview_unavailable"});
 assert.equal(JSON.stringify(got).includes("must-not-leak"),false);
 assert.deepEqual(Object.keys(got.slots[0]).sort(),["barrier","cleared","col","material","row","slot"]);
 const route=await (async()=>{
  require("node:module").registerHooks({resolve(spec,ctx,next){
   if(spec.startsWith(".")&&!/\.[a-z]+$/i.test(spec)) return next(spec+".ts",ctx);
   return next(spec,ctx);
  }});
  return import(require("node:url").pathToFileURL(process.env.ROUTE).href);
 })();
 const res={locals:{authenticatedUserId:actor,authenticatedAppId:"qiankun-futian"},setHeader(){},status(n){this.code=n;return this;},json(v){this.body=v;return this;}};
 await route.createFarmTerraceGridRead(()=>true,async q=>({rows:[q.includes("AS ready")?{ready:true}:{result:got}]}))({query:{}},res,()=>{});
 assert.deepEqual(res.body,got);
 await d.exec("rollback");
 await d.exec("alter role farm_terrace_664_preview login");
 await d.exec(fixture(get("preview-bound-grid-gateway-v1.sql")));
 await d.query("insert into farm_v2_terrace_template_preview.gateway_binding_v1(enabled,audience,build_sha,actor_id) values(true,'verified-test-audience',$1,$2)",[build,actor]);
 await d.exec("set session authorization farm_terrace_664_preview");
 const gw=async(a,au,bu)=>(await d.query("select farm_v2_terrace_template_preview.read_bound_direct_grid_v1($1,$2,$3) result",[a,au,bu])).rows[0].result;
 assert.deepEqual(await gw(actor,"verified-test-audience",build),got);
 assert.deepEqual(await gw(other,"verified-test-audience",build),{status:"preview_unavailable"});
 assert.deepEqual(await gw(actor,"wrong-audience",build),{status:"preview_unavailable"});
 assert.deepEqual(await gw(actor,"verified-test-audience","f".repeat(40)),{status:"preview_unavailable"});
 await assert.rejects(d.query("select * from farm_v2_terrace_template_preview.manifest_tile"),/permission denied/);
 await d.exec("reset session authorization");
 // Dedicated read role was proven above; test geometry corruption separately
 // in proof-direct-grid.cjs under owner because PGlite keeps effective role.
 console.log("PASS exact sealed modern grid: authority-only seat, current HP, missing and mismatched layout, revoked role, no write path");
}finally{await d.close();}})().catch(e=>{console.error(e.message,e.where);process.exitCode=1});