-- Scratch fixture only. Checks exact paid, held and inconsistent proofs separately.
WITH raw(k,u,sku,piece,z,b,c,receipt_piece) AS (VALUES
 ('51000000-0000-4000-8000-000000001201'::uuid,'51000000-0000-4000-8000-000000001211'::uuid,'amethyst-tree','01',860,430,140,'01'),
 ('51000000-0000-4000-8000-000000001202'::uuid,'51000000-0000-4000-8000-000000001212'::uuid,'amethyst-tree','01',860,430,140,'01'),
 ('51000000-0000-4000-8000-000000001203'::uuid,'51000000-0000-4000-8000-000000001213'::uuid,'amethyst-tree','01',1,430,140,'01'),
 ('51000000-0000-4000-8000-000000001204'::uuid,'51000000-0000-4000-8000-000000001214'::uuid,'amethyst-tree','01',860,430,140,'02')
)
INSERT INTO public.farm_v2_terrace_fruit_orders(user_id,request_id,sku,quantity,zhu,bodhi,creation,period_key,piece,ordered_at,receipt)
SELECT u,k,sku,1,z,b,c,'lifetime',piece,'2026-01-01 00:00Z',
 jsonb_build_object('status','ordered','requestId',k,'sku',sku,'quantity',1,'periodKey','lifetime',
  'cost',jsonb_build_object('zhu',z,'bodhi',b,'creation',c),'piece',receipt_piece,'orderedAt','2026-01-01T00:00:00Z') FROM raw;
INSERT INTO public.farm_v2_terrace_treasure_ownership VALUES('51000000-0000-4000-8000-000000001212','01','2026-01-02 00:00Z');
