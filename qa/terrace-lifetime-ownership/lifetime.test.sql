BEGIN;
CREATE FUNCTION public.fail_test_ownership() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF current_setting('terrace.owner_test_fail',true)='yes' THEN
  IF NOT EXISTS(SELECT FROM public.farm_v2_terrace_fruit_orders WHERE user_id=NEW.user_id AND piece=NEW.piece)
  THEN RAISE EXCEPTION 'TEST_FAILPOINT_TOO_EARLY'; END IF;
  RAISE EXCEPTION 'TEST_OWNERSHIP_WRITE_FAILURE';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER fail_test_ownership BEFORE INSERT ON public.farm_v2_terrace_treasure_ownership
 FOR EACH ROW EXECUTE FUNCTION public.fail_test_ownership();
DO $$
DECLARE a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); c uuid:=gen_random_uuid(); k uuid:=gen_random_uuid();
 f uuid:=gen_random_uuid(); r jsonb; got jsonb; before jsonb; t timestamptz:='2026-01-01 00:00Z';
BEGIN
 INSERT INTO public.farm_v2_terrace_fruit_grants(user_id,zhu,bodhi,creation,source)
 VALUES(a,5000,3000,1000,'fixture'),(b,5000,3000,1000,'fixture'),(c,5000,3000,1000,'fixture');
 r:=public.farm_v2_terrace_fruit_shop_order(a,k,'amethyst-tree',1);
 IF r->'cost' IS DISTINCT FROM '{"zhu":860,"bodhi":430,"creation":140}'::jsonb
 OR NOT EXISTS(SELECT FROM public.farm_v2_terrace_treasure_ownership o JOIN public.farm_v2_terrace_fruit_orders q USING(user_id,piece)
 WHERE q.request_id=k AND o.acquired_at=q.ordered_at) THEN RAISE EXCEPTION 'ATOMIC_ORDER_OWNERSHIP'; END IF;
 IF NOT (public.farm_v2_terrace_treasure_snapshot(a)->'owned') @> '["01"]'::jsonb THEN RAISE EXCEPTION 'OWNERSHIP_SNAPSHOT'; END IF;
 PERFORM public.farm_v2_terrace_treasure_display_edit(a,gen_random_uuid(),1,'01');
 BEGIN
  PERFORM public.farm_v2_terrace_fruit_shop_order(b,gen_random_uuid(),'amethyst-tree',2);
  RAISE EXCEPTION 'MULTIUNIT_LIFETIME_ACCEPTED';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'FARM_FRUIT_PIECE_QUANTITY' THEN RAISE; END IF; END;
 got:=public.farm_v2_terrace_fruit_shop_order(a,k,'amethyst-tree',1);
 IF got IS DISTINCT FROM r THEN RAISE EXCEPTION 'REPLAY_CHANGED'; END IF;
 BEGIN
  PERFORM public.farm_v2_terrace_fruit_shop_order(a,k,'nine-dragon-ding',1);
  RAISE EXCEPTION 'MISMATCH_NOT_REJECTED';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'FARM_FRUIT_REQUEST_CONFLICT' THEN RAISE; END IF; END;
 BEGIN
  PERFORM public.farm_v2_terrace_fruit_shop_order(a,k,'amethyst-tree',2);
  RAISE EXCEPTION 'MISMATCH_NOT_REJECTED';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'FARM_FRUIT_REQUEST_CONFLICT' THEN RAISE; END IF; END;
 before:=public.farm_v2_terrace_fruit_shop_balance_at(a,clock_timestamp());
 BEGIN
  PERFORM set_config('terrace.owner_test_fail','yes',true);
  PERFORM public.farm_v2_terrace_fruit_shop_order(a,f,'nine-dragon-ding',1);
  RAISE EXCEPTION 'TEST_FAILPOINT_NOT_REACHED';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'TEST_OWNERSHIP_WRITE_FAILURE' THEN RAISE; END IF; END;
 IF public.farm_v2_terrace_fruit_shop_balance_at(a,clock_timestamp()) IS DISTINCT FROM before
 OR EXISTS(SELECT FROM public.farm_v2_terrace_fruit_orders WHERE request_id=f)
 OR EXISTS(SELECT FROM public.farm_v2_terrace_treasure_ownership WHERE user_id=a AND piece='02')
 THEN RAISE EXCEPTION 'PARTIAL_DEBIT'; END IF;
 INSERT INTO public.farm_v2_terrace_treasure_ownership VALUES(b,'01',t);
 INSERT INTO public.farm_v2_terrace_fruit_orders VALUES(c,gen_random_uuid(),'amethyst-tree',1,860,430,140,'lifetime','01',t,'{}');
 BEGIN
  PERFORM public.farm_v2_terrace_fruit_shop_order(b,gen_random_uuid(),'amethyst-tree',1);
  RAISE EXCEPTION 'EXISTING_OWNER_ACCEPTED';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'FARM_FRUIT_PIECE_OWNED' THEN RAISE; END IF; END;
 BEGIN
  PERFORM public.farm_v2_terrace_fruit_shop_order(c,gen_random_uuid(),'amethyst-tree',1);
  RAISE EXCEPTION 'HISTORICAL_PAYMENT_ACCEPTED';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'FARM_FRUIT_STOCK_EXHAUSTED' THEN RAISE; END IF; END;
 IF (SELECT count(*) FROM public.farm_v2_terrace_fruit_orders WHERE user_id IN(b,c))<>1
 OR (SELECT acquired_at FROM public.farm_v2_terrace_treasure_ownership WHERE user_id=b AND piece='01') IS DISTINCT FROM t
 OR EXISTS(SELECT FROM public.farm_v2_terrace_treasure_ownership WHERE user_id=c)
 THEN RAISE EXCEPTION 'HISTORICAL_MUTATION'; END IF;
 SELECT public.farm_v2_terrace_fruit_shop_order(a,gen_random_uuid(),sku,1) INTO got
 FROM public.farm_v2_terrace_fruit_catalog WHERE ordinal=1;
 IF got->>'status' IS DISTINCT FROM 'ordered' OR got->>'piece' IS NOT NULL
 OR (SELECT count(*) FROM public.farm_v2_terrace_treasure_ownership WHERE user_id=a)<>1 THEN RAISE EXCEPTION 'NON_LIFETIME_CHANGED'; END IF;
 RAISE NOTICE 'PASS exact debit plus ownership, keyed replay/conflicts, failed ownership rollback, historical/owned no charge, ordinary SKU unchanged';
END $$;
ROLLBACK;
