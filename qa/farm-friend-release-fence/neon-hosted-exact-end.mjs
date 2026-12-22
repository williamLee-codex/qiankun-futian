import {createHash,createPublicKey} from "node:crypto";
import {createRequire} from "node:module";
import fs from "node:fs";
import {recoverProductionFriendPair} from "../../artifacts/api-server/src/lib/farm-friend-release-exact-end.mjs";

const host="ep-round-mouse-bihg7t2g.c-5.ap-southeast-1.aws.neon.tech";
const roles={core:"farm_v2_friend_release_core_operator",farm:"farm_v2_friend_release_farm_operator"};
const marker="b0ea5fb5-8350-47f8-bb40-70eefc9ed540";
const exactIds={core:"dpl_B3xFcAiv1anD5rLNiRbrxaZPTxch",farm:"dpl_5HehXnk6GSbMdhNk1UYMvgk5KBbY"};
const actor="14e56410-4e44-4330-955d-cdc4aacff01e";
const coreSha="a582c801f33406defe37f70c42775e094e49cd71";
const farmSha="781b761d52fd6f616feef1eeb2972d732862dee5";
const keys=["actorId","targetId","parentId","requestId","kind","dayStart","operationId","targetOperationId"];
const acl={
 core:["public.farm_v2_end_friend_batch_release_child(uuid,uuid,uuid,text,text,bigint,uuid,uuid)",
  "public.farm_v2_read_exact_friend_batch_begin_recovery(uuid)"],
 farm:["farm_v2_friend_batch_release.fence_for_exact_end(uuid)",
  "farm_v2_friend_batch_release.record_exact_end(uuid,uuid,text)",
  "farm_v2_friend_batch_release.fence_lost_begin(uuid,uuid,uuid,text,text,bigint,uuid,uuid,text,bigint)",
  "farm_v2_friend_batch_release.record_lost_begin_end(uuid,uuid,text)"],
};
const sql={
 farmFence:"select farm_v2_friend_batch_release.fence_for_exact_end($1) as disposition",
 coreEscrow:"select public.farm_v2_read_exact_friend_batch_begin_recovery($1) as escrow",
 lostFence:"select farm_v2_friend_batch_release.fence_lost_begin($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) as fenced",
 coreEnd:"select public.farm_v2_end_friend_batch_release_child($1,$2,$3,$4,$5,$6,$7,$8) as ack",
 farmEnd:"select farm_v2_friend_batch_release.record_exact_end($1,$2,$3) as recorded",
 lostEnd:"select farm_v2_friend_batch_release.record_lost_begin_end($1,$2,$3) as recorded",
};
const id=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/, short=/^[A-Za-z0-9._:-]{1,120}$/;
const hash=/^[a-f0-9]{64}$/;
const qaSignerFingerprint="040ca7584e49adaed858e73d853731847d38ac2a92a4d3b3bf485b9582a8bcaf";
const fail=()=>{throw Error("FARM_HOSTED_QA_REFUSED")};
const same=(x,y)=>x&&keys.every(k=>x[k]===y[k]);
const ordered=(x)=>keys.map(k=>x[k]);
const eq=(a,b)=>a.length===b.length&&a.every((x,i)=>x===b[i]);
const day=(t)=>Math.floor((t+10800000)/86400000)*86400000-10800000;

