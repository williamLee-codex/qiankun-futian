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
 console.log("PASS "+(process.env.MANIFEST?"supplied manifest":"explicit disposable synthetic manifest")+" SHA "+hash+"; 664 rows, exact hash mismatch, fake native guard, rollback, replay, no role privilege");
}finally{await d.close();}})().catch(e=>{console.error(e.message,e.where);process.exitCode=1});
