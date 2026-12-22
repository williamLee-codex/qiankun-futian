import fs from "node:fs";
import assert from "node:assert/strict";
import {createPublicKey} from "node:crypto";
import {createRequire} from "node:module";
import {makeProductionHeldVerifier} from "../../artifacts/api-server/src/lib/farm-friend-release-held-verifier.mjs";
import {recoverProductionFriendPair} from "../../artifacts/api-server/src/lib/farm-friend-release-exact-end.mjs";

// This is a real, isolated two-Postgres NO_WRITE proof, not HTTP acceptance.
// The fixture/launch identity must already be legitimately prepared in both
// approved QA stores. Never seed, enable gates, grant roles or create permits here.
const fail=()=>{throw Error("FARM_QA_SCOPE_REFUSED")};
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const text=/^[a-zA-Z0-9._:-]{1,120}$/;
const pgHost=/^ep-[a-z0-9-]+\.[a-z0-9-]+(?:\.[a-z0-9-]+)*\.neon\.tech$/;
const qaDb=Object.freeze({core:"core_friend_trade_qa",farm:"farm_friend_trade_qa"});
const qaHost="ep-round-mouse-bihg7t2g.c-5.ap-southeast-1.aws.neon.tech";
const roleNames={core:"farm_v2_friend_release_core_operator",farm:"farm_v2_friend_release_farm_operator",verifier:"farm_v2_friend_release_verifier"};
const abi={
 core:[
  "public.farm_v2_end_friend_batch_release_child(uuid,uuid,uuid,text,text,bigint,uuid,uuid)",
  "public.farm_v2_read_exact_friend_batch_begin_recovery(uuid)",
 ],
 farm:[
  "farm_v2_friend_batch_release.fence_for_exact_end(uuid)",
  "farm_v2_friend_batch_release.record_exact_end(uuid,uuid,text)",
  "farm_v2_friend_batch_release.fence_lost_begin(uuid,uuid,uuid,text,text,bigint,uuid,uuid,text,bigint)",
  "farm_v2_friend_batch_release.record_lost_begin_end(uuid,uuid,text)",
 ],
 verifier:["farm_v2_friend_batch_release.record_verified_hold(uuid,uuid,uuid,text,text,bigint,uuid,uuid,text,bigint,bigint)"],
};
const names={core:"QA_FRIEND_CORE_OPERATOR_DSN",farm:"QA_FRIEND_FARM_OPERATOR_DSN",verifier:"QA_FRIEND_VERIFIER_DSN"};
const bound=["actorId","targetId","parentId","requestId","kind","dayStart","operationId","targetOperationId"];
function validateScope(scope){
 if(scope?.purpose!=="isolated-neon-friend-diff-no-write"||!scope.approvalRef||!text.test(scope.approvalRef))fail();
 for(const name of ["core","farm"]){
  const auth=scope[name];
  if(!pgHost.test(auth?.host??"")||auth.host!==qaHost||auth.db!==qaDb[name])fail();
 }
 if(scope.core.db===scope.farm.db||!uuid.test(scope.actorId)||!uuid.test(scope.targetId)||scope.actorId===scope.targetId)fail();
}
function dsn(name,scope){
 const auth=scope[name==="core"?"core":"farm"];
 const u=new URL(process.env[names[name]]??"");
 if(!["postgres:","postgresql:"].includes(u.protocol)||u.hostname!==auth.host||u.port&&u.port!=="5432"||
    decodeURIComponent(u.username)!==roleNames[name]||decodeURIComponent(u.pathname)!=="/"+auth.db||!u.password||
    u.hash||[...u.searchParams.keys()].some(x=>x!=="sslmode")||u.searchParams.getAll("sslmode").length>1||
    ![null,"require","verify-ca","verify-full"].includes(u.searchParams.get("sslmode")))fail();
 // Don't let driver parsing of sslmode override explicit TLS verification.
 u.search="";
 return u.href;
}
async function attest(pool,name,scope){
 const auth=scope[name==="core"?"core":"farm"];
 const fsig=[...abi[name],...(name==="core"?[]:abi[name==="farm"?"verifier":"farm"])];
 const {rows:[r]}=await pool.query(
  `select current_database() as db,session_user as "role",
   (current_setting('neon.project_id',true)='sweet-rain-50764830' and
    current_setting('neon.branch_id',true)='br-red-pond-bidf0s14') as "exactBranch",
   session_user=current_user and r.rolcanlogin and not(r.rolsuper or r.rolbypassrls or r.rolcreaterole or r.rolcreatedb or r.rolreplication) as restricted,
   NOT EXISTS(select from pg_catalog.pg_auth_members m where m.member=r.oid) as "noMembership",
   ARRAY(SELECT coalesce(has_function_privilege(current_user,to_regprocedure(x),'EXECUTE'),false)
    FROM unnest($1::text[]) WITH ORDINALITY z(x,n) ORDER BY n) as acl,
   ARRAY(SELECT coalesce(to_regprocedure(x) IS NOT NULL,false) FROM unnest($1::text[]) WITH ORDINALITY z(x,n) ORDER BY n) as present
   from pg_catalog.pg_roles r where r.rolname=session_user`,[fsig]
 );
 if(r?.db!==auth.db||r.role!==roleNames[name]||r.exactBranch!==true||r.restricted!==true||r.noMembership!==true||
    !r.present?.every(x=>x===true)||r.acl?.length!==fsig.length||
    !r.acl.every((x,i)=>x===(i<abi[name].length)))fail();
}
function verifyPinnedMetadata(pin){
 if(!text.test(pin?.keyId??"")||![pin?.coreDeployment,pin?.farmDeployment].every(x=>/^dpl_[A-Za-z0-9]+$/.test(x??""))||
    ![pin?.coreSource,pin?.farmSource].every(x=>/^[a-f0-9]{40}$/.test(x??""))||pin.coreDeployment===pin.farmDeployment)fail();
}
function requirePair(scope,pair){
 if(!pair||pair.actorId!==scope.actorId||pair.targetId!==scope.targetId||
   ![pair.operationId,pair.targetOperationId,pair.parentId].every(x=>uuid.test(x??""))||pair.operationId===pair.targetOperationId||
   !["ASSIST","BORROW"].includes(pair.kind)||!Number.isSafeInteger(pair.dayStart)||
   !new RegExp("^farm-"+pair.kind.toLowerCase()+"-all:"+pair.dayStart+":[0-9a-f-]{36}$").test(pair.requestId??""))fail();
}
const pools={};
let phase="configuration";
try {
 const [mode,manifestPath,fixturePath]=process.argv.slice(2);
 if(!["preflight","sql-diff"].includes(mode)||!manifestPath||mode==="sql-diff"&&!fixturePath)fail();
 const scope=JSON.parse(fs.readFileSync(manifestPath,"utf8"));
 validateScope(scope);
 // Material stays in the approved injection path. Nothing secret is printed.
 const connections=Object.fromEntries(Object.keys(names).map(n=>[n,dsn(n,scope)]));
 const {Pool}=createRequire(new URL("../../lib/db/package.json",import.meta.url))("pg");
 phase="connection-role-acl-check";
 for(const n of Object.keys(connections)){
  pools[n]=new Pool({connectionString:connections[n],ssl:{rejectUnauthorized:true},max:1,
   connectionTimeoutMillis:5000,query_timeout:5000,application_name:"farm-friend-isolated-sql-proof"});
 }
 const ready=async()=>{await Promise.all(Object.keys(pools).map(n=>attest(pools[n],n,scope)));return true;};
 await ready();
 console.log("FRIEND_QA_PG_SCOPE_AND_ACL_PASS");
 if(mode==="sql-diff"){
  phase="authoritative-qa-fixture-check";
  const f=JSON.parse(fs.readFileSync(fixturePath==="-"?0:fixturePath,"utf8")),pins=scope.pins;
  verifyPinnedMetadata(pins);
  const publicKey=createPublicKey({key:Buffer.from(scope.publicKeySpkiBase64,"base64"),format:"der",type:"spki"});
  requirePair(scope,f.heldPair);requirePair(scope,f.lostBeginPair);
  if(f.heldPair.operationId===f.lostBeginPair.operationId||f.heldPair.targetOperationId===f.lostBeginPair.targetOperationId||
   f.heldPair.requestId===f.lostBeginPair.requestId||f.heldPair.parentId===f.lostBeginPair.parentId||
   !text.test(f.caseId??"")||!text.test(f.operator??"")||!text.test(f.fixtureEvidenceRef??""))fail();
  phase="paired-signature-and-hold";
  let sinkCalls=0;
  const held=makeProductionHeldVerifier({pins,publicKey,storeVerifiedHold:async p=>{
   ++sinkCalls;
   const {rows:[x]}=await pools.verifier.query("select farm_v2_friend_batch_release.record_verified_hold($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) as saved",
    [...bound.map(k=>p[k]),p.heldDigest,p.verifiedAtMs,p.expiresAtMs]);
   return x?.saved===true?{...p,persisted:true}:null;
  }});
  const bad={...f.heldGrant,signature:"A".repeat(86)};
  assert.equal(await held(f.heldPair,bad),null);assert.equal(sinkCalls,0);
  const changed={...f.heldPair,parentId:f.heldPair.parentId==="00000000-0000-4000-8000-000000000000"?"00000000-0000-4000-8000-000000000001":"00000000-0000-4000-8000-000000000000"};
  assert.equal(await held(changed,f.heldGrant),null);assert.equal(sinkCalls,0);
  const physical=await held(f.heldPair,f.heldGrant);
  if(physical?.persisted!==true)fail();
  const replay=await held(f.heldPair,f.heldGrant);
  if(replay?.heldDigest!==physical.heldDigest||replay.expiresAt!==physical.expiresAt)fail();
  phase="exact-no-write-paired-end";
  const auditStages=[];
  const audit=async entry=>{auditStages.push(entry.phase);};
  const callWithGuard=async (sql,args)=>{
   const result=await pools.farm.query(sql,args);
   if(sql.includes("fence_for_exact_end")){
    const p=result.rows[0]?.disposition;
    if(args[0]===f.lostBeginPair.operationId&&p!==null)fail();
    if(args[0]===f.heldPair.operationId&&(!p||p.outcome!=="NO_WRITE"||!bound.every(k=>p[k]===f.heldPair[k])))fail();
   }
   return result;
  };
  const checkedCore=async (sql,args)=>{
   const result=await pools.core.query(sql,args);
   if(sql.includes("read_exact_friend_batch_begin_recovery")
      && !bound.every(k=>result.rows[0]?.escrow?.[k]===f.lostBeginPair[k]))fail();
   return result;
  };
  let ackWasDropped=false;
  const coreWithOneDroppedResponse=async(sql,args)=>{
   const r=await checkedCore(sql,args);
   if(!ackWasDropped&&sql.includes("end_friend_batch_release_child")&&r.rows[0]?.ack?.settled===true){
    ackWasDropped=true;throw Error("QA_DELIVERY_ONLY_DROPPED");
   }
   return r;
  };
  const sources={farm:{query:callWithGuard},core:{query:checkedCore},verifyOperatorRuntime:ready,audit,lostBegin:{publicKey,pins}};
  const request=pair=>({operationId:pair.operationId,caseId:f.caseId,operator:f.operator,evidence:f.fixtureEvidenceRef});
  await assert.rejects(recoverProductionFriendPair(request(f.heldPair),{...sources,core:{query:coreWithOneDroppedResponse}}),/QA_DELIVERY_ONLY_DROPPED/);
  assert.equal(ackWasDropped,true);
  const noWrite={settled:true,outcome:"NO_WRITE",receipt:null};
  assert.deepEqual(await recoverProductionFriendPair(request(f.heldPair),sources),noWrite);
  assert.deepEqual(await recoverProductionFriendPair(request(f.heldPair),sources),noWrite);
  phase="lost-core-begin-escrow";
  assert.deepEqual(await recoverProductionFriendPair(request(f.lostBeginPair),sources),noWrite);
  assert.deepEqual(await recoverProductionFriendPair(request(f.lostBeginPair),sources),noWrite);
  assert.equal(auditStages.filter(x=>x==="complete").length,4);
  console.log("FRIEND_QA_PG_TWO_STORE_NO_WRITE_SQL_DIFF_PASS");
 }
} catch {
 // Never print driver messages, auth payloads, SQL values or connection strings.
 console.error("FRIEND_QA_PG_PROOF_STOPPED "+phase);
 process.exitCode=1;
} finally {
 await Promise.allSettled(Object.values(pools).map(p=>p.end()));
}
