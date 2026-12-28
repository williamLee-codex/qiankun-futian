BEGIN;
SET LOCAL lock_timeout='5s';
CREATE SCHEMA farm_v2_exploration;
REVOKE ALL ON SCHEMA farm_v2_exploration FROM PUBLIC,anon,authenticated;
CREATE TABLE farm_v2_exploration.guides(guide_id text PRIMARY KEY,chapter int NOT NULL CHECK(chapter IN(1,2)));
INSERT INTO farm_v2_exploration.guides SELECT format('ch%s-guide-%s', chapter,lpad(n::text,2,'0')),chapter FROM (VALUES(1,20),(2,28))v(chapter,total) CROSS JOIN LATERAL generate_series(1,total)n;
CREATE TABLE farm_v2_exploration.chests(chest_id text PRIMARY KEY,chapter int NOT NULL,threshold int NOT NULL,coins int NOT NULL,reward jsonb NOT NULL);
INSERT INTO farm_v2_exploration.chests VALUES
('ch1-chest-01',1,2,10,'{"farm_protection_1h":1}'),('ch1-chest-02',1,5,20,'{"double_harvest":1}'),('ch1-chest-03',1,8,30,'{"instant_harvest":1}'),('ch1-chest-04',1,12,40,'{"choice_yellow":1}'),('ch1-chest-05',1,16,50,'{"choice_yellow":1,"free_crystal":1}'),('ch1-chest-06',1,20,100,'{"choice_mystic":1,"free_crystal":2}'),
('ch2-chest-01',2,3,20,'{"instant_harvest":1}'),('ch2-chest-02',2,7,30,'{"double_harvest":2}'),('ch2-chest-03',2,12,50,'{"spiritSand":2,"jade":2}'),('ch2-chest-04',2,17,80,'{"choice_mystic":1}'),('ch2-chest-05',2,22,100,'{"free_crystal":2,"spiritSand":3,"jade":3}'),('ch2-chest-06',2,28,200,'{"free_crystal":3,"choice_earth":1,"spiritSand":5,"jade":5}');
CREATE TABLE farm_v2_exploration.collected(actor uuid NOT NULL,guide_id text NOT NULL REFERENCES farm_v2_exploration.guides,request_id uuid NOT NULL,at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(actor, guide_id),UNIQUE(actor,request_id));
CREATE TABLE farm_v2_exploration.claims(actor uuid NOT NULL,chest_id text NOT NULL REFERENCES farm_v2_exploration.chests,request_id uuid NOT NULL,receipt jsonb NOT NULL,at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(actor,chest_id),UNIQUE(actor,request_id));
CREATE TABLE farm_v2_exploration.choice_stock(actor uuid NOT NULL,grade text NOT NULL CHECK(grade IN ('yellow','mystic','earth')),quantity integer NOT NULL CHECK(quantity>=0),PRIMARY KEY(actor,grade));
CREATE TABLE farm_v2_exploration.choice_spends(actor uuid NOT NULL,request_id uuid NOT NULL,grade text NOT NULL,species int NOT NULL CHECK(species BETWEEN 1 AND 6),receipt jsonb NOT NULL,PRIMARY KEY(actor,request_id));
ALTER TABLE farm_v2_exploration.collected ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_exploration.claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_exploration.choice_stock ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_exploration.choice_spends ENABLE ROW LEVEL SECURITY;
CREATE FUNCTION farm_v2_exploration.snapshot(p_actor uuid) RETURNS jsonb LANGUAGE sql VOLATILE SET search_path='' AS $$
 SELECT jsonb_build_object('status','ready','collected',coalesce((SELECT jsonb_agg(guide_id ORDER BY guide_id) FROM farm_v2_exploration.collected WHERE actor=p_actor),'[]'::jsonb),
 'claimed',coalesce((SELECT jsonb_agg(chest_id ORDER BY chest_id) FROM farm_v2_exploration.claims WHERE actor=p_actor),'[]'::jsonb),
 'pending','[]'::jsonb,'choiceBalances',(SELECT jsonb_object_agg(g.grade,coalesce(s.quantity,0)) FROM (VALUES ('yellow'),('mystic'),('earth'))g(grade) LEFT JOIN farm_v2_exploration.choice_stock s ON s.actor=p_actor AND s.grade=g.grade))
