import assert from "node:assert/strict";
import {createHash,randomUUID} from "node:crypto";
import {execFileSync,spawn} from "node:child_process";
import {readFileSync} from "node:fs";
import {createInterface} from "node:readline";
import {setTimeout as delay} from "node:timers/promises";
const {PAIR_PG16_PSQL:psql,PAIR_PG16_PORT:port,PGPASSWORD}=process.env;
assert(process.env.PAIR_PG16_FIXTURE==="disposable-loopback"&&/^5\d{4}$/.test(port??"")&&psql&&PGPASSWORD);
const opts=["-X","-qAt","-v","ON_ERROR_STOP=1","-h","127.0.0.1","-p",port,"-U","postgres","-d","farm_friend_pair_candidate_fixture"];
const env={PATH:process.env.PATH,SYSTEMROOT:process.env.SYSTEMROOT,PGCONNECT_TIMEOUT:"4",PGPASSWORD};
const run=(sql)=>execFileSync(psql,[...opts,"-f","-"],{env,input:sql,encoding:"utf8",timeout:15000}).trim();
const file=(url)=>readFileSync(new URL(url,import.meta.url),"utf8");
assert.equal(run("select host(inet_server_addr())||':'||current_database()||':'||(current_setting('server_version_num')::int/10000)"),
 "127.0.0.1:farm_friend_pair_candidate_fixture:16");
run("create role anon nologin;create role authenticated nologin;create role farm_v2_runtime nologin;");
for(const path of [
 "../../lib/db/migrations/0001_farm_v2_authority_reconciliation.sql",
 "../../lib/db/migrations/0002_farm_v2_game_baseline.sql",
 "../farm-friend-core-fence-stage/farm-batch-pair-discovery.review.sql",
 "../../deploy/farm-v2-api/migrations/farm-friend-batch-pair-candidate-v1-up.sql",
])run(file(path));
const actor=randomUUID(),target=randomUUID(),target2=randomUUID(),outsider=randomUUID(),marker=randomUUID();
const fs="a".repeat(40),cs="b".repeat(40);
const until=Number(run("select floor(extract(epoch from clock_timestamp())*1000)+3600000"));
const today=Number(run("select public.farm_v2_friend_batch_candidate_day_v1(clock_timestamp())"));
assert.equal(run("select public.farm_v2_friend_batch_candidate_day_v1('2026-12-17 04:59:59.999+08'),public.farm_v2_friend_batch_candidate_day_v1('2026-12-17 05:00:00+08')"),
 "1797368400000|1797454800000");
const binding=()=>`insert into public.farm_v2_friend_batch_candidate_scope_v1 values(
 '${marker}','prj_yHLoOaazys2QKouxgRwWox4czYRy','env_ipzMyDtOnvju28ePF9cVmgfgchoZ',
 'prj_0hL06cdlv0cUn60xaEjjWDinuEw0','env_0ynBqxdAfE95jcjJxxEDaJBQaEn7',
 'farm-pair-fixture.vercel.app','core-pair-fixture.vercel.app','dpl_farmFixture','dpl_coreFixture','${fs}','${cs}',${until},true);`;
const member=(a,b)=>`insert into public.farm_v2_friend_batch_candidate_member_v1 values('${marker}','${a}','${b}',true);`;
run(binding()+member(actor,target)+member(actor,target2));
assert.equal(run("select count(*) from public.farm_v2_friend_batch_candidate_scope_v1"),"1");
assert.equal(run("select count(*) from public.farm_v2_friend_batch_candidate_member_v1"),"2");
for(const deny of ["27c600af-0d47-402f-bcb8-ad34679a2acc","8d4355a2-dd91-4392-b1f8-12b9ec52d4fc"]) {
 assert.throws(()=>run(member(deny,target)),/check constraint/);
 assert.throws(()=>run(member(actor,deny)),/check constraint/);
}
const hash=s=>createHash("sha256").update(s).digest("hex");
const child=(parent,day,kind,peer)=>{
 const home=kind.toLowerCase();
 const h=hash(JSON.stringify([`farm.v2.${home}.all.v1`,actor,parent,peer]));
 const uuid=[h.slice(0,8),h.slice(8,12),"4"+h.slice(13,16),"8"+h.slice(17,20),h.slice(20,32)].join("-");
 return `farm-${home}-all:${day}:${uuid}`;
};
function seed({hold=true,expiry=until,day=today,kind="ASSIST",peer=target,parentId=randomUUID()}={}){
 const parent=parentId,a=randomUUID(),b=randomUUID(),key=child(parent,day,kind,peer);
 run(`insert into public.farm_v2_authorization_attempt(id,user_id,request_id,action,state) values
 ('${a}','${actor}','${key}','FRIEND:${kind}','OPEN'),('${b}','${peer}','${key}','FRIEND:${kind}','OPEN');
 insert into public.farm_v2_friend_batch_pair_v1(operation_id,target_operation_id,actor_id,target_id,parent_id,request_id,kind,day_start)
 values('${a}','${b}','${actor}','${peer}','${parent}','${key}','${kind}',${day});`);
 const grant=()=>run(`insert into public.farm_v2_friend_batch_candidate_hold_v1 values(
 '${a}','${b}','${marker}','${actor}','${peer}','${parent}','${key}','${kind}',${day},
 'dpl_farmFixture','dpl_coreFixture','${fs}','${cs}',${kind==="ASSIST"?30:50},'${hash("synthetic-proof."+a)}',${expiry},true);`);
 if(hold)grant();
 return {parent,a,b,key,kind,day,expiry,grant,peer};
}
const fence=(o,extra={})=>{
 const s={...o,m:marker,f:"dpl_farmFixture",c:"dpl_coreFixture",actor,target:o.peer,...extra};
 return `select public.farm_v2_friend_batch_lock_pair_candidate_v1('${s.m}','${s.f}','${s.c}','${s.actor}',
 '${s.target}','${s.parent}','${s.key}','${s.kind}',${s.day},'${s.a}','${s.b}',${s.expiry});`;
};
const pending=(x)=>`INSERT INTO public.farm_v2_mutation(user_id,request_id,action,response,transaction_state)
 VALUES('${actor}','${x.key}','FRIEND:${x.kind}:${x.peer}:AUTO',NULL,'PENDING');`;
