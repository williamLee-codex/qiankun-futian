-- Proof for 0021: a lifetime piece order grants 仙緣珍藏 ownership in the same
-- transaction as the charge, replays without a second charge, and refuses a
-- second purchase. Run as farm_v2_runtime so the grants are exercised too.
--   psql -v ON_ERROR_STOP=1 -f treasure-ownership-on-order.proof.sql
BEGIN;
SET LOCAL ROLE farm_v2_runtime;

DO $$
DECLARE
  a uuid := '11111111-1111-4111-8111-111111111111';
  r1 uuid := gen_random_uuid();
  rec jsonb;
  snap jsonb;
  bal jsonb;
BEGIN
  INSERT INTO public.farm_v2_terrace_fruit_grants (user_id,zhu,bodhi,creation,source)
  VALUES (a,100000,50000,20000,'qa-proof');

  rec := public.farm_v2_terrace_fruit_shop_order(a,r1,'amethyst-tree',1);
  IF rec->>'piece' IS DISTINCT FROM '01' THEN RAISE EXCEPTION 'P01_RECEIPT %', rec; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.farm_v2_terrace_treasure_ownership WHERE user_id=a AND piece='01')
  THEN RAISE EXCEPTION 'P02_OWNERSHIP_MISSING'; END IF;
  snap := public.farm_v2_terrace_treasure_snapshot(a);
  IF NOT (snap->'owned') @> '["01"]'::jsonb THEN RAISE EXCEPTION 'P03_SNAPSHOT %', snap; END IF;

  bal := public.farm_v2_terrace_fruit_shop_balance_at(a,now());
  IF public.farm_v2_terrace_fruit_shop_order(a,r1,'amethyst-tree',1) IS DISTINCT FROM rec
  THEN RAISE EXCEPTION 'P04_REPLAY'; END IF;
  IF (SELECT count(*) FROM public.farm_v2_terrace_fruit_orders WHERE user_id=a) <> 1
  THEN RAISE EXCEPTION 'P05_DOUBLE_ORDER'; END IF;
  IF public.farm_v2_terrace_fruit_shop_balance_at(a,now()) IS DISTINCT FROM bal
  THEN RAISE EXCEPTION 'P06_DOUBLE_CHARGE'; END IF;

  BEGIN
    PERFORM public.farm_v2_terrace_fruit_shop_order(a,gen_random_uuid(),'amethyst-tree',1);
    RAISE EXCEPTION 'P07_OWNED_NOT_REFUSED';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%FARM_FRUIT_PIECE_OWNED%' THEN RAISE; END IF;
  END;
  IF (SELECT count(*) FROM public.farm_v2_terrace_fruit_orders WHERE user_id=a) <> 1
  THEN RAISE EXCEPTION 'P08_OWNED_WROTE_ORDER'; END IF;

  BEGIN
    PERFORM public.farm_v2_terrace_fruit_shop_order(a,gen_random_uuid(),'dao-wheel',2);
    RAISE EXCEPTION 'P09_QTY_NOT_REFUSED';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%FARM_FRUIT_PIECE_QUANTITY%' THEN RAISE; END IF;
  END;

  rec := public.farm_v2_terrace_fruit_shop_order(a,gen_random_uuid(),'spirit-beast-food',2);
  IF rec->>'piece' IS NOT NULL THEN RAISE EXCEPTION 'P10_TALISMAN_PIECE'; END IF;
  IF (SELECT count(*) FROM public.farm_v2_terrace_treasure_ownership WHERE user_id=a) <> 1
  THEN RAISE EXCEPTION 'P11_SPURIOUS_OWNERSHIP'; END IF;

  snap := public.farm_v2_terrace_treasure_display_edit(a,gen_random_uuid(),1,'01');
  IF snap->'slots'->>0 IS DISTINCT FROM '01' THEN RAISE EXCEPTION 'P12_DISPLAY %', snap; END IF;
END $$;

RESET ROLE;

-- Pre-fix state: the order was charged and recorded, the ownership row never
-- existed. The migration backfill must restore it.
DO $$
DECLARE
  a uuid := '11111111-1111-4111-8111-111111111111';
BEGIN
  INSERT INTO public.farm_v2_terrace_fruit_orders
    (user_id,request_id,sku,quantity,zhu,bodhi,creation,period_key,piece,receipt)
  VALUES (a,gen_random_uuid(),'nine-dragon-ding',1,1510,760,250,'lifetime','02',
    jsonb_build_object('status','ordered','sku','nine-dragon-ding','piece','02'));
  IF EXISTS (SELECT 1 FROM public.farm_v2_terrace_treasure_ownership WHERE user_id=a AND piece='02')
  THEN RAISE EXCEPTION 'P13_PREFIX_STATE_UNEXPECTED'; END IF;

  INSERT INTO public.farm_v2_terrace_treasure_ownership (user_id,piece,acquired_at)
  SELECT o.user_id,o.piece,min(o.ordered_at) FROM public.farm_v2_terrace_fruit_orders o
   WHERE o.piece IS NOT NULL GROUP BY o.user_id,o.piece
  ON CONFLICT (user_id,piece) DO NOTHING;
  IF NOT EXISTS (SELECT 1 FROM public.farm_v2_terrace_treasure_ownership WHERE user_id=a AND piece='02')
  THEN RAISE EXCEPTION 'P14_BACKFILL'; END IF;
  IF (SELECT count(*) FROM public.farm_v2_terrace_treasure_ownership WHERE user_id=a) <> 2
  THEN RAISE EXCEPTION 'P15_BACKFILL_DUPLICATED'; END IF;

  RAISE NOTICE 'PROOF OK';
END $$;

ROLLBACK;
