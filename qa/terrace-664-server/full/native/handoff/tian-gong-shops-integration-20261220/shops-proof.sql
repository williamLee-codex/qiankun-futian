-- 仙果寶閣 / 仙緣珍藏 integration check. Read-only on approved values: the
-- catalogue rows are compared with the client table, never rewritten.
BEGIN;
SET LOCAL farm_v2.terrace_isolated='synthetic-proof-only';
CREATE FUNCTION pg_temp.expect(p_ok boolean, p_label text) RETURNS void
LANGUAGE plpgsql AS $$ BEGIN
  IF p_ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'TERRACE_SHOPS_PROOF_FAILED: %', p_label; END IF;
END $$;

DO $cases$
DECLARE
  t1 uuid:='11111111-1111-4111-8111-111111111111';
  a  uuid:='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  w  date:='2026-12-14';
  at timestamptz:='2026-12-15 12:00:00+08';
  sku record; r jsonb; again jsonb; n integer; bal jsonb;
BEGIN
  DELETE FROM farm_v2_terrace.fruit_shop_orders;
  DELETE FROM farm_v2_terrace.treasure_display_edits;
  DELETE FROM farm_v2_terrace.treasure_ownership;
  DELETE FROM farm_v2_terrace.base_fruit_grants WHERE actor_id=a;
  DELETE FROM farm_v2_terrace.layer_clears WHERE team_id=t1;
  DELETE FROM farm_v2_terrace.members WHERE team_id=t1;
  DELETE FROM farm_v2_terrace.week_runs WHERE team_id=t1;

  INSERT INTO farm_v2_terrace.week_runs(team_id,week_key,scenes,sealed,layer,effective_progress)
  VALUES (t1,w,ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[],true,1,0);
  INSERT INTO farm_v2_terrace.members(team_id,week_key,actor_id,joined_at) VALUES (t1,w,a,at);
  INSERT INTO farm_v2_terrace.layer_clears(team_id,week_key,layer,cleared_at) VALUES (t1,w,1,at);
  INSERT INTO farm_v2_terrace.base_fruit_grants(team_id,week_key,layer,actor_id,zhu,bodhi,creation)
  VALUES (t1,w,1,a,20000,10000,4000);

  -- 1. The shop reads the balance from receipts only.
  bal:=farm_v2_terrace.fruit_shop_balance_at(a,at);
  PERFORM pg_temp.expect((bal->>'zhuguo')::int=20000,'balance from grants');

  -- 2. Buying a piece item delivers it and records exactly one order.
  SELECT * INTO sku FROM farm_v2_terrace.fruit_shop_catalog WHERE piece IS NOT NULL ORDER BY ordinal LIMIT 1;
  r:=farm_v2_terrace.redeem_fruit_shop_at(a,'11111111-2222-4333-8444-555555555501'::uuid,sku.sku,1,at);
  PERFORM pg_temp.expect(r->>'status'='ok','shop order ok');
  PERFORM pg_temp.expect(r->>'piece'=sku.piece,'order delivers the catalogue piece');
  PERFORM pg_temp.expect((SELECT count(*) FROM farm_v2_terrace.fruit_shop_orders)=1,'one order row');
  PERFORM pg_temp.expect((SELECT count(*) FROM farm_v2_terrace.treasure_ownership WHERE actor_id=a)=1,'one ownership row');
  bal:=farm_v2_terrace.fruit_shop_balance_at(a,at);
  PERFORM pg_temp.expect((bal->>'zhuguo')::int=20000-sku.zhu,'zhu debited once');

  -- 3. Resending the same request returns the first receipt and charges nothing.
  again:=farm_v2_terrace.redeem_fruit_shop_at(a,'11111111-2222-4333-8444-555555555501'::uuid,sku.sku,1,at);
  PERFORM pg_temp.expect(again=r,'replay returns the identical receipt');
  PERFORM pg_temp.expect((SELECT count(*) FROM farm_v2_terrace.fruit_shop_orders)=1,'replay adds no order');
  bal:=farm_v2_terrace.fruit_shop_balance_at(a,at);
  PERFORM pg_temp.expect((bal->>'zhuguo')::int=20000-sku.zhu,'replay debits nothing');

  -- 4. The same request id with another sku is a conflict, not a second order.
  again:=farm_v2_terrace.redeem_fruit_shop_at(a,'11111111-2222-4333-8444-555555555501'::uuid,
    'spirit-beast-food',1,at);
  PERFORM pg_temp.expect(again->>'status'='request_conflict','request id is bound to its sku');
  PERFORM pg_temp.expect((SELECT count(*) FROM farm_v2_terrace.fruit_shop_orders)=1,'conflict adds no order');

  -- 5. An owned piece cannot be bought twice.
  again:=farm_v2_terrace.redeem_fruit_shop_at(a,'11111111-2222-4333-8444-555555555502'::uuid,sku.sku,1,at);
  PERFORM pg_temp.expect(again->>'status'='stock_unavailable','owned piece is not sold twice');

  -- 6. 仙緣珍藏: one edit per request, replay is stable, slots are 1..3.
  r:=farm_v2_terrace.set_treasure_at(a,'22222222-3333-4444-8555-666666666601'::uuid,1,sku.piece,at);
  PERFORM pg_temp.expect(r->>'status'='ok','display edit ok');
  again:=farm_v2_terrace.set_treasure_at(a,'22222222-3333-4444-8555-666666666601'::uuid,1,sku.piece,at);
  PERFORM pg_temp.expect(again=r,'display replay returns the same receipt');
  PERFORM pg_temp.expect((SELECT count(*) FROM farm_v2_terrace.treasure_display_edits)=1,'replay adds no edit');
  PERFORM pg_temp.expect((farm_v2_terrace.treasure_snapshot_at(a,at)->'display'->>0)=sku.piece,'slot 1 holds the piece');
  again:=farm_v2_terrace.set_treasure_at(a,'22222222-3333-4444-8555-666666666602'::uuid,4,sku.piece,at);
  PERFORM pg_temp.expect(again->>'status'<>'ok','slot 4 is refused');
  again:=farm_v2_terrace.set_treasure_at(a,'22222222-3333-4444-8555-666666666603'::uuid,2,'06',at);
  PERFORM pg_temp.expect(again->>'status'<>'ok','an unowned piece is refused');

  -- 7. The three-entry display still reports three slots after the edits.
  PERFORM pg_temp.expect(jsonb_array_length(farm_v2_terrace.treasure_snapshot_at(a,at)->'display')=3,'three display slots');
END $cases$;
COMMIT;
SELECT 'TERRACE_SHOPS_PROOF_OK' AS result;
