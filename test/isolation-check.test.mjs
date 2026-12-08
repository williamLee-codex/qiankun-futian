import { test } from 'node:test';
import assert from 'node:assert/strict';
import { farmDatabaseConfig } from '../lib/db/src/connection-config.ts';
import { createHandler } from '../api/isolation-check.mjs';

const host='ep-farm-preview-123456.c-5.ap-southeast-1.aws.neon.tech';
const roleUrl='postgresql://farm_v2_runtime:placeholder@'+host+'/neondb?sslmode=verify-full';
const old='postgresql://farm_v2_runtime.ijguwqserwiufpxizgzy:placeholder@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres';
const env={ VERCEL:'1', VERCEL_ENV:'preview',FARM_V2_ENTRY_ENABLED:'0',FARM_V2_TALISMAN_PREVIEW_CHECK:'1',FARM_V2_PREVIEW_DB_HOST:host,FARM_V2_PREVIEW_DB_NAME:'neondb',DATABASE_URL:roleUrl };
function response(){return {code:0,body:null,setHeader(){},status(c){this.code=c;return this},json(b){this.body=b}}}
const passing={role:'farm_v2_runtime',tls:true,protection:true,debit_rpc:true,balance_rpc:true,direct_debit_denied:true};
test('verified connection uses only the exact dedicated endpoint, runtime role, strict TLS',async()=>{const r=response();await createHandler(env,async config=>{assert.equal(new URL(config.connectionString).hostname,host);assert.equal(config.ssl.rejectUnauthorized,true);assert.equal(config.ssl.ca,undefined);return {connection:{stream:{encrypted:true,authorized:true}},query:async()=>({rows:[passing]}),end:async()=>{}};})({method:'GET'},r);assert.equal(r.code,200)});
for (const [name,overrides] of Object.entries({
  production:{VERCEL_ENV:'production'}, 'old agent fallback':{DATABASE_URL:undefined},
  'old agent configured':{DATABASE_URL:old},
  'production db':{DATABASE_URL:old.replace('ijguwqserwiufpxizgzy','qowjznvinqoxekiyjyvy')},
  'wrong endpoint':{DATABASE_URL:roleUrl.replace('ep-farm-preview-123456','ep-farm-other-123456')},
  'wrong role':{DATABASE_URL:roleUrl.replace('farm_v2_runtime','neondb_owner')},
  'wrong database':{DATABASE_URL:roleUrl.replace('/neondb','/other')},
  'insecure TLS':{DATABASE_URL:roleUrl.replace('verify-full','disable')},
  'query override':{DATABASE_URL:roleUrl+'&host=localhost'},
  'proxy host':{DATABASE_URL:roleUrl.replace('.neon.tech','.neon.tech.attacker.invalid')},
  'public entry':{FARM_V2_ENTRY_ENABLED:'1'}
}))test('blocks '+name+' before connecting',async()=>{let attempts=0;const r=response();await createHandler({...env,...overrides},async()=>{attempts++;throw Error()})({method:'GET'},r);assert.notEqual(r.code,200);assert.equal(attempts,0)});
test('old isolated mode cannot reconnect to Agent even with old flags',async()=>{let attempts=0;let r=response();await createHandler({...env,FARM_V2_TALISMAN_PREVIEW_CHECK:undefined,FARM_DB_CONNECTION_MODE:'session',FARM_V2_ATOMIC_POT_ENABLED:'0'},async()=>{attempts++;throw Error()})({method:'GET'},r);assert.equal(r.code,404);assert.equal(attempts,0)});
test('write methods do not connect',async()=>{let attempts=0;let r=response();await createHandler(env,async()=>{attempts++;throw Error()})({method:'POST'},r);assert.equal(r.code,405);assert.equal(attempts,0)});
test('driver failures expose no credentials',async()=>{let r=response();await createHandler(env,async()=>{throw Error('password=do-not-print')})({method:'GET'},r);assert.equal(r.code,503);assert.deepEqual(r.body,{status:'not_ready'})});

test('runtime does not fall back to the shared database on Preview', () => {
  assert.throws(() => farmDatabaseConfig({
    NODE_ENV: 'production', VERCEL_ENV: 'preview',
    DATABASE_URL: 'postgresql://farm_v2_runtime:dummy@unrelated.invalid/postgres',
  }), /FARM_PREVIEW_DATABASE_ISOLATION_REQUIRED/);
});
test('dedicated Preview runtime validates TLS and leaves the production binding independent', () => {
  const host = 'ep-farm-preview-demo.c-5.ap-southeast-1.aws.neon.tech';
  const previewOnly = {
    FARM_V2_PREVIEW_DB_HOST: host, FARM_V2_PREVIEW_DB_NAME: 'neondb',

  };
  const base = {
    NODE_ENV: 'production', FARM_DB_CONNECTION_MODE: 'direct',
    DATABASE_URL: 'postgresql://farm_v2_runtime:dummy@production.invalid/postgres?sslmode=verify-full',
    ...previewOnly,
  };
  for (const [environment, expected] of [['preview',host], ['production','production.invalid']]) {
    const config = farmDatabaseConfig({...base, VERCEL_ENV:environment, ...(environment==='preview' ? {DATABASE_URL:'postgresql://farm_v2_runtime:dummy@'+host+'/neondb?sslmode=verify-full'} : {})});
    assert.equal(new URL(config.connectionString).hostname, expected);
    assert.deepEqual(config.ssl,{rejectUnauthorized:true});
  }
});

test('probe requires observed authenticated client TLS, not a DB-side flag',async()=>{const r=response();await createHandler(env,async()=>({connection:{stream:{encrypted:true,authorized:false}},query:async()=>({rows:[passing]}),end:async()=>{}}))({method:'GET'},r);assert.equal(r.code,503);assert.equal(r.body.checks.tls,false)});
