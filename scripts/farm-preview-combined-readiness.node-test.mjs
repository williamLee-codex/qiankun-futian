import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inspectFarmPreview } from './farm-preview-combined-readiness.mjs';

const host = 'ep-farm-qa.us-east-1.aws.neon.tech';
const env = { VERCEL_ENV:'preview', FARM_V2_ENTRY_ENABLED:'0', FARM_V2_PREVIEW_DB_HOST:host,
  FARM_V2_PREVIEW_DB_NAME:'farm_test', DATABASE_URL:`postgres://farm_v2_runtime:test-only@${host}/farm_test?sslmode=require` };
const didNotConnect = () => assert.fail('No connection allowed outside approved binding');

test('production, enabled entry, wrong role and unexpected hostname never connect', async () => {
  for (const candidate of [
    {...env, VERCEL_ENV:'production'},
    {...env, FARM_V2_ENTRY_ENABLED:'1'},
    {...env, DATABASE_URL:env.DATABASE_URL.replace('farm_v2_runtime','wrong_role')},
    {...env, DATABASE_URL:env.DATABASE_URL.replace(host,'ep-other.us-east-1.aws.neon.tech')},
  ]) assert.deepEqual(await inspectFarmPreview(candidate, didNotConnect), { status:'binding_not_verified' });
});
test('only a verified TLS peer receives a SELECT for catalog release checks', async () => {
  let queried = false, ended = false;
  const actual = await inspectFarmPreview(env, async config => {
    assert.deepEqual(config.ssl,{rejectUnauthorized:true});
    assert.deepEqual(new URL(config.connectionString).search,'');
    return {connection:{stream:{encrypted:true,authorized:true}},
      query:async (sql, values) => {
        queried=true;
        assert.match(sql,/^SELECT /);
        assert.match(sql,/pg_catalog\.pg_proc/);
        assert.match(sql,/pg_catalog\.pg_namespace/);
        assert.match(sql,/pg_catalog\.oidvectortypes/);
        assert.doesNotMatch(sql,/to_regprocedure/);
        assert.deepEqual(values,['farm_test']);
        return {rows:[{ dedicated_runtime:true, ordinary_mail:false, crystal_mail:true,
          earth_voucher:true, rank_upgrade:false, rank_balance:false, ignored:'not reflected', rank_balance_installed:true, inbox_core:true, owner_binding:true }]};
      }, end:async()=>{ended=true;} };
  });
  assert.ok(queried && ended);
  assert.deepEqual(actual,{status:'schema_incomplete',checks:{ordinary_mail:false,crystal_mail:true,
    earth_voucher:true,rank_upgrade:false,rank_balance:false},
    installed:{ordinary_mail:false,crystal_mail:false,earth_voucher:false,rank_upgrade:false,rank_balance:true},
    prerequisites:{inbox_core:true,owner_binding:true,eligible_paid:false,consumables_base:false}});
});
test('a rejected TLS or connection error returns a constant without exposing details', async () => {
  assert.deepEqual(await inspectFarmPreview(env,async()=>({connection:{stream:{encrypted:true,authorized:false}},
    query:didNotConnect,end:async()=>{}})),{status:'connection_not_verified'});
  assert.deepEqual(await inspectFarmPreview(env,async()=>{throw Error(env.DATABASE_URL);}),{status:'connection_not_verified'});
});