function plan(input){
 const pins=input?.pins;
 if(input?.purpose!=="hosted-friend-qa-exact-end"||input.marker!==marker||!short.test(input.approvalRef??"")||
    !short.test(input.caseId??"")||!short.test(input.operator??"")||input.actorId!==actor||
    pins?.keyId!==qaSignerFingerprint||pins.coreDeployment!==exactIds.core||pins.farmDeployment!==exactIds.farm||
    pins.coreSource!==coreSha||pins.farmSource!==farmSha||
    !Array.isArray(input.approvedTargets)||input.approvedTargets.length!==50||
    input.approvedTargets.some(x=>!id.test(x)||x===input.actorId)||new Set(input.approvedTargets).size!==50)fail();
 // The existing native-hold disposition has already passed Farm signature
 // verification. Only recovery of a hold never saved by Farm needs this key.
 if(input.publicKeySpkiBase64===undefined||input.publicKeySpkiBase64==="")return null;
 if(typeof input.publicKeySpkiBase64!=="string"||!/^MCowBQYDK2VwAyEA[A-Za-z0-9+/]{43}=$/.test(input.publicKeySpkiBase64))fail();
 const encoded=Buffer.from(input.publicKeySpkiBase64,"base64");
 if(encoded.length!==44||encoded.toString("base64")!==input.publicKeySpkiBase64)fail();
 const publicKey=createPublicKey({key:encoded,format:"der",type:"spki"});
 if(publicKey.asymmetricKeyType!=="ed25519"||createHash("sha256").update(publicKey.export({format:"der",type:"spki"})).digest("hex")!==pins.keyId)fail();
 return publicKey;
}
function verifyEntry(x,scope,publicKey){
 if(x?.expected==="LOST_BEGIN_NO_WRITE"&&!publicKey)fail();
 if(!x||x.actorId!==scope.actorId||!scope.approvedTargets.includes(x.targetId)||
    ![x.operationId,x.targetOperationId,x.parentId].every(t=>id.test(t??""))||x.operationId===x.targetOperationId||
    !Number.isSafeInteger(x.dayStart)||x.dayStart!==day(Date.now())||
    !["ASSIST","BORROW"].includes(x.kind)||!["COMMITTED","NO_WRITE","LOST_BEGIN_NO_WRITE"].includes(x.expected)||
    !short.test(x.evidenceRef??""))fail();
 const h=createHash("sha256").update(JSON.stringify(["farm.v2."+x.kind.toLowerCase()+".all.v1",x.actorId,x.parentId,x.targetId])).digest("hex");
 const child=[h.slice(0,8),h.slice(8,12),"4"+h.slice(13,16),"8"+h.slice(17,20),h.slice(20,32)].join("-");
 if(x.requestId!=="farm-"+x.kind.toLowerCase()+"-all:"+x.dayStart+":"+child)fail();
}
function checkWindow(scope){
 const delta=scope.expiresAtMs-Date.now();
 if(!Number.isSafeInteger(scope.expiresAtMs)||delta<=0||delta>1800000)fail();
}
function connection(n){
 const u=new URL(process.env[n==="core"?"QA_FRIEND_CORE_OPERATOR_DSN":"QA_FRIEND_FARM_OPERATOR_DSN"]??"");
 if(!["postgres:","postgresql:"].includes(u.protocol)||u.hostname!==host||u.port&&u.port!=="5432"||
    decodeURIComponent(u.username)!==roles[n]||decodeURIComponent(u.pathname)!=="/"+n+"_friend_trade_qa"||
    !u.password||u.hash||u.search!=="?sslmode=verify-full")fail();
 u.search="";
 return u.href;
}
async function attest(n,pool){
 const {rows:[v]}=await pool.query(
  `select current_database() as db,session_user as role,
    session_user=current_user AND r.rolcanlogin AND NOT(r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication)
    AND NOT EXISTS(SELECT FROM pg_auth_members m WHERE m.member=r.oid)
    AND current_setting('server_version_num')::int/10000=18
    AND (select count(*) from pg_settings where context='postmaster' and source='configuration file'
      and ((name='neon.project_id' and setting='sweet-rain-50764830') or
           (name='neon.branch_id' and setting='br-red-pond-bidf0s14')))=2
    AND NOT has_database_privilege(session_user,$2,'CONNECT') as scoped,
    (select bool_and(coalesce(has_function_privilege(current_user,to_regprocedure(v),'EXECUTE'),false)) from unnest($1::text[]) v) as allowed
   from pg_roles r where r.rolname=session_user`,[acl[n],(n==="core"?"farm":"core")+"_friend_trade_qa"]);
 if(v?.role!==roles[n]||v.db!==n+"_friend_trade_qa"||v.scoped!==true||v.allowed!==true)fail();
}
async function recoverScoped(scope,entry,publicKey,pools,ready){
 verifyEntry(entry,scope,publicKey);
 const recoverLost=entry.expected==="LOST_BEGIN_NO_WRITE"&&!!publicKey;
 let verifiedFarmDigest;
 const matchedExpiry=await ready();
 if(!matchedExpiry)fail();
 const farmQuery=async(q,args)=>{
  checkWindow(scope);
  if(q===sql.farmFence){
   if(!eq(args,[entry.operationId]))fail();
   const c=await pools.farm.connect();
   try{
    await c.query("BEGIN");
    const out=await c.query(q,args);
    const actual=out.rows[0]?.disposition;
    if(recoverLost){
     if(actual!==null)fail();
    } else {
     if(!same(actual,entry)||actual.outcome!==entry.expected||!hash.test(actual.heldDigest)||
       (entry.expected==="COMMITTED"&&actual.receipt?.oneClick!==true)||
       (entry.expected==="NO_WRITE"&&actual.receipt!==null))fail();
     verifiedFarmDigest=actual.heldDigest;
    }
    checkWindow(scope);await c.query("COMMIT");return out;
   }catch(e){await c.query("ROLLBACK").catch(()=>{});throw e;}finally{c.release();}
  }
  if(q===sql.lostFence && recoverLost&&eq(args.slice(0,8),ordered(entry))&&hash.test(args[8])){
   const out=await pools.farm.query(q,args);
   if(out.rows[0]?.fenced===true)verifiedFarmDigest=args[8];
   return out;
  }
  if(q===(recoverLost?sql.lostEnd:sql.farmEnd)&&verifiedFarmDigest&&
     eq(args,[entry.operationId,entry.targetOperationId,verifiedFarmDigest]))return pools.farm.query(q,args);
  fail();
 };
 const coreQuery=async(q,args)=>{
  checkWindow(scope);
  if(q===sql.coreEscrow&&recoverLost&&eq(args,[entry.operationId])){
   const out=await pools.core.query(q,args);
   if(!same(out.rows[0]?.escrow,entry))fail();
   return out;
  }
  if(q===sql.coreEnd&&verifiedFarmDigest&&eq(args,ordered(entry)))return pools.core.query(q,args);
  fail();
 };
 const result=await recoverProductionFriendPair({operationId:entry.operationId,
  caseId:scope.caseId,operator:scope.operator,evidence:entry.evidenceRef},
  {core:{query:coreQuery},farm:{query:farmQuery},verifyOperatorRuntime:ready,
   ...(recoverLost?{lostBegin:{publicKey,pins:scope.pins}}:{}),audit:async row=>{
    // No signed authorization, player fields, DSN, driver messages or receipt body.
    console.log(JSON.stringify({operationId:row.operationId,phase:row.phase,...(row.outcome?{outcome:row.outcome}:{})}));
   }});
 if(result?.settled!==true||result.outcome!==(entry.expected==="COMMITTED"?"COMMITTED":"NO_WRITE"))fail();
 return result.outcome;
}

