BEGIN;
DO $$
DECLARE ref_name text; checks int;
BEGIN
 IF NOT farm_v2_terrace.tian_gong_isolated() OR to_regclass('farm_v2_terrace.tian_gong_fruit_carry') IS NULL
 OR to_regprocedure('farm_v2_terrace.tian_gong_native_bag(uuid)') IS NULL
 THEN RAISE EXCEPTION 'TIAN_GONG_FRUIT_MIXED_PROOF_ONLY'; END IF;
 IF NOT EXISTS(SELECT FROM pg_trigger WHERE tgrelid='farm_v2_terrace.base_fruit_grants'::regclass
  AND tgname='tian_gong_dispatch_fruit' AND tgenabled='O')
 THEN RAISE EXCEPTION 'TIAN_GONG_FRUIT_MIXED_UNKNOWN_OVERLAY'; END IF;
 SELECT min(conname),count(*) INTO ref_name,checks FROM pg_constraint
 WHERE contype='f' AND conrelid='farm_v2_terrace.tian_gong_fruit_receipts'::regclass
  AND confrelid='farm_v2_terrace.tian_gong_fruit_queue'::regclass;
 IF checks<>1 THEN RAISE EXCEPTION 'TIAN_GONG_FRUIT_MIXED_UNKNOWN_OVERLAY'; END IF;
 EXECUTE format('ALTER TABLE farm_v2_terrace.tian_gong_fruit_receipts DROP CONSTRAINT %I',ref_name);
END $$;
ALTER TABLE farm_v2_terrace.tian_gong_fruit_carry DROP CONSTRAINT tian_gong_fruit_carry_tenths_check;
ALTER TABLE farm_v2_terrace.tian_gong_fruit_carry RENAME COLUMN tenths TO twentieths;
UPDATE farm_v2_terrace.tian_gong_fruit_carry SET twentieths=twentieths*2;
ALTER TABLE farm_v2_terrace.tian_gong_fruit_carry ADD CHECK(twentieths BETWEEN 0 AND 19);
ALTER TABLE farm_v2_terrace.tian_gong_fruit_queue ADD COLUMN expired_at timestamptz
 CHECK(expired_at IS NULL OR (isfinite(expired_at) AND expired_at>=queued_at));
DROP TRIGGER tian_gong_guard_fruit_display ON farm_v2_terrace.treasure_display_edits;
DROP FUNCTION farm_v2_terrace.tian_gong_guard_fruit_display();
DROP FUNCTION farm_v2_terrace.tian_gong_mixed_fruit(text,text[]);
