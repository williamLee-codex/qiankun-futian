const assert = require("node:assert/strict");
const { promisify } = require("node:util");
const { execFile } = require("node:child_process");
const ts = require(process.env.TS ?? "typescript");
const fs = require("node:fs"), p = require("node:path");
const { AsyncLocalStorage } = require("node:async_hooks");
const shell = promisify(execFile), context = new AsyncLocalStorage();
const port = process.env.FARM_FRIEND_BATCH_STAGE_PORT;
assert.match(port ?? "", /^56[0-9]{3}$/);
const db = "farm_v2_friend_batch_stage";
const sql = async (command, database = db, user = "postgres") => (await shell("psql", [
  "-X","-A","-t","-q","-h","127.0.0.1","-p",port,"-U",user,"-d",database,
  "-v","ON_ERROR_STOP=1","-c",command,
], { env:{...process.env,PGSSLMODE:"disable",PGCONNECT_TIMEOUT:"3"} })).stdout.trim();
const quote = v => v === null ? "NULL" : "'" + String(v).replaceAll("'","''") + "'";
const lib = p.resolve(__dirname,"../../artifacts/api-server/src/lib");
const cache = new Map();
function load(file) {
  if(cache.has(file))return cache.get(file).exports;
  const m={exports:{}};cache.set(file,m);
  new Function("module","exports","require",ts.transpileModule(fs.readFileSync(file,"utf8"),{compilerOptions:{
    module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,
  }}).outputText)(m,m.exports,name=>name.endsWith("farm-v2-authority-context")?{farmAuthorityContext:context}
    :name.startsWith(".")?load(p.resolve(p.dirname(file),name+".ts")):require(name));
  return m.exports;
}
const { makeBorrowAllPlan, verifyFriendBatchUnlock } = load(p.join(lib,"farm-v2-borrow-all.ts"));
const { runJournaledBorrowAll } = load(p.join(lib,"farm-v2-borrow-all-journal.ts"));
const { makeStagedFriendBatchJournal } = load(p.join(lib,"farm-v2-friend-batch-stage-journal.ts"));
const schema = fs.readFileSync(p.join(__dirname,"journal.sql"),"utf8");
const uid = i => "00000000-0000-4000-8000-"+String(i).padStart(12,"0");
const actor=uid(1), other=uid(2), req=uid(3), rollover=uid(4), op=uid(5);
const prefix = "BEGIN; SET LOCAL ROLE farm_friend_batch_stage_writer;";
const stage={transaction:async callback=>{
  let subject;
  return callback(async (statement,args)=>{
    if(statement.includes("set_config")){subject=args[0];return {rows:[]};}
    assert.match(statement,/farm_friend_batch_stage\.apply/);
    const result=await sql(prefix+" SET LOCAL farm_v2.friend_batch_actor="+quote(subject)+"; "+
      statement.replace(/\$([1-4])/g,(_,n)=>quote(args[n-1]))+"; COMMIT;");
    return {rows:[{entry:result?JSON.parse(result):null}]};
  });
}};
const env={FARM_V2_FRIEND_BATCH_STAGING_JOURNAL:"1"};
const journal = () => makeStagedFriendBatchJournal(stage,actor,env);
const asActor=fn=>context.run({userId:actor,operationId:op,qualification:0},fn);
const roster=(count,from=100)=>({allowed:true,ownerId:actor,friends:Array.from({length:count},(_,i)=>({id:uid(from+i),farmerEligible:false}))});
(async()=>{
  await sql("CREATE ROLE postgres SUPERUSER LOGIN","postgres","farm_inbox_qa");
  await sql("CREATE DATABASE "+db,"postgres");
  await assert.rejects(sql(schema),/STAGING_ONLY/);
  await sql("SET farm_v2.friend_batch_stage_install='isolated';"+schema);
  await sql("CREATE ROLE farm_friend_batch_stage_public_probe NOLOGIN");
  await assert.rejects(sql("SET ROLE farm_friend_batch_stage_public_probe; SELECT farm_friend_batch_stage.apply('read',"+quote(actor)+","+quote(req)+",NULL)"),/permission denied/);
  await assert.rejects(sql(prefix+" SELECT * FROM farm_friend_batch_stage.batches; COMMIT;"),/permission denied/);
  await assert.rejects(sql(prefix+" SET LOCAL farm_v2.friend_batch_actor="+quote(actor)+"; SELECT farm_friend_batch_stage.apply('read',"+quote(other)+","+quote(req)+",NULL); COMMIT;"),/SUBJECT_MISMATCH/);
  assert.throws(journal,/SUBJECT_MISMATCH/);
  assert.throws(()=>verifyFriendBatchUnlock(roster(29),actor,"ASSIST"));
  assert.throws(()=>verifyFriendBatchUnlock(roster(49),actor,"BORROW"));
  const now=Date.now(), old=now-86400000;
  const x=makeBorrowAllPlan({actorId:actor,requestId:req,now,verifiedRoster:verifyFriendBatchUnlock(roster(50),actor,"BORROW")});
  const y=makeBorrowAllPlan({actorId:actor,requestId:req,now,verifiedRoster:verifyFriendBatchUnlock(roster(50,200),actor,"BORROW")});
  await asActor(async()=>{
    const j=journal();
    const [a,b]=await Promise.all([j.putPlan(x),j.putPlan(y)]);
    assert.deepEqual(a,b);assert.ok([x.targets[0].targetId,y.targets[0].targetId].includes(a.plan.targets[0].targetId));
    await assert.rejects(j.read(other,req),/SUBJECT_MISMATCH/);
    const attempts=await Promise.allSettled([j.checkpoint(actor,req,{successful:1,skipped:0}),j.checkpoint(actor,req,{successful:1,skipped:0})]);
    assert.deepEqual(attempts.map(r=>r.status).sort(),["fulfilled","rejected"]);
    const first={status:"complete",successful:50,skipped:0,pending:0};
    const later={status:"complete",successful:49,skipped:1,pending:0};
    const [r,s]=await Promise.all([j.seal(actor,req,first),j.seal(actor,req,later)]);assert.deepEqual(r,s);
    const replay=await runJournaledBorrowAll({actorId:actor,requestId:req,now:()=>now+86400000,journal:j,
      loadRoster:async()=>{throw Error("UNEXPECTED_ROSTER");},borrow:async()=>{throw Error("UNEXPECTED_WRITE");}});
    assert.deepEqual(replay,r);
    const history=makeBorrowAllPlan({actorId:actor,requestId:rollover,now:old,kind:"ASSIST",
      verifiedRoster:verifyFriendBatchUnlock(roster(30),actor,"ASSIST")});
    await assert.rejects(j.putPlan(history),/FARM_DAY_ROLLED/);
    // Admin bypass is fixture setup only; writer cannot insert historical rows.
    await sql("INSERT INTO farm_friend_batch_stage.batches(actor,request_id,plan) VALUES("+[actor,rollover,JSON.stringify(history)].map(quote).join(",")+")");
    await assert.rejects(j.checkpoint(actor,rollover,{successful:1,skipped:0}),/FARM_DAY_ROLLED/);
    const expired=await runJournaledBorrowAll({actorId:actor,requestId:rollover,kind:"ASSIST",now:()=>now,journal:j,
      loadRoster:async()=>{throw Error("UNEXPECTED_ROSTER");},borrow:async()=>{throw Error("UNEXPECTED_WRITE");}});
    assert.equal(expired.status,"expired");assert.equal(expired.pending,30);
  });
  console.log("PASS PostgreSQL: install/ACL/subject, 30/50, competing plan/checkpoint/seal, immutable replay, prior-day no new write.");
})().catch(e=>{console.error(e);process.exitCode=1});
