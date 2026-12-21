import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { hash } from './farm-v2-production-authority.mjs';

const map = JSON.parse(readFileSync(new URL('../lib/db/production-migration-map.json', import.meta.url)));

test('every registered migration matches its file and keeps registry order', () => {
  map.migrations.forEach((entry, index) => {
    assert.equal(entry.id, String(index + 1).padStart(4, '0'), 'registry ids stay sequential');
    assert.match(entry.version, /^\d{14}$/);
    const source = readFileSync(new URL('../' + entry.file, import.meta.url), 'utf8');
    assert.equal(hash(source), entry.sha256, `${entry.file} drifted from its registered hash`);
    if (index > 0) assert.ok(entry.version > map.migrations[index - 1].version, 'versions increase');
    assert.equal(entry.executionAuthorized, false, 'no migration is pre-authorized');
  });
});

test('the farm batch migrations are registered with their targets', () => {
  const byFile = Object.fromEntries(map.migrations.map(entry => [entry.file, entry]));
  const batch = [
    ['0015_farm_v2_terrace_fruit_shop.sql', 'farm_v2_terrace_fruit_catalog'],
    ['0016_farm_v2_terrace_treasure_display.sql', 'farm_v2_terrace_treasure_ownership'],
    ['0017_farm_v2_merit.sql', 'farm_v2_merit_donations'],
    ['0018_farm_v2_random_pot.sql', 'farm_v2_random_pot_redemptions'],
    ['0020_farm_v2_task_events.sql', 'farm_v2_task_events'],
  ];
  for (const [file, target] of batch) {
    const entry = byFile[`lib/db/migrations/${file}`];
    assert.ok(entry, `${file} is registered`);
    assert.ok(entry.targets.includes(target), `${file} declares ${target}`);
  }
  const atomic = byFile['lib/db/migrations/0019_farm_v2_random_pot_atomic.sql'];
  assert.ok(atomic.functions.includes('public.farm_v2_random_pot_redeem(uuid,uuid,text,integer)'));
  assert.equal(byFile['lib/db/migrations/0021_farm_v2_mail.sql'], undefined);
});

test('no migration registers a duplicate wallet or warehouse ledger', () => {
  const forbidden = /(^|\.)(wallets|wallet_balances|ledger|inventory)$/;
  for (const entry of map.migrations.slice(4)) {
    for (const target of entry.targets) {
      assert.ok(!forbidden.test(target), `${entry.file} must not create ${target}`);
    }
  }
});
