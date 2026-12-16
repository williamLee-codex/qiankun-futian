import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHandler } from '../api/isolation-check.mjs';
const valid={VERCEL_ENV:'preview',FARM_V2_ENTRY_ENABLED:'0',FARM_V2_ATOMIC_POT_ENABLED:'0',FARM_DB_CONNECTION_MODE:'session',DATABASE_URL:'postgresql://farm_v2_runtime.ijguwqserwiufpxizgzy:placeholder@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres?sslmode=verify-full'};
function response(){return {code:0,body:null,setHeader(){},status(c){this.code=c;return this},json(b){this.body=b}}}
for(const [name,override] of [['production',{VERCEL_ENV:'production'}],['open entry',{FARM_V2_ENTRY_ENABLED:'1'}],['wrong database',{DATABASE_URL:valid.DATABASE_URL.replace('ijguwqserwiufpxizgzy','qowjznvinqoxekiyjyvy')}],['transaction mode',{FARM_DB_CONNECTION_MODE:'transaction'}]]){
 test(`reject ${name} before acquiring credentials`,async()=>{let calls=0;const h=createHandler({...valid,...override},()=>{calls++;throw Error('must not connect')});const r=response();await h({method:'GET'},r);assert.equal(r.code,404);assert.equal(calls,0)});
}
test('reject write methods',async()=>{let calls=0;const r=response();await createHandler(valid,()=>calls++)({method:'POST'},r);assert.equal(r.code,405);assert.equal(calls,0)});
test('driver failures never expose secrets',async()=>{const r=response();await createHandler(valid,()=>{throw Error('password=do-not-expose')})({method:'GET'},r);assert.equal(r.code,503);assert.deepEqual(r.body,{status:'not_ready'});assert.ok(!JSON.stringify(r.body).includes('password'))});

const neonEnv = {
  VERCEL_ENV:'preview', VERCEL_PROJECT_ID:'prj_yHLoOaazys2QKouxgRwWox4czYRy',
  VERCEL_GIT_COMMIT_REF:'xiaowei/farm-v2-transactions-20261216',
  FARM_V2_HOSTED_NEON_CHECK:'1', FARM_V2_ENTRY_ENABLED:'0', FARM_V2_ATOMIC_POT_ENABLED:'0',
  FARM_DB_CONNECTION_MODE:'direct', FARM_V2_PREVIEW_DB_HOST:'ep-farm-test.c-2.ap-southeast-1.aws.neon.tech',
  DATABASE_URL:'postgresql://farm_v2_runtime:placeholder@ep-farm-test.c-2.ap-southeast-1.aws.neon.tech/neondb?sslmode=verify-full&channel_binding=require',
};
for (const [name, override] of [
  ['Production', {VERCEL_ENV:'production'}],
  ['project', {VERCEL_PROJECT_ID:'prj_0QZ4HyWNmMYkb1pgB4QJnTTDjmLL'}],
  ['branch', {VERCEL_GIT_COMMIT_REF:'main'}],
  ['feature enabled', {FARM_V2_ENTRY_ENABLED:'1'}],
  ['role', {DATABASE_URL:neonEnv.DATABASE_URL.replace('farm_v2_runtime','neondb_owner')}],
  ['pooler', {FARM_V2_PREVIEW_DB_HOST:neonEnv.FARM_V2_PREVIEW_DB_HOST.replace('.c-2','-pooler.c-2'),DATABASE_URL:neonEnv.DATABASE_URL.replace('.c-2','-pooler.c-2')}],
  ['mismatched host', {FARM_V2_PREVIEW_DB_HOST:'ep-other.c-2.ap-southeast-1.aws.neon.tech'}],
  ['insecure SSL option', {DATABASE_URL:neonEnv.DATABASE_URL+'&sslmode=disable'}],
  ['URL startup options', {DATABASE_URL:neonEnv.DATABASE_URL+'&options=anything'}],
]) {
  test('Neon refuses '+name+' before connecting',async()=>{
    let calls=0; const r=response();
    await createHandler({...neonEnv,...override},()=>{calls++;throw Error('must not connect')})({method:'GET'},r);
    assert.equal(r.code,404); assert.equal(calls,0);
  });
}
test('Neon performs only a read-only metadata check over a strictly verified direct connection',async()=>{
  const r=response(); const statements=[]; let closed=0;
  const row={database_ok:true,role_ok:true,tls_ok:true,read_only:true,restricted:true,base_tables:true,no_wallet_writes:true};
  await createHandler(neonEnv,async(config)=>{
    assert.equal(config.ssl.rejectUnauthorized,true);
    assert.equal(config.enableChannelBinding,true);
    assert.equal(new URL(config.connectionString).search,'');
    return {connection:{stream:{encrypted:true,authorized:true}},async query(sql){statements.push(sql);return {rows:[row]};},async end(){closed++;}};
  })({method:'GET'},r);
  assert.equal(r.code,200);
  assert.deepEqual(r.body,{status:'pass',checks:{...row,backend_tls:true}});
  assert.equal(statements[0],'BEGIN READ ONLY');
  assert.match(statements[1],/pg_stat_ssl/);
  assert.equal(statements[2],'ROLLBACK');
  assert.equal(closed,1);
});
test('Neon exposes no driver or database details on checks that return an unsafe row',async()=>{
  const r=response();
  await createHandler(neonEnv,async()=>({async query(){return {rows:[{database_ok:true,restricted:false,diagnostic:'must stay private'}]};},async end(){}}))({method:'GET'},r);
  assert.equal(r.code,503);
  assert.equal(r.body.status,'not_ready');
  assert.ok(!JSON.stringify(r.body).includes('private'));
});

test('Neon rejects non-GET without opening a connection',async()=>{
  const r=response(); let connected=false;
  await createHandler(neonEnv,async()=>{connected=true})({method:'POST'},r);
  assert.equal(r.code,405); assert.equal(connected,false);
});
test('Neon rolls back and closes after a catalog error without printing driver details',async()=>{
  const r=response(); const calls=[];
  await createHandler(neonEnv,async()=>({
    async query(sql){calls.push(sql);if(sql.includes('pg_stat_ssl'))throw Error('private detail');return {rows:[]}},
    async end(){calls.push('closed')},
  }))({method:'GET'},r);
  assert.equal(r.code,503); assert.deepEqual(r.body,{status:'not_ready'});
  assert.deepEqual([calls[0],...calls.slice(-2)],['BEGIN READ ONLY','ROLLBACK','closed']);
});

test('Neon measures TLS at the client transport rather than at the proxy-to-Postgres hop',async()=>{
  const r=response();
  const row={database_ok:true,role_ok:true,tls_ok:false,read_only:true,restricted:true,base_tables:true,no_wallet_writes:true};
  await createHandler(neonEnv,async()=>({
    connection:{stream:{encrypted:true,authorized:true}},
    async query(){return {rows:[row]};},async end(){},
  }))({method:'GET'},r);
  assert.equal(r.code,200);
  assert.equal(r.body.checks.tls_ok,true);
  assert.equal(r.body.checks.backend_tls,false);
});
test('A DB-side TLS flag cannot substitute for the verified client TLS socket',async()=>{
  const r=response();
  const row={database_ok:true,role_ok:true,tls_ok:true,read_only:true,restricted:true,base_tables:true,no_wallet_writes:true};
  await createHandler(neonEnv,async()=>({
    connection:{stream:{encrypted:true,authorized:false}},
    async query(){return {rows:[row]};},async end(){},
  }))({method:'GET'},r);
  assert.equal(r.code,503);
  assert.equal(r.body.checks.tls_ok,false);
});
