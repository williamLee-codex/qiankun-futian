const assert=require("node:assert/strict");
const fs=require("node:fs"), path=require("node:path");
const {execFileSync}=require("node:child_process");
const pg=require(require.resolve("pg",{paths:[process.env.MODS??"."]}));
const pgPort=Number(process.env.CORE_FENCE_STAGE_PORT);
assert.ok(pgPort>=56000&&pgPort<=56999 && process.env.CORE_FENCE_FIXTURE==="disposable-loopback");
const coreRepo=process.env.CORE_FENCE_SOURCE;
const ref="0b617d2e";
const source=n=>execFileSync("git",["-C",coreRepo,"show",ref+":supabase/migrations/"+n],{encoding:"utf8"});
const DATABASE="farm_core_friend_fence_stage";
const opts={host:"127.0.0.1",port:pgPort,user:"postgres",ssl:false,statement_timeout:5000};
const admin=new pg.Pool({...opts,database:"postgres"});
const pool=new pg.Pool({...opts,database:DATABASE,max:8});
const id=i=>"00000000-0000-4000-8000-"+String(i).padStart(12,"0");
const day=()=>Math.floor((Date.now()+10800000)/86400000)*86400000-10800000;
const fence=fs.readFileSync(path.join(__dirname,"fence.sql"),"utf8");
const scope=() => pool.query("select host(inet_server_addr()) host,current_database() db");
const fn="select farm_core_friend_fence_stage.begin_child($1,$2,$3,$4,$5,$6,$7,$8) as authorization";
const params=(actor,friend,kind,serial)=>[actor,friend,id(serial),id(serial+1),
  "farm-"+kind.toLowerCase()+"-all:"+day()+":"+id(serial+2),kind,id(9999),day()];
const nativeEnd=(p,query)=>query("select public.farm_v2_end_friend_operation($1,$2,$3,$4)",p.slice(0,4));
const drop=(actor,target,query=pool.query.bind(pool))=>query("DELETE FROM public.platform_friendships WHERE user_a_id=least($1::uuid,$2::uuid) AND user_b_id=greatest($1::uuid,$2::uuid)",[actor,target]);
async function stage(p,client){
  await client.query("SET LOCAL ROLE farm_core_friend_fence_stage_writer");
  return client.query(fn,p);
}
async function transaction(work){
  const c=await pool.connect();
  try{await c.query("BEGIN");const value=await work(c);await c.query("COMMIT");return value;}
  catch(e){await c.query("ROLLBACK");throw e;}finally{c.release();}
}
const claim=p=>transaction(c=>stage(p,c));
async function seed(actor,members) {
  for(const u of [actor,...members]){
    await pool.query("INSERT INTO auth.users VALUES($1,null,null)",[u]);
    await pool.query("INSERT INTO core.users VALUES($1,$1,'active',null)",[u]);
  }
  for(const m of members)await pool.query("INSERT INTO public.platform_friendships(user_a_id,user_b_id) VALUES(least($1::uuid,$2::uuid),greatest($1::uuid,$2::uuid))",[actor,m]);
}
const busy={code:"55P03",message:"FARM_BATCH_MEMBERSHIP_BUSY"};

