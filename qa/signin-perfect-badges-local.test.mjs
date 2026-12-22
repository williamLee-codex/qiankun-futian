import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const { PGlite } = await import(process.env.PGLITE_MODULE ?? "@electric-sql/pglite");
const db = new PGlite();
try {
  const original = await readFile(new URL("../lib/db/migrations/0014_farm_v2_production_incremental.sql", import.meta.url), "utf8");
  const migration = await readFile(new URL("../lib/db/migrations/0026_farm_v2_signin_perfect_badge_count.sql", import.meta.url), "utf8");
  const baseline = original.match(/create or replace function farm_v2_rewards\.signin_v21_progress\(player_id text, period integer\)[\s\S]*?^\$projection\$;/m)?.[0];
  assert.ok(baseline);
  await db.exec(`
    create role farm_v2_runtime;
    create role anon;
    create role authenticated;
    create schema farm_v2_rewards;
    grant usage on schema farm_v2_rewards to farm_v2_runtime;
    create table public.farm_v2_signin_cycles(user_id text, cycle_number integer, reward_snapshot jsonb, completed_at timestamptz, perfect_reward_claimed_at timestamptz);
    create table public.farm_v2_signin_perfect_badges(user_id text, cycle_number integer, primary key(user_id,cycle_number));
    alter table public.farm_v2_signin_perfect_badges enable row level security;
    create function farm_v2_rewards.signin_v21_catalog() returns jsonb language sql as $$ select '{"perfect":[{"fixture":true}]}'::jsonb $$;
    insert into public.farm_v2_signin_cycles values
      ('fixture-a',1,'{"perfect":{"a":1}}',now(),now()),
      ('fixture-a',2,'{"perfect":{"a":2}}',now(),null),
      ('fixture-b',1,'{"perfect":{"b":1}}',null,null);
    insert into public.farm_v2_signin_perfect_badges values ('fixture-a',1),('fixture-a',8),('fixture-c',1);
    ${baseline}
    revoke all on function farm_v2_rewards.signin_v21_progress(text,integer) from public;
  `);
  const status = async (id, cycle) => (await db.query("select farm_v2_rewards.signin_v21_progress($1,$2) as progress", [id, cycle])).rows[0].progress;
  const before = await status("fixture-a", 2);
  await db.exec(migration);
  assert.deepEqual(await status("fixture-a",2), {...before, perfectBadges: 2});
  assert.equal((await status("fixture-b",1)).perfectBadges, 0);
  assert.equal(await status("missing-cycle",1), null);
  const rights = (await db.query(`
    select role,
      has_table_privilege(role,'public.farm_v2_signin_perfect_badges','select') as ledger_read,
      has_function_privilege(role,'farm_v2_rewards.signin_v21_progress(text,integer)','execute') as projection_execute
    from unnest(array['farm_v2_runtime','anon','authenticated']) as role
  `)).rows;
  assert.equal(rights.length, 3);
  for (const {ledger_read, projection_execute} of rights) {
    assert.equal(ledger_read, false);
    assert.equal(projection_execute, false);
  }
  const {rows} = await db.query("select count(*)::int as count from public.farm_v2_signin_perfect_badges");
  assert.equal(rows[0].count, 3);
  console.log("PASS: exact private count, zero badge, unchanged existing projection and empty-cycle behavior, three unchanged ACLs, no ledger mutation");
} finally { await db.close(); }
