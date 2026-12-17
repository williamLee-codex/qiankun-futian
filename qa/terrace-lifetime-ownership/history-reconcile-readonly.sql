-- Metadata/ledger reconciliation only. No receipt or account IDs leave this statement.
-- Classification is a candidate check, not an authorization to backfill.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL search_path=pg_catalog;
SET LOCAL statement_timeout='5s';
WITH approved(sku,piece,zhu,bodhi,creation) AS (VALUES
 ('amethyst-tree','01',860,430,140),('nine-dragon-ding','02',1510,760,250),
 ('cosmic-sacred-tree','03',2590,1300,430),('realm-scroll','04',2880,1440,480),
 ('creation-ding','05',4360,2180,730),('dao-wheel','06',4750,2380,790)
), reviewed AS (
 SELECT CASE
  WHEN a.sku IS NULL OR c.piece IS DISTINCT FROM a.piece OR o.piece IS DISTINCT FROM a.piece
   OR c.stock_period IS DISTINCT FROM 'lifetime' OR c.stock_cap IS DISTINCT FROM 1
   OR (c.zhu,c.bodhi,c.creation) IS DISTINCT FROM (a.zhu,a.bodhi,a.creation)
   OR (o.zhu,o.bodhi,o.creation) IS DISTINCT FROM (a.zhu,a.bodhi,a.creation)
   OR o.quantity<>1 OR o.period_key IS DISTINCT FROM 'lifetime'
   OR o.receipt->>'status' IS DISTINCT FROM 'ordered'
   OR o.receipt->>'requestId' IS DISTINCT FROM o.request_id::text
   OR o.receipt->>'sku' IS DISTINCT FROM o.sku
   OR o.receipt->>'piece' IS DISTINCT FROM o.piece
   OR o.receipt->'quantity' IS DISTINCT FROM '1'::jsonb
   OR o.receipt->>'periodKey' IS DISTINCT FROM 'lifetime'
   OR o.receipt->'cost' IS DISTINCT FROM jsonb_build_object('zhu',a.zhu,'bodhi',a.bodhi,'creation',a.creation)
   OR NOT isfinite(o.ordered_at)
   OR (CASE WHEN pg_input_is_valid(o.receipt->>'orderedAt','timestamp with time zone')
       THEN (o.receipt->>'orderedAt')::timestamptz END) IS DISTINCT FROM o.ordered_at
   THEN 'unverified_or_inconsistent'
  WHEN own.piece IS NOT NULL THEN 'matches_existing_ownership'
  ELSE 'paid_row_missing_owned_candidate'
 END status
 FROM public.farm_v2_terrace_fruit_orders o
 LEFT JOIN approved a USING(sku)
 LEFT JOIN public.farm_v2_terrace_fruit_catalog c ON c.sku=o.sku
 LEFT JOIN public.farm_v2_terrace_treasure_ownership own ON (own.user_id,own.piece)=(o.user_id,o.piece)
 WHERE o.piece IS NOT NULL OR a.sku IS NOT NULL
)
SELECT jsonb_build_object(
 'read_only',current_setting('transaction_read_only')='on',
 'matches_existing_ownership',count(*) FILTER(WHERE status='matches_existing_ownership'),
 'paid_row_missing_owned_candidate',count(*) FILTER(WHERE status='paid_row_missing_owned_candidate'),
 'unverified_or_inconsistent',count(*) FILTER(WHERE status='unverified_or_inconsistent'),
 'backfill_executed',false
) FROM reviewed;
ROLLBACK;