const receipt=(x)=>`UPDATE public.farm_v2_mutation SET response='{"fixture":true}',transaction_state='COMPLETED'
 WHERE user_id='${actor}' AND request_id='${x.key}';`;
const one=seed({hold:false});
assert.equal(run(`set neon.project_id='cool-heart-51218275';set neon.branch_id='br-billowing-star-bi0jjh9p'; ${fence(one)}`),"f");
assert.equal(run("select has_function_privilege('farm_v2_runtime','public.farm_v2_friend_batch_lock_pair_candidate_v1(uuid,text,text,uuid,uuid,uuid,text,text,bigint,uuid,uuid,bigint)','EXECUTE')"),"f");
// Replace only the exact branch attestation in this disposable cluster. A
// session GUC could not satisfy the original definition above.
run(`CREATE OR REPLACE FUNCTION public.farm_v2_friend_batch_candidate_native_target_v1() RETURNS boolean
 LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS \$fixture\$
 SELECT current_database()='farm_friend_pair_candidate_fixture' AND session_user='postgres'
 AND host(inet_server_addr())='127.0.0.1' AND current_setting('server_version_num')::int/10000=16
 \$fixture\$;`);
assert.equal(run(`begin;${pending(one)}${fence(one)}rollback;`),"f"); // local OPEN alone cannot prove Core held.
one.grant();
const forbidden=seed({hold:false,peer:outsider});
assert.throws(()=>forbidden.grant(),/foreign key constraint/);
assert.equal(run(`begin;${pending(forbidden)}${fence(forbidden)}rollback;`),"f");
const legitimate=seed({peer:target2,parentId:one.parent});
run(`update public.farm_v2_friend_batch_candidate_member_v1 set enabled=false
 WHERE marker='${marker}' AND actor_id='${actor}' AND target_id='${target2}';`);
assert.equal(run(`begin;${pending(legitimate)}${fence(legitimate)}rollback;`),"f");
run(`update public.farm_v2_friend_batch_candidate_member_v1 set enabled=true
 WHERE marker='${marker}' AND actor_id='${actor}' AND target_id='${target2}';`);
for(const wrong of [
 {m:randomUUID()}, {f:"dpl_another"}, {c:"dpl_another"}, {actor:randomUUID()}, {target:randomUUID()},
 {parent:randomUUID()}, {key:one.key+"x"}, {kind:"BORROW"}, {day:today-86400000},
 {a:randomUUID()}, {b:randomUUID()}, {expiry:until+1}, {expiry:until-1},
]) assert.equal(run(`begin;${pending(one)}${fence(one,wrong)}rollback;`),"f");
const older=seed({day:today-86400000});
assert.equal(run(`begin;${pending(older)}${fence(older)}rollback;`),"f");
const expired=seed({expiry:1});
assert.equal(run(`begin;${pending(expired)}${fence(expired)}rollback;`),"f");
run(`update public.farm_v2_friend_batch_candidate_hold_v1 set farm_source='${"c".repeat(40)}' where operation_id='${one.a}'`);
assert.equal(run(fence(one)),"f");
run(`update public.farm_v2_friend_batch_candidate_hold_v1 set farm_source='${fs}' where operation_id='${one.a}'`);
run(`update public.farm_v2_authorization_attempt set state='FENCED' where id='${one.b}'`);
assert.equal(run(fence(one)),"f");
run(`update public.farm_v2_authorization_attempt set state='OPEN' where id='${one.b}'`);
assert.equal(run(fence(one)),"f");
run(pending(one));
assert.equal(run(fence(one)),"f");
run(`delete from public.farm_v2_mutation where user_id='${actor}' and request_id='${one.key}'`);
assert.throws(()=>run(`begin;${pending(one)}${fence(one)}commit;`),/FARM_FRIEND_CANDIDATE_COMMIT_FENCED/);
assert.equal(run("select count(*) from public.farm_v2_friend_batch_candidate_commit_v1"),"0");
assert.equal(run(`begin;${pending(one)}${fence(one)}${receipt(one)}rollback;`),"t");
assert.equal(run("select count(*) from public.farm_v2_mutation"),"0");