$$;
CREATE FUNCTION farm_v2_exploration.read(p_user text) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE v_actor uuid:=public.farm_v2_resolve_verified_wallet_owner(p_user);
BEGIN IF v_actor IS NULL THEN RETURN jsonb_build_object('status','unverified_identity'); END IF; RETURN farm_v2_exploration.snapshot(v_actor); END $$;
CREATE FUNCTION farm_v2_exploration.collect(p_user text,p_guide text,p_request uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_actor uuid:=public.farm_v2_resolve_verified_wallet_owner(p_user); previous text;
BEGIN
 IF v_actor IS NULL THEN RETURN jsonb_build_object('status','unverified_identity'); END IF;
 IF p_request IS NULL OR NOT EXISTS(SELECT 1 FROM farm_v2_exploration.guides WHERE guide_id=p_guide) THEN RETURN jsonb_build_object('status','invalid_guide'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('exploration:'||v_actor::text,0));
 SELECT guide_id INTO previous FROM farm_v2_exploration.collected WHERE collected.actor=v_actor AND request_id=p_request;
 IF FOUND AND previous<>p_guide THEN RETURN jsonb_build_object('status','request_conflict'); END IF;
 INSERT INTO farm_v2_exploration.collected(actor,guide_id,request_id) VALUES(v_actor,p_guide,p_request) ON CONFLICT(actor,guide_id) DO NOTHING;
 RETURN farm_v2_exploration.snapshot(v_actor)||jsonb_build_object('status','collected');
END $$;
CREATE FUNCTION farm_v2_exploration.claim(p_user text,p_chest text,p_request uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_actor uuid:=public.farm_v2_resolve_verified_wallet_owner(p_user); c farm_v2_exploration.chests%ROWTYPE; old farm_v2_exploration.claims%ROWTYPE; k record; qty int; current_balance int; w jsonb; work jsonb; materials jsonb; material text; existing bigint; result jsonb; receipt jsonb; source text; token text;
BEGIN
 IF v_actor IS NULL THEN RETURN jsonb_build_object('status','unverified_identity'); END IF;
 SELECT * INTO c FROM farm_v2_exploration.chests WHERE chest_id=p_chest;
 IF NOT FOUND OR p_request IS NULL THEN RETURN jsonb_build_object('status','invalid_chest'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('exploration:'||v_actor::text,0));
 SELECT * INTO old FROM farm_v2_exploration.claims WHERE claims.actor=v_actor AND request_id=p_request;
 IF FOUND AND old.chest_id<>p_chest THEN RETURN jsonb_build_object('status','request_conflict'); END IF;
 SELECT * INTO old FROM farm_v2_exploration.claims WHERE claims.actor=v_actor AND chest_id=p_chest;
 IF FOUND THEN RETURN farm_v2_exploration.snapshot(v_actor)||jsonb_build_object('status','already_claimed','receipt',old.receipt); END IF;
 IF (SELECT count(*) FROM farm_v2_exploration.collected a JOIN farm_v2_exploration.guides g USING(guide_id) WHERE a.actor=v_actor AND g.chapter=c.chapter)<c.threshold THEN RETURN jsonb_build_object('status','not_ready'); END IF;
 SELECT warehouse_state INTO w FROM public.farm_v2_player_state WHERE user_id=p_user FOR UPDATE;
 IF NOT FOUND OR jsonb_typeof(w) IS DISTINCT FROM 'object' THEN RETURN jsonb_build_object('status','warehouse_unavailable'); END IF;
 IF EXISTS(SELECT 1 FROM public.farm_v2_mutation WHERE user_id=p_user AND transaction_state IN ('PENDING','WALLET_PENDING','WALLET_APPLIED','COMPENSATING') AND wallet_transaction->'assetPlan' IS NOT NULL) THEN RETURN jsonb_build_object('status','recovery_required'); END IF;
 work:=coalesce(w->'workshop','{"pots":[],"decor":[],"potGallery":{},"decorGallery":{},"materials":{}}'::jsonb); materials:=coalesce(work->'materials','{}'::jsonb);
 IF jsonb_typeof(work) IS DISTINCT FROM 'object' OR jsonb_typeof(materials) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'EXPLORATION_INVALID_WORKSHOP'; END IF;
 source:='exploration-v1:'||p_chest;
 INSERT INTO farm_v2_bank.wallets(user_id) VALUES(v_actor) ON CONFLICT(user_id) DO NOTHING;
 SELECT balance INTO STRICT current_balance FROM farm_v2_bank.wallets WHERE user_id=v_actor FOR UPDATE;
 IF current_balance>2147483647-c.coins THEN RAISE EXCEPTION 'EXPLORATION_COIN_OVERFLOW'; END IF;
 INSERT INTO farm_v2_bank.ledger(user_id,request_key,amount,direction,reason,reference) VALUES(v_actor,'op:'||source,c.coins,'credit','farm_v2_exploration_reward',p_chest);
 UPDATE farm_v2_bank.wallets SET balance=current_balance+c.coins,updated_at=clock_timestamp() WHERE user_id=v_actor;
 FOR k IN SELECT key,value FROM jsonb_each(c.reward) ORDER BY key LOOP
   qty:=k.value::text::int;
   IF k.key='free_crystal' THEN
     -- Only the established same-database Core routine may settle this grant; absence/refusal rolls back all writes.
     result:=public.core_wallet_apply_transaction(v_actor,qty,'crystal','credit',source||':crystal','farm_v2_exploration_reward',p_chest,'farm_v2_exploration',NULL);
     IF result->>'result_status' IS DISTINCT FROM 'created' OR result#>>'{transaction,free_crystal_amount}' IS DISTINCT FROM qty::text OR result#>>'{transaction,paid_crystal_amount}' IS DISTINCT FROM '0' THEN RAISE EXCEPTION 'EXPLORATION_FREE_CRYSTAL_REFUSED'; END IF;
   ELSIF k.key IN ('spiritSand','jade') THEN
     material:=CASE k.key WHEN 'spiritSand' THEN U&'\860A\9748\7802' ELSE U&'\4E5D\9704\7389\9AD3' END;
     existing:=coalesce((materials->>material)::bigint,0); IF existing<0 OR existing>2147483647-qty THEN RAISE EXCEPTION 'EXPLORATION_MATERIAL_OVERFLOW'; END IF;
     materials:=jsonb_set(materials,ARRAY[material],to_jsonb(existing+qty));
   ELSIF k.key IN ('farm_protection_1h','double_harvest','instant_harvest') THEN
     INSERT INTO public.farm_v2_consumable_balances(user_id,item_id,quantity) VALUES(p_user,k.key,0) ON CONFLICT(user_id,item_id) DO NOTHING;
     SELECT quantity INTO STRICT existing FROM public.farm_v2_consumable_balances WHERE user_id=p_user AND item_id=k.key FOR UPDATE;
     IF existing>2147483647-qty THEN RAISE EXCEPTION 'EXPLORATION_CONSUMABLE_OVERFLOW'; END IF;
     INSERT INTO public.farm_v2_consumable_ledger(user_id,item_id,quantity,source_type,source_key) VALUES(p_user,k.key,qty,'farm_exploration_v1',p_chest);
     UPDATE public.farm_v2_consumable_balances SET quantity=(existing+qty)::integer,updated_at=clock_timestamp() WHERE user_id=p_user AND item_id=k.key;
   ELSIF k.key IN ('choice_yellow','choice_mystic','choice_earth') THEN
     token:=substring(k.key from 8);
     INSERT INTO farm_v2_exploration.choice_stock(actor,grade,quantity) VALUES(v_actor,token,qty)
       ON CONFLICT(actor,grade) DO UPDATE SET quantity=choice_stock.quantity+excluded.quantity;
   ELSE RAISE EXCEPTION 'EXPLORATION_UNAPPROVED_REWARD'; END IF;
 END LOOP;
 UPDATE public.farm_v2_player_state SET warehouse_state=jsonb_set(w,'{workshop}',jsonb_set(work,'{materials}',materials)),updated_at=greatest(updated_at,clock_timestamp()) WHERE user_id=p_user;
 receipt:=jsonb_build_object('chestId',p_chest,'coins',c.coins,'items',c.reward);
 INSERT INTO farm_v2_exploration.claims(actor,chest_id,request_id,receipt) VALUES(v_actor,p_chest,p_request,receipt);
 RETURN farm_v2_exploration.snapshot(v_actor)||jsonb_build_object('status','claimed','receipt',receipt);
END $$;
CREATE FUNCTION farm_v2_exploration.choose(p_user text,p_grade text,p_species int,p_request uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_actor uuid:=public.farm_v2_resolve_verified_wallet_owner(p_user); prev farm_v2_exploration.choice_spends%ROWTYPE; w jsonb; work jsonb; reward jsonb; grade_name text;
BEGIN
 IF v_actor IS NULL THEN RETURN jsonb_build_object('status','unverified_identity'); END IF;
 IF p_request IS NULL OR p_grade IS NULL OR p_grade NOT IN('yellow','mystic','earth') OR p_species IS NULL OR p_species NOT BETWEEN 1 AND 6 THEN RETURN jsonb_build_object('status','invalid_choice'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('exploration:'||v_actor::text,0));
 SELECT * INTO prev FROM farm_v2_exploration.choice_spends WHERE choice_spends.actor=v_actor AND request_id=p_request;
 IF FOUND THEN IF prev.grade<>p_grade OR prev.species<>p_species THEN RETURN jsonb_build_object('status','request_conflict'); END IF; RETURN farm_v2_exploration.snapshot(v_actor)||jsonb_build_object('status','already_redeemed','reward',prev.receipt); END IF;
 SELECT warehouse_state INTO w FROM public.farm_v2_player_state WHERE user_id=p_user FOR UPDATE;
 IF NOT FOUND OR jsonb_typeof(w) IS DISTINCT FROM 'object' THEN RETURN jsonb_build_object('status','warehouse_unavailable'); END IF;
 IF EXISTS(SELECT 1 FROM public.farm_v2_mutation WHERE user_id=p_user AND transaction_state IN ('PENDING','WALLET_PENDING','WALLET_APPLIED','COMPENSATING') AND wallet_transaction->'assetPlan' IS NOT NULL) THEN RETURN jsonb_build_object('status','recovery_required'); END IF;
 work:=coalesce(w->'workshop','{"pots":[],"decor":[],"potGallery":{},"decorGallery":{},"materials":{}}'::jsonb);
 IF jsonb_typeof(work) IS DISTINCT FROM 'object' OR jsonb_typeof(work->'pots') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'EXPLORATION_INVALID_WORKSHOP'; END IF;
 UPDATE farm_v2_exploration.choice_stock SET quantity=quantity-1 WHERE choice_stock.actor=v_actor AND grade=p_grade AND quantity>0;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','missing_item'); END IF;
 grade_name:=CASE p_grade WHEN 'yellow' THEN U&'\9EC3' WHEN 'mystic' THEN U&'\7384' ELSE U&'\5730' END;
 reward:=jsonb_build_object('id',gen_random_uuid(),'species',p_species,'grade',grade_name,'displayed',false,'acquiredAt',floor(extract(epoch FROM clock_timestamp())*1000)::bigint);
 UPDATE public.farm_v2_player_state SET warehouse_state=jsonb_set(w,'{workshop}',jsonb_set(work,'{pots}',(work->'pots')||jsonb_build_array(reward))),updated_at=greatest(updated_at,clock_timestamp()) WHERE user_id=p_user;
 INSERT INTO farm_v2_exploration.choice_spends(actor,request_id,grade,species,receipt) VALUES(v_actor,p_request,p_grade,p_species,reward);
 RETURN farm_v2_exploration.snapshot(v_actor)||jsonb_build_object('status','redeemed','reward',reward);
END $$;
REVOKE ALL ON ALL TABLES IN SCHEMA farm_v2_exploration FROM PUBLIC,anon,authenticated,farm_v2_runtime;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA farm_v2_exploration FROM PUBLIC,anon,authenticated,farm_v2_runtime;
GRANT USAGE ON SCHEMA farm_v2_exploration TO farm_v2_runtime;
GRANT EXECUTE ON FUNCTION farm_v2_exploration.read(text),farm_v2_exploration.collect(text,text,uuid),farm_v2_exploration.claim(text,text,uuid),farm_v2_exploration.choose(text,text,int,uuid) TO farm_v2_runtime;
COMMIT;