const pools={};
let phase="configuration";
try {
 const [mode,manifest,itemPath]=process.argv.slice(2);
 if(!["validate-plan","preflight","recover"].includes(mode)||!manifest||mode==="recover"&&!itemPath)fail();
 const scope=JSON.parse(fs.readFileSync(manifest,"utf8"));
 const publicKey=plan(scope);
 if(mode==="validate-plan"){
  console.log("HOSTED_FRIEND_QA_PLAN_MATCH");
 } else {
  checkWindow(scope);
  let entries;
  if(mode==="recover"){
   phase="operation-scope-check";
   entries=JSON.parse(fs.readFileSync(itemPath==="-"?0:itemPath,"utf8"));
   if(!Array.isArray(entries)||entries.length<1||entries.length>100||
      new Set(entries.flatMap(x=>[x.operationId,x.targetOperationId])).size!==entries.length*2)fail();
   entries.forEach(e=>verifyEntry(e,scope,publicKey));
  }
  phase="operator-scope-check";
  const dsns=Object.fromEntries(Object.keys(roles).map(n=>[n,connection(n)]));
  const ownRequire=createRequire(new URL("../../lib/db/package.json",import.meta.url));
  // Reuse the existing local Farm checkout with the lockfile's pg, not a new install.
  const fallback=createRequire("C:/Users/willi/farm-664-custom-qa-release-20261217/package.json");
  let load=ownRequire;try{load.resolve("pg/package.json");}catch{load=fallback;}
  if(load("pg/package.json").version!=="8.22.0")fail();
  const {Pool}=load("pg");
  const ca=fs.readFileSync(process.env.QA_FRIEND_TRUST_PEM_PATH,"utf8");
  if(!ca.includes("-----BEGIN CERTIFICATE-----"))fail();
  for(const [n,connectionString] of Object.entries(dsns)){
   pools[n]=new Pool({connectionString,ssl:{ca,rejectUnauthorized:true,servername:host},max:1,connectionTimeoutMillis:5000,query_timeout:5000,
    application_name:"farm-friend-hosted-qa-exact-recovery"});
  }
  const ready=async()=>{checkWindow(scope); await Promise.all(Object.keys(roles).map(n=>attest(n,pools[n])));return true;};
  await ready();
  console.log("HOSTED_FRIEND_QA_OPERATOR_SCOPE_PASS");
  if(mode==="recover"){
   phase="exact-recovery";
   for(const e of entries)await recoverScoped(scope,e,publicKey,pools,ready);
   console.log("HOSTED_FRIEND_QA_EXACT_END_PASS");
  }
 }
}catch{
 console.error("HOSTED_FRIEND_QA_STOPPED "+phase);
 process.exitCode=1;
}finally{await Promise.allSettled(Object.values(pools).map(p=>p.end()));}