(async()=>{
  await admin.query("CREATE DATABASE "+DATABASE);
  assert.deepEqual((await scope()).rows[0],{host:"127.0.0.1",db:DATABASE});
  // Only prerequisite fixture shapes; the protected Core authority functions,
  // paid permits, revocation and friend triggers below are unedited 0b617d2e.
  await pool.query(`
    CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;
    CREATE SCHEMA auth; CREATE SCHEMA core;
    CREATE TABLE auth.users(id uuid PRIMARY KEY,banned_until timestamptz,deleted_at timestamptz);
    CREATE TABLE core.users(id uuid PRIMARY KEY,auth_user_id uuid NOT NULL UNIQUE REFERENCES auth.users(id),status text NOT NULL,deleted_at timestamptz);
    CREATE TABLE core.wallets(id uuid PRIMARY KEY,user_id uuid REFERENCES core.users(id));
    CREATE TABLE core.wallet_ledgers(id uuid PRIMARY KEY,wallet_id uuid,entry_type text,currency_type text,amount int);
    CREATE TABLE public.launch_tokens(user_id uuid,app_id text,revoked_at timestamptz);
    CREATE TABLE public.farm_v2_sessions(user_id uuid,revoked_at timestamptz);
  `);
  const relationship=source("0022_create_platform_friends_and_farm_assists.sql")
    .match(/CREATE TABLE IF NOT EXISTS public\.platform_friendships \([\s\S]+?\n\);/)[0];
  await pool.query(relationship);
  for(const migration of ["0125_farm_v2_paid_auth_identity.sql","0126_farm_v2_account_revocation.sql",
    "0127_farm_v2_paid_operation_authority.sql","0131_farm_v2_friend_operation_barrier.sql"])
    await pool.query(source(migration));
  await assert.rejects(transaction(c=>c.query(fence)),/STAGING_ONLY/);
  await pool.query("SET farm_v2.friend_core_fence_stage_install='isolated';"+fence);
  const abc=Array.from({length:31},(_,i)=>id(100+i));
  const def=Array.from({length:50},(_,i)=>id(300+i));
  const actor=id(1), other=id(2);
  await seed(actor,abc);
  await seed(other,def);
  await pool.query("DELETE FROM core.users WHERE auth_user_id=$1",[abc[5]]);
  const a=params(actor,abc[0],"ASSIST",600), b=params(other,def[0],"BORROW",700);
  await assert.rejects(transaction(async c=>{
    await c.query("SET LOCAL ROLE anon");return c.query(fn,a);
  }),/permission denied/);
  await assert.rejects(claim(a.map((v,i)=>i===7?v-86400000:v)),/FARM_DAY_ROLLED/);
  await assert.rejects(transaction(async c=>{
    await c.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");return stage(a,c);
  }),busy);
  // Hold uncommitted authorized child: unrelated witness mutation neither waits
  // for a network call nor passes through the old actor/target-only predicate.
  const first=await pool.connect();
  try {
    await first.query("BEGIN");
    assert.equal((await stage(a,first)).rows[0].authorization.operationId,a[2]);
    await assert.rejects(drop(actor,abc[1]),busy);
    await assert.rejects(pool.query("UPDATE core.users SET status='disabled' WHERE auth_user_id=$1",[abc[2]]),busy);
    await first.query("COMMIT");
  } finally {await first.query("ROLLBACK");first.release();}
  await assert.rejects(claim(params(actor,abc[0],"ASSIST",640)),busy);
  await drop(actor,abc[30]); // non-witness, does not take count below 30
  await assert.rejects(drop(actor,abc[1]),busy);
  await assert.rejects(pool.query("UPDATE core.users SET status='disabled' WHERE auth_user_id=$1",[abc[2]]),busy);
  await assert.rejects(pool.query("UPDATE auth.users SET banned_until=now()+interval '1 hour' WHERE id=$1",[abc[3]]),busy);
  await assert.rejects(pool.query("INSERT INTO core.users VALUES($1,$1,'disabled',null)",[abc[5]]),busy);
  await assert.rejects(claim(a.map((v,i)=>i===6?id(9998):v)),/AUTHORIZATION_CONFLICT/);
  await pool.query("UPDATE public.farm_v2_friend_operations SET created_at=now()-interval '2 days' WHERE id=$1",[a[2]]);
  await assert.rejects(drop(actor,abc[1]),busy); // age alone cannot release an OPEN permit
  await pool.query("select public.farm_v2_end_paid_operation($1,$2)",[a[0],a[2]]);
  await assert.rejects(drop(actor,abc[1]),busy); // one half is not settled
  await pool.query("select public.farm_v2_end_paid_operation($1,$2)",[a[1],a[3]]);
  assert.equal((await drop(actor,abc[1])).rowCount,1);
  await assert.rejects(claim(params(actor,abc[0],"ASSIST",610)),/FRIEND_BATCH_LOCKED/); // 29
  // Ordinary 0131 operation on the same pair still has only its original pair fence.
  const solo=params(actor,abc[0],"ASSIST",620);
  await pool.query("select public.farm_v2_begin_friend_operation($1,$2,$3,$4,$5,$6)",solo.slice(0,6));
  await assert.rejects(drop(actor,abc[0]),{code:"55P03",message:"FARM_FRIEND_OPERATION_IN_PROGRESS"});
  assert.equal((await drop(actor,abc[4])).rowCount,1);
  await nativeEnd(solo,pool.query.bind(pool));
  // At BORROW 50, even disabling a non-target relationship member must wait
  // until the current verified child settles. After that no further claim at 49.
  const removing=await pool.connect();
  try {
    await removing.query("BEGIN");
    assert.equal((await drop(other,def[2],removing.query.bind(removing))).rowCount,1);
    await assert.rejects(claim(b),busy);
    await removing.query("ROLLBACK");
  } finally {await removing.query("ROLLBACK");removing.release();}
  assert.equal((await claim(b)).rows[0].authorization.targetOperationId,b[3]);
  await assert.rejects(pool.query("UPDATE core.users SET status='disabled' WHERE auth_user_id=$1",[def[1]]),busy);
  await transaction(async c=>{
    await c.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
    await assert.rejects(drop(other,def[2],c.query.bind(c)),busy);
    await c.query("ROLLBACK");
  });
  await nativeEnd(b,pool.query.bind(pool));
  await pool.query("UPDATE core.users SET status='disabled' WHERE auth_user_id=$1",[def[1]]);
  await assert.rejects(claim(params(other,def[0],"BORROW",710)),/FRIEND_BATCH_LOCKED/); // 49
  const publicState=await pool.query("select count(*) as n from public.farm_v2_friend_operations where state='OPEN'");
  assert.equal(publicState.rows[0].n,"0");
  console.log("PASS native Core 0125–0127/0131: 29/30, 49/50, unrelated edge/identity contention, no deadlock, stale open fencing, two-part settlement and unchanged ordinary pair scope.");
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(async()=>{await pool.end();await admin.end();});
