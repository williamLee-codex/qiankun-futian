import assert from 'node:assert/strict';
import pg from 'pg';
import { attachRankEarnings, settledHarvestRank, writeFarmReceipt, readPublicFarmReceipt } from '../src/lib/farm-v2-rank-receipt';

async function main() {
 const port=Number(process.env.EARNINGS_PORT), password=process.env.EARNINGS_PW, database='earnings_0051_disposable';
 assert(password && Number.isInteger(port) && port>1023 && port<=65535);
 const pool=new pg.Pool({host:'127.0.0.1',port,database,user:'postgres',password});
 try {
 const binding=(await pool.query("select current_database() db, host(inet_server_addr()) ip, public.earnings_disposable_marker() marker")).rows[0];
 assert.deepEqual(binding,{db:database,ip:'127.0.0.1',marker:'earnings-0051-disposable-only'});
 const u='00000000-0000-4000-8000-000000000001', t=Date.now()-3600000, schema='f90mail_qa_rank';
 const q=(sql:string,args:any[]=[])=>pool.query(sql,args);
 const relation=schema+'.farm_v2_mutation';
 const period=(await q("select "+schema+".define_period('week','proof',$1,$2) id",[new Date(t-518400000),new Date(t+86400000)])).rows[0].id;
 await q("select "+schema+".define_period('season','proof',$1,$2)",[new Date(t-518400000),new Date(t+86400000)]);
 await q('select '+schema+'.register_participant($1,false)',[u]);
 await q('select '+schema+'.set_control(true,false)');
 await q('select '+schema+'.set_earnings_import(true,$1)',[new Date(t-3600000)]);
 async function synthetic(id:string,abort=false) {
  const tx=await pool.connect();
  try {
   await tx.query('begin');
   await tx.query('insert into '+relation+"(user_id,request_id,action,transaction_state) values($1,$2,'HARVEST:2','PENDING') on conflict do nothing",[u,id]);
   const prev=(await tx.query('select response,transaction_state from '+relation+' where user_id=$1 and request_id=$2 for update',[u,id])).rows[0];
   if(prev.transaction_state==='COMPLETED'){await tx.query('commit'); return readPublicFarmReceipt(prev.response);}
   const body=attachRankEarnings({creditedQuantity:18},[settledHarvestRank(u,id,t,'land:2',2,18,3)]);
   const saved=await writeFarmReceipt(body,()=>tx.query('select pg_advisory_xact_lock_shared(1712211002,17408)'));
   await tx.query('update '+relation+" set response=$3, transaction_state='COMPLETED' where user_id=$1 and request_id=$2",[u,id,JSON.stringify(saved)]);
   assert.equal((await q('select count(*)::int n from '+relation+' where request_id=$1',[id])).rows[0].n,0);
   if(abort) throw Error('rollback proof');
   await tx.query('commit');
   return body;
  } catch(err) {await tx.query('rollback');throw err;} finally{tx.release();}
 }
 const scoreCount=async()=>(await q('select count(*)::int n from '+schema+'.score_events')).rows[0].n;
 const importOne=async(id:string)=>(await q('select '+schema+'.import_earnings_receipt($1,$2) status',[u,id])).rows[0].status;
 delete process.env.FARM_V2_RANK_EARNINGS_CAPTURE;
 assert.deepEqual(await synthetic('disabled'),{creditedQuantity:18});
 assert.equal(await importOne('disabled'),'no_evidence');
 assert.equal(await scoreCount(),0);
 process.env.FARM_V2_RANK_EARNINGS_CAPTURE='1';
 await assert.rejects(synthetic('fail',true),/rollback proof/);
 assert.equal((await q('select count(*)::int n from '+relation+" where request_id='fail'")).rows[0].n,0);
 assert.equal(await importOne('fail'),'no_evidence');
 assert.equal(JSON.stringify(await synthetic('valid')),'{"creditedQuantity":18}');
 const saved=(await q('select response,transaction_state from '+relation+" where request_id='valid'")).rows[0];
 assert.equal(saved.transaction_state,'COMPLETED');
 assert.equal(saved.response._farmRankEarningsV1[0].points,495);
 const fence=await pool.connect();
 try {
  await fence.query('begin');
  await fence.query('select pg_advisory_xact_lock_shared(1712211002,17408)');
  assert.equal((await q('select pg_try_advisory_xact_lock(1712211002,17408) closed')).rows[0].closed,false);
 }finally{await fence.query('rollback');fence.release();}
 await assert.rejects(q('update '+schema+'.periods set finalized_at=ends_at where id=$1',[period]),(e:any)=>e.code==='55000');
 assert.equal(await importOne('valid'),'imported');
 assert.equal(await importOne('valid'),'already_handled');
 assert.deepEqual(await synthetic('valid'),{creditedQuantity:18});
 assert.equal(await scoreCount(),1);
 const e=(await q('select points::int points from '+schema+'.score_events')).rows[0];
 assert.equal(e.points,495);
 await q('update '+schema+'.periods set finalized_at=ends_at where id=$1',[period]);
 assert.equal((await q('select count(*)::int n from '+schema+'.reward_outbox')).rows[0].n,0);
 console.log('PASS real PostgreSQL synthetic receipt transaction: gate-off, rollback, no uncommitted visibility, lock conflict, pending close barrier, exact 495 points once, private replay, close, no rewards.');
 }finally{await pool.end();}
}
main().catch(e=>{console.error(e);process.exitCode=1});
