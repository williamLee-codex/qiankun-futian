-- Preserve the exact native bag vocabulary, adding only the twelve approved
-- Farm terrace IDs. No grants, balances, historical edits or data import.
BEGIN;
DO $allow$
BEGIN
 IF NOT EXISTS(SELECT FROM pg_constraint p
  WHERE p.conrelid='public.farm_v2_consumable_balances'::regclass
  AND p.conname='farm_v2_consumable_balances_item_id_v2_check' AND p.convalidated
  AND pg_get_constraintdef(p.oid)=$checks$CHECK ((item_id = ANY (ARRAY['instant_harvest'::text, 'double_harvest'::text, 'farm_protection_1h'::text, 'yellow_upgrade'::text, 'mystic_upgrade'::text, 'earth_upgrade'::text])))$checks$)
 THEN RAISE EXCEPTION 'FARM_TIAN_BAG_BASELINE_CHANGED'; END IF;
END $allow$;
ALTER TABLE public.farm_v2_consumable_balances DROP CONSTRAINT farm_v2_consumable_balances_item_id_v2_check;
ALTER TABLE public.farm_v2_consumable_balances ADD CONSTRAINT farm_v2_consumable_balances_item_id_v3_check
 CHECK (item_id IN ('instant_harvest','double_harvest','farm_protection_1h','yellow_upgrade','mystic_upgrade','earth_upgrade',
 'farm_tian_gong_t01','farm_tian_gong_t02','farm_tian_gong_t03','farm_tian_gong_t04','farm_tian_gong_t05','farm_tian_gong_t06',
 'farm_tian_gong_t07','farm_tian_gong_t08','farm_tian_gong_t09','farm_tian_gong_t10','farm_tian_gong_t11','farm_tian_gong_t12'));
COMMIT;