function session(name){
 const p=spawn(psql,opts,{env:{...env,PGAPPNAME:name}}),rl=createInterface({input:p.stdout});
 let current,seq=0,err="";
 rl.on("line",l=>{
  if(!current)return;
  if(l===current.stop){const x=current;current=undefined;x.resolve(x.lines.join("\n"));}
  else current.lines.push(l);
 });
 p.stderr.on("data",s=>{err+=s;});
 p.on("exit",code=>current?.reject(Error("PG fixture exit "+code+": "+err)));
 p.on("error",e=>current?.reject(e));
 return {call(sql){assert(!current);return new Promise((resolve,reject)=>{
  current={resolve,reject,stop:"__pair_"+ ++seq,lines:[]};p.stdin.write(sql+"\n\\echo "+current.stop+"\n");
 });},close(){p.stdin.end();p.kill();}};
}
const a=session("friend_pair_first"),b=session("friend_pair_second");
async function wait(){
 for(let i=0;i<45;i++){
  const r=run("select wait_event from pg_stat_activity where application_name='friend_pair_second' and wait_event_type='Lock'");
  if(r)return r;
  await delay(40);
 }
 throw Error("candidate fixture never observed native lock wait");
}
const timer=setTimeout(()=>{a.close();b.close();process.exit(1);},45000);
try{
 await a.call("begin;"+pending(one));
 assert.equal(await a.call(fence(one)),"t");
 // Peer 2 can commit while peer 1 remains open under the same immutable marker,
 // parent, actor, action and farm day. Only its exact target/permit/child differs.
 assert.equal(await b.call("begin;"+pending(legitimate)+fence(legitimate)+receipt(legitimate)+"commit;"),"t");
 const same=b.call(fence(one));
 await wait();
 await a.call(receipt(one)+"commit;");
 assert.equal(await same,"f");
 assert.equal(run("select count(*) from public.farm_v2_mutation"),"2");
 const two=seed({kind:"BORROW"});
 await a.call("begin;"+pending(two));
 assert.equal(await a.call(fence(two)),"t");

 const release=b.call(`update public.farm_v2_authorization_attempt set state='SETTLED',settled_at=clock_timestamp()
 WHERE id='${two.b}'; select 'settled';`);
 await wait();
 await a.call(receipt(two)+"commit;");
 assert.equal(await release,"settled");
 assert.equal(run(fence(two)),"f");
 assert.equal(run("select count(*) from public.farm_v2_mutation"),"3");
 const short=seed();
 // Use DB time in the same command to avoid slow Windows process start
 // exhausting the short fixture grant before its successful initial lock.
 assert.throws(()=>run(`begin;
 update public.farm_v2_friend_batch_candidate_hold_v1
 SET valid_until_ms=floor(extract(epoch from clock_timestamp())*1000)+2500 WHERE operation_id='${short.a}';
 ${pending(short)}
 DO $require_entry$ BEGIN
 IF NOT public.farm_v2_friend_batch_lock_pair_candidate_v1('${marker}','dpl_farmFixture','dpl_coreFixture',
 '${actor}','${target}','${short.parent}','${short.key}','${short.kind}',${short.day},'${short.a}','${short.b}',
 (SELECT valid_until_ms FROM public.farm_v2_friend_batch_candidate_hold_v1 WHERE operation_id='${short.a}'))
 THEN RAISE EXCEPTION 'EXPECTED_INITIAL_CANDIDATE_LOCK'; END IF;
 END $require_entry$;
 ${receipt(short)}select pg_sleep(3);commit;`),/FARM_FRIEND_CANDIDATE_COMMIT_FENCED/);
 assert.equal(run("select count(*) from public.farm_v2_mutation"),"3");
 assert.equal(run("select count(*) from public.farm_v2_friend_batch_candidate_commit_v1"),"3");
 console.log("PASS PG16 candidate-only: native fake metadata denied, two authorized peers one marker, signed hold required, pair/env/day/permits fenced, rollback, exact concurrent retry, release waits and expiry aborts commit; no runtime grant.");
}finally{clearTimeout(timer);a.close();b.close();}
