
\set ON_ERROR_STOP on
\pset pager off
-- Only runs against a database the caller marked as a test database, and only
-- touches the smoke user's rows.
DO $guard$ BEGIN
  IF coalesce(current_setting('farm.batch_smoke', true), '') <> 'on' THEN
    RAISE EXCEPTION 'BATCH_SMOKE_NOT_AUTHORIZED';
  END IF;
END $guard$;
DELETE FROM farm_v2_warehouse.grants WHERE user_id = '11111111-1111-4111-8111-111111111111';
DELETE FROM farm_v2_warehouse.items WHERE user_id = '11111111-1111-4111-8111-111111111111';
DELETE FROM public.farm_v2_task_events WHERE user_id = '11111111-1111-4111-8111-111111111111';
DELETE FROM public.farm_v2_mail_letters WHERE user_id = '11111111-1111-4111-8111-111111111111';
DELETE FROM public.farm_v2_random_pot_redemptions WHERE user_id = '11111111-1111-4111-8111-111111111111';
CREATE OR REPLACE FUNCTION farm_v2_warehouse.grant_item(p_user uuid, p_item text, p_qty integer, p_request uuid) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO farm_v2_warehouse.grants(user_id,item,quantity,request_id) VALUES (p_user,p_item,p_qty,p_request);
  INSERT INTO farm_v2_warehouse.items(user_id,item,quantity) VALUES (p_user,p_item,p_qty)
   ON CONFLICT (user_id,item) DO UPDATE SET quantity = farm_v2_warehouse.items.quantity + p_qty;
  RETURN true;
END; $$;

-- 1. task events: replay must not double count
SELECT public.farm_v2_task_event_record('11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222','sow',3,now()) AS first_record;
SELECT public.farm_v2_task_event_record('11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222','sow',3,now()) AS replay;
SELECT public.farm_v2_task_event_counts('11111111-1111-4111-8111-111111111111', now() - interval '1 day', now() + interval '1 day') AS counts;
SELECT public.farm_v2_task_events_backfill('[{"userId":"11111111-1111-4111-8111-111111111111","requestId":"33333333-3333-4333-8333-333333333333","action":"harvest","landId":4,"occurredAt":"2026-12-15T04:00:00Z"}]'::jsonb) AS backfill;
SELECT public.farm_v2_task_event_counts('11111111-1111-4111-8111-111111111111', now() - interval '1 day', now() + interval '1 day') AS counts_after_backfill;

-- 2. random pot: voucher debited once, pot granted once
INSERT INTO farm_v2_warehouse.items(user_id,item,quantity) VALUES ('11111111-1111-4111-8111-111111111111','random_yellow_pot',2);
SELECT public.farm_v2_random_pot_redeem('11111111-1111-4111-8111-111111111111','44444444-4444-4444-8444-444444444444','黃',3) AS redeem_first;
SELECT public.farm_v2_random_pot_redeem('11111111-1111-4111-8111-111111111111','44444444-4444-4444-8444-444444444444','黃',5) AS redeem_replay;
SELECT item, quantity FROM farm_v2_warehouse.items WHERE user_id='11111111-1111-4111-8111-111111111111' ORDER BY item;
SELECT count(*) AS pot_grants FROM farm_v2_warehouse.grants WHERE item LIKE 'pot-%';

-- 3. mail: read, claim once, replay, and a failing attachment stays unclaimed
SELECT public.farm_v2_mail_enqueue('11111111-1111-4111-8111-111111111111','chaos','混沌種子','本週配送','[{"item":"chaos-seed","quantity":3}]'::jsonb) AS letter_id \gset
SELECT count(*) AS letters FROM public.farm_v2_mail_list('11111111-1111-4111-8111-111111111111');
SELECT public.farm_v2_mail_read('11111111-1111-4111-8111-111111111111', :'letter_id') AS read_status;
SELECT public.farm_v2_mail_claim('11111111-1111-4111-8111-111111111111', :'letter_id', '55555555-5555-4555-8555-555555555555')->'status' AS claim_first;
SELECT public.farm_v2_mail_claim('11111111-1111-4111-8111-111111111111', :'letter_id', '66666666-6666-4666-8666-666666666666')->'status' AS claim_replay;
SELECT quantity FROM farm_v2_warehouse.items WHERE user_id='11111111-1111-4111-8111-111111111111' AND item='chaos-seed';
SELECT claimed_at IS NOT NULL AS claimed, read_at IS NOT NULL AS read FROM public.farm_v2_mail_letters WHERE id = :'letter_id';

-- A failing attachment must roll the whole claim back. The smoke run replaces
-- grant_item with a version that raises on the item 'broken'.
CREATE OR REPLACE FUNCTION farm_v2_warehouse.grant_item(p_user uuid, p_item text, p_qty integer, p_request uuid)
RETURNS boolean LANGUAGE plpgsql AS $fn$
BEGIN
  IF p_item = 'broken' THEN RAISE EXCEPTION 'grant exploded'; END IF;
  INSERT INTO farm_v2_warehouse.items(user_id,item,quantity) VALUES (p_user,p_item,p_qty)
   ON CONFLICT (user_id,item) DO UPDATE SET quantity = farm_v2_warehouse.items.quantity + p_qty;
  RETURN true;
END; $fn$;
SELECT public.farm_v2_mail_enqueue('11111111-1111-4111-8111-111111111111','system','壞附件','測試','[{"item":"fine","quantity":1},{"item":"broken","quantity":1}]'::jsonb) AS bad_letter \gset
SELECT public.farm_v2_mail_claim('11111111-1111-4111-8111-111111111111', :'bad_letter', '77777777-7777-4777-8777-777777777777')->>'status' AS claim_broken;
SELECT claimed_at IS NULL AS still_unclaimed FROM public.farm_v2_mail_letters WHERE id = :'bad_letter';
SELECT count(*) AS fine_grants FROM farm_v2_warehouse.items WHERE item='fine';
