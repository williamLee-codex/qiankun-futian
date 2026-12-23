BEGIN;
SET LOCAL lock_timeout='5s';
DO $first_batch_precheck$ BEGIN
IF NOT EXISTS(SELECT FROM farm_v2_terrace.manual_primary_control_v1 WHERE singleton AND enabled)
OR NOT EXISTS(SELECT FROM farm_v2_terrace.native_event_control_v1 WHERE singleton AND enabled)
OR to_regclass('farm_v2_terrace.native_damage_spell_uses_v1') IS NOT NULL
OR to_regprocedure('farm_v2_terrace.commit_private_damage_spell_v1(uuid,text,uuid,date,smallint,text,smallint)') IS NOT NULL
THEN RAISE EXCEPTION 'FIRST_BATCH_LIVE_BASE_DRIFT'; END IF;
END $first_batch_precheck$;
-- Closed extension only. Existing formal manual tap remains enabled.

DO $formal_before$
BEGIN
 IF NOT EXISTS(SELECT FROM farm_v2_terrace.manual_primary_control_v1 WHERE singleton AND enabled)
    OR NOT EXISTS(SELECT FROM farm_v2_terrace_chest_delivery.native_gate_v1 WHERE singleton AND NOT enabled)
    OR to_regprocedure('farm_v2_terrace_chest_delivery.read_mine(uuid)') IS NOT NULL
    OR to_regprocedure('farm_v2_terrace_chest_delivery.open_mine(uuid,uuid,text,integer)') IS NOT NULL
    OR to_regclass('farm_v2_terrace_sealed_private.rank_receipt') IS NOT NULL
    OR to_regclass('farm_v2_terrace_sealed_private.rank_receipt_item') IS NOT NULL
    OR to_regclass('farm_v2_terrace.gonggong_control_v1') IS NOT NULL
 THEN RAISE EXCEPTION 'TERRACE_CLOSED_ADVANCED_FORMAL_BASE_MISMATCH'; END IF;
END $formal_before$;
-- Preserve the exact native bag vocabulary, adding only the twelve approved
-- Farm terrace IDs. No grants, balances, historical edits or data import.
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
-- Private unmounted ingress for independently authorized, immutable publications.
-- No ingest operation is provided. Existing test_settled results are not publication.
SAVEPOINT terrace_rank_admission;
CREATE TABLE farm_v2_terrace_sealed_private.rank_receipt(
 payout_id uuid PRIMARY KEY,
 owner_id uuid NOT NULL REFERENCES public.core_wallets(owner_id),
 week_key date NOT NULL CHECK(isfinite(week_key) AND extract(isodow FROM week_key)=1),
 board text NOT NULL CHECK(board IN ('marks','breaks')),
 place int NOT NULL CHECK(place>0),
 settlement_sha text NOT NULL CHECK(settlement_sha ~ '^[0-9a-f]{64}$'),
 authorized_policy_id uuid NOT NULL, item_count smallint NOT NULL CHECK(item_count>0),
 locked_at timestamptz NOT NULL CHECK(isfinite(locked_at)),
 UNIQUE(week_key,board,owner_id)
);
CREATE TABLE farm_v2_terrace_sealed_private.rank_receipt_item(
 payout_id uuid NOT NULL REFERENCES farm_v2_terrace_sealed_private.rank_receipt,
 ordinal smallint NOT NULL CHECK(ordinal>0),
 tier text NOT NULL CHECK(tier IN ('F','L','X')),
 reward text NOT NULL CHECK(length(reward)>0), amount int NOT NULL CHECK(amount>0),
 pool_version int NOT NULL CHECK(pool_version>0),
 PRIMARY KEY(payout_id,ordinal)
);
ALTER TABLE farm_v2_terrace_sealed_private.rank_receipt ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace_sealed_private.rank_receipt_item ENABLE ROW LEVEL SECURITY;
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON farm_v2_terrace_sealed_private.rank_receipt
 FOR EACH STATEMENT EXECUTE FUNCTION farm_v2_terrace_sealed_private.immutable();
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON farm_v2_terrace_sealed_private.rank_receipt_item
 FOR EACH STATEMENT EXECUTE FUNCTION farm_v2_terrace_sealed_private.immutable();
CREATE FUNCTION farm_v2_terrace_sealed_private.check_rank_item_ordinal() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF NOT EXISTS(SELECT FROM farm_v2_terrace_sealed_private.rank_receipt r WHERE r.payout_id=NEW.payout_id AND NEW.ordinal<=r.item_count)
 THEN RAISE EXCEPTION 'TERRACE_RANK_ITEM_ORDINAL'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER check_rank_item_ordinal BEFORE INSERT ON farm_v2_terrace_sealed_private.rank_receipt_item
 FOR EACH ROW EXECUTE FUNCTION farm_v2_terrace_sealed_private.check_rank_item_ordinal();
CREATE FUNCTION farm_v2_terrace_sealed_private.check_rank_receipt() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF NEW.source_kind='rank' AND NOT EXISTS(
   SELECT FROM farm_v2_terrace_sealed_private.rank_receipt r
   JOIN farm_v2_terrace_sealed_private.rank_receipt_item i USING(payout_id)
   WHERE (r.payout_id,i.ordinal,r.owner_id,i.tier,i.reward,i.amount,i.pool_version,r.locked_at)
    =(NEW.source_id,NEW.ordinal,NEW.owner_id,NEW.tier,NEW.reward,NEW.amount,NEW.pool_version,NEW.awarded_at)
    AND r.locked_at<=statement_timestamp() AND r.item_count=(SELECT count(*) FROM farm_v2_terrace_sealed_private.rank_receipt_item j WHERE j.payout_id=r.payout_id)
 ) THEN RAISE EXCEPTION 'TERRACE_RANK_PUBLICATION_REQUIRED'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER check_rank_receipt BEFORE INSERT ON farm_v2_terrace_sealed_private.awards
 FOR EACH ROW EXECUTE FUNCTION farm_v2_terrace_sealed_private.check_rank_receipt();
CREATE FUNCTION farm_v2_terrace_sealed_private.seal_published_rank(p_payout uuid,p_ordinal smallint) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE p record; c farm_v2_terrace_sealed_private.awards%ROWTYPE;
BEGIN
 IF current_setting('transaction_isolation')<>'read committed' THEN RETURN jsonb_build_object('status','unavailable'); END IF;
 SELECT r.owner_id,r.locked_at,i.tier,i.reward,i.amount,i.pool_version INTO p
 FROM farm_v2_terrace_sealed_private.rank_receipt r
 JOIN farm_v2_terrace_sealed_private.rank_receipt_item i USING(payout_id)
 WHERE (r.payout_id,i.ordinal)=(p_payout,p_ordinal) AND r.locked_at<=statement_timestamp() AND r.item_count=(SELECT count(*) FROM farm_v2_terrace_sealed_private.rank_receipt_item j WHERE j.payout_id=r.payout_id);
 IF NOT FOUND THEN RETURN jsonb_build_object('status','unavailable'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm-v2-terrace-sealed:'||p.owner_id::text,0));
 SELECT * INTO c FROM farm_v2_terrace_sealed_private.awards WHERE (source_kind,source_id,ordinal)=('rank',p_payout,p_ordinal);
 IF NOT FOUND THEN
  INSERT INTO farm_v2_terrace_sealed_private.awards(owner_id,source_kind,source_id,ordinal,awarded_at,tier,reward,amount,pool_version)
  VALUES(p.owner_id,'rank',p_payout,p_ordinal,p.locked_at,p.tier,p.reward,p.amount,p.pool_version) RETURNING * INTO c;
 END IF;
 IF (c.owner_id,c.tier,c.reward,c.amount,c.pool_version,c.awarded_at)
 IS DISTINCT FROM (p.owner_id,p.tier,p.reward,p.amount,p.pool_version,p.locked_at)
 THEN RETURN jsonb_build_object('status','unavailable'); END IF;
 RETURN jsonb_build_object('status','sealed','chest_id',c.id,'tier',c.tier);
END $$;
REVOKE ALL ON farm_v2_terrace_sealed_private.rank_receipt,farm_v2_terrace_sealed_private.rank_receipt_item FROM PUBLIC;
REVOKE ALL ON FUNCTION farm_v2_terrace_sealed_private.check_rank_item_ordinal(),farm_v2_terrace_sealed_private.check_rank_receipt(),farm_v2_terrace_sealed_private.seal_published_rank(uuid,smallint) FROM PUBLIC;
DO $$ DECLARE r name; BEGIN
 FOR r IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','farm_v2_runtime','farm_terrace_664_preview') LOOP
  EXECUTE format('REVOKE ALL ON farm_v2_terrace_sealed_private.rank_receipt,farm_v2_terrace_sealed_private.rank_receipt_item FROM %I',r);
  EXECUTE format('REVOKE ALL ON FUNCTION farm_v2_terrace_sealed_private.check_rank_item_ordinal(),farm_v2_terrace_sealed_private.check_rank_receipt(),farm_v2_terrace_sealed_private.seal_published_rank(uuid,smallint) FROM %I',r);
 END LOOP;
END $$;
RELEASE SAVEPOINT terrace_rank_admission;
-- Depends on approved commerce balance, native talisman bag and locked awards.
-- A request chooses only a tier and single/all; rewards were sealed at award.
DO $preflight$
BEGIN
 IF to_regprocedure('public.farm_v2_resolve_verified_wallet_owner(text)') IS NULL
 OR to_regclass('farm_v2_terrace_sealed_private.rank_receipt') IS NULL
 OR to_regclass('public.farm_v2_terrace_fruit_grants') IS NULL
 OR to_regclass('public.farm_v2_terrace_fruit_orders') IS NULL
 OR NOT EXISTS(SELECT FROM pg_constraint WHERE conrelid='public.farm_v2_consumable_balances'::regclass
    AND conname='farm_v2_consumable_balances_item_id_v3_check' AND convalidated)
 THEN RAISE EXCEPTION 'TERRACE_CHEST_NATIVE_DELIVERY_PREREQUISITE'; END IF;
END $preflight$;
CREATE UNIQUE INDEX terrace_fruit_chest_source_once_v1 ON public.farm_v2_terrace_fruit_grants(source)
 WHERE source LIKE 'terrace_chest_open:%';
CREATE FUNCTION terrace_chest.credit_open_v1() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $credit$
DECLARE
 w jsonb; item text; path text[]; held text; quantity_out integer;
BEGIN
 IF NOT EXISTS(SELECT FROM farm_v2_terrace_sealed_private.awards a WHERE (a.id,a.owner_id,a.reward,a.amount)=
   (NEW.chest_id,NEW.owner_id,NEW.reward,NEW.amount) AND a.tier IS NOT NULL AND a.awarded_at<=NEW.granted_at)
 THEN RAISE EXCEPTION 'NATIVE_CHEST_OPEN_DOES_NOT_MATCH_SEAL'; END IF;
 SELECT warehouse_state INTO w FROM public.farm_v2_player_state WHERE user_id=NEW.owner_id::text FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_CHEST_OWNER_MISSING'; END IF;
 IF NEW.reward IN ('vermilion_fruit','bodhi_fruit','creation_fruit') THEN
  -- Same owner lock as the fruit purchase, no read of provisional inventory.
  PERFORM pg_advisory_xact_lock(hashtext('farm_v2_terrace_fruit:'||NEW.owner_id::text));
  INSERT INTO public.farm_v2_terrace_fruit_grants(user_id,zhu,bodhi,creation,source,cleared_at)
  VALUES(NEW.owner_id,CASE WHEN NEW.reward='vermilion_fruit' THEN NEW.amount ELSE 0 END,
    CASE WHEN NEW.reward='bodhi_fruit' THEN NEW.amount ELSE 0 END,
    CASE WHEN NEW.reward='creation_fruit' THEN NEW.amount ELSE 0 END,
    'terrace_chest_open:'||NEW.chest_id::text,NEW.granted_at);
 ELSIF NEW.reward IN ('T01','T02','T03','T04','T05','T06','T07','T08','T09','T10','T11','T12') THEN
  item:='farm_tian_gong_'||lower(NEW.reward);
  INSERT INTO public.farm_v2_consumable_balances AS b(user_id,item_id,quantity,updated_at)
  VALUES(NEW.owner_id::text,item,NEW.amount,NEW.granted_at)
  ON CONFLICT(user_id,item_id) DO UPDATE SET quantity=b.quantity+excluded.quantity,updated_at=greatest(b.updated_at,excluded.updated_at)
  WHERE b.quantity<=2147483647-excluded.quantity RETURNING quantity INTO quantity_out;
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_CHEST_CONSUMABLE_OVERFLOW'; END IF;
  INSERT INTO public.farm_v2_consumable_ledger(user_id,item_id,quantity,source_type,source_key,created_at)
  VALUES(NEW.owner_id::text,item,NEW.amount,'farm_v2_terrace_chest_open',NEW.chest_id::text,NEW.granted_at);
 ELSIF NEW.reward IN ('spirit_sand','celestial_jade_marrow') THEN
  IF EXISTS(SELECT FROM public.farm_v2_mutation m WHERE m.user_id=NEW.owner_id::text
   AND m.transaction_state IN('PENDING','WALLET_PENDING','WALLET_APPLIED','COMPENSATING')
   AND m.wallet_transaction->'assetPlan' IS NOT NULL)
  THEN RAISE EXCEPTION 'NATIVE_CHEST_WAREHOUSE_RECOVERY_REQUIRED'; END IF;
  item:=CASE NEW.reward WHEN 'spirit_sand' THEN U&'\860A\9748\7802' ELSE U&'\4E5D\9704\7389\9AD3' END;
  path:=ARRAY['workshop','materials',item];
  held:=w#>>path;
  IF jsonb_typeof(w#>path) IS DISTINCT FROM 'number' OR coalesce(held,'') !~ '^[0-9]{1,10}$' OR
     held::bigint>2147483647-NEW.amount THEN RAISE EXCEPTION 'NATIVE_CHEST_MATERIAL_STATE_INVALID'; END IF;
  UPDATE public.farm_v2_player_state SET warehouse_state=jsonb_set(w,path,to_jsonb(held::bigint+NEW.amount),false),
    updated_at=greatest(updated_at,NEW.granted_at) WHERE user_id=NEW.owner_id::text;
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_CHEST_OWNER_MISSING'; END IF;
 ELSE RAISE EXCEPTION 'NATIVE_CHEST_REWARD_NOT_APPROVED'; END IF;
 RETURN NEW;
END $credit$;
CREATE TRIGGER terrace_native_chest_credit BEFORE INSERT ON terrace_chest.native_open_events
 FOR EACH ROW EXECUTE FUNCTION terrace_chest.credit_open_v1();

CREATE FUNCTION farm_v2_terrace_chest_delivery.actor_native_v1(p_actor uuid) RETURNS uuid
LANGUAGE sql STABLE STRICT SET search_path=pg_catalog AS $actor$
 SELECT CASE WHEN session_user='farm_v2_runtime'
  AND EXISTS(SELECT FROM farm_v2_terrace_chest_delivery.native_gate_v1 WHERE singleton AND enabled)
  THEN public.farm_v2_resolve_verified_wallet_owner(p_actor::text) END
$actor$;
CREATE FUNCTION farm_v2_terrace_chest_delivery.read_mine(p_actor uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $mine$
DECLARE a uuid:=farm_v2_terrace_chest_delivery.actor_native_v1(p_actor); sealed jsonb;
BEGIN
 IF a IS NULL THEN RETURN jsonb_build_object('status','unavailable'); END IF;
 SELECT coalesce(jsonb_object_agg(tier,n),'{}'::jsonb) INTO sealed FROM (
  SELECT x.tier,count(*) n FROM farm_v2_terrace_sealed_private.awards x WHERE x.owner_id=a AND x.tier IS NOT NULL
    AND NOT EXISTS(SELECT FROM terrace_chest.native_open_events e WHERE e.chest_id=x.id) GROUP BY x.tier
 ) s;
 RETURN jsonb_build_object('status','ok','sealed',sealed);
END $mine$;
CREATE FUNCTION farm_v2_terrace_chest_delivery.open_mine(p_actor uuid,p_request uuid,p_tier text,p_count int) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $mine$
DECLARE a uuid:=farm_v2_terrace_chest_delivery.actor_native_v1(p_actor);
 old terrace_chest.open_receipts%ROWTYPE; opened jsonb; atime timestamptz;
BEGIN
 IF a IS NULL THEN RETURN jsonb_build_object('status','unavailable'); END IF;
 IF p_request IS NULL OR p_tier IS NULL OR p_tier NOT IN ('F','L','X') OR
    p_count IS NULL OR p_count NOT IN (1,2147483647) THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
 IF current_setting('transaction_isolation')<>'read committed' THEN RAISE EXCEPTION 'TERRACE_CHEST_READ_COMMITTED_REQUIRED'; END IF;
 -- Align the native pot/fruit/warehouse lock order; repeat calls serialize.
 PERFORM FROM public.farm_v2_player_state WHERE user_id=a::text FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','unavailable'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm-v2-terrace-sealed:'||a::text,0));
 SELECT * INTO old FROM terrace_chest.open_receipts WHERE (owner_id,request_id)=(a,p_request);
 IF FOUND THEN
  IF (old.tier,old.requested) IS DISTINCT FROM (p_tier,p_count) THEN RETURN jsonb_build_object('status','request_conflict'); END IF;
  RETURN old.receipt;
 END IF;
 atime:=clock_timestamp();
 WITH todo AS MATERIALIZED(
  SELECT x.id,x.seq,x.awarded_at,x.reward,x.amount FROM farm_v2_terrace_sealed_private.awards x
  WHERE x.owner_id=a AND x.tier=p_tier AND x.awarded_at<=atime
   AND NOT EXISTS(SELECT FROM terrace_chest.native_open_events e WHERE e.chest_id=x.id)
  ORDER BY x.awarded_at,x.seq LIMIT p_count
 ), granted AS(
  INSERT INTO terrace_chest.native_open_events(chest_id,owner_id,reward,amount,granted_at)
   SELECT id,a,reward,amount,atime FROM todo ORDER BY awarded_at,seq
  RETURNING chest_id,reward,amount
 ), totals AS(SELECT reward,sum(amount) qty FROM granted GROUP BY reward)
 SELECT jsonb_build_object('status','opened','items',coalesce((
  SELECT jsonb_agg(jsonb_build_object('chest_id',g.chest_id,'reward',g.reward,'amount',g.amount) ORDER BY t.awarded_at,t.seq)
  FROM granted g JOIN todo t ON t.id=g.chest_id),'[]'::jsonb),
 'totals',coalesce((SELECT jsonb_object_agg(reward,qty) FROM totals),'{}'::jsonb))
 INTO opened;
 INSERT INTO terrace_chest.open_receipts(owner_id,request_id,tier,requested,receipt)
 VALUES(a,p_request,p_tier,p_count,opened);
 -- Evidence mirrors the sealed award ID and transaction receipt; this never
 -- credits inventory or issues a second award.
 INSERT INTO farm_v2_terrace_sealed_private.opened_evidence(chest_id,owner_id,source_kind,native_receipt,receipt_ordinal,opened_at)
 SELECT x.id,a,x.source_kind,p_request,e.ordinal::integer,atime
 FROM jsonb_array_elements(opened->'items') WITH ORDINALITY e(item,ordinal)
 JOIN farm_v2_terrace_sealed_private.awards x ON x.id=(e.item->>'chest_id')::uuid AND x.owner_id=a;
 RETURN opened;
END $mine$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA terrace_chest FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA farm_v2_terrace_chest_delivery FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
GRANT USAGE ON SCHEMA farm_v2_terrace_chest_delivery TO farm_v2_runtime;
GRANT EXECUTE ON FUNCTION farm_v2_terrace_chest_delivery.read_mine(uuid),
 farm_v2_terrace_chest_delivery.open_mine(uuid,uuid,text,integer) TO farm_v2_runtime;
-- Closed native Gonggong extension. Requires the installed native layer/seat/mark/score
-- authority and 20261222034705 chest/power bundle. Not a legacy-grid replacement.
DO $check$
DECLARE f regprocedure:=to_regprocedure('farm_v2_terrace.commit_private_gonggong_v1(uuid,text,uuid,date)');
BEGIN
 IF f IS NULL OR to_regclass('farm_v2_terrace.live_gonggong_v1') IS NULL
 OR to_regprocedure('farm_v2_terrace.resolve_gonggong_commit_authority_v1(uuid,text,uuid,date,timestamptz)') IS NOT NULL
 OR to_regprocedure('farm_v2_terrace.compute_native_base_power_v1(jsonb,jsonb,bigint,integer,double precision)') IS NULL
 OR to_regprocedure('terrace_chest.roll_and_seal_native_tap_v1(uuid,text)') IS NULL
 OR NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=f AND p.proowner=(SELECT oid FROM pg_roles WHERE rolname=current_user) AND NOT p.prosecdef)
 OR EXISTS(SELECT FROM pg_roles WHERE rolname='farm_v2_runtime' AND (rolsuper OR rolbypassrls OR rolcreaterole))
 OR has_function_privilege('farm_v2_runtime',f,'EXECUTE') THEN RAISE EXCEPTION 'GONGGONG_CLOSED_NATIVE_BASE_REQUIRED'; END IF;
END $check$;
CREATE TABLE farm_v2_terrace.gonggong_control_v1(singleton boolean PRIMARY KEY CHECK(singleton),enabled boolean NOT NULL CHECK(NOT enabled));
INSERT INTO farm_v2_terrace.gonggong_control_v1 VALUES(true,false);
ALTER TABLE farm_v2_terrace.gonggong_control_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.gonggong_control_v1 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

-- Exact request and action proof. No reuse of a primary-grid, automatic, or
-- unrelated wallet permit. Locks both existing Core rows until settlement.
CREATE FUNCTION farm_v2_terrace.lock_gonggong_core_permit_v1(p_actor uuid,p_key text,p_attempt uuid)
RETURNS bigint LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $permit$
DECLARE q bigint;
BEGIN
 SELECT p.qualification INTO q FROM public.farm_v2_authorization_attempt a
 JOIN public.farm_v2_paid_operations p ON p.id=a.id
 WHERE a.id=p_attempt AND a.user_id=p_actor::text AND a.request_id=p_key AND a.action='POST:/farm/v2/terrace/grid/gonggong' AND a.state='OPEN'
 AND p.user_id=p_actor AND p.request_id=p_key AND p.action='POST:/farm/v2/terrace/grid/gonggong' AND p.state='OPEN' FOR SHARE OF a,p;
 IF NOT FOUND OR q IS NULL OR q NOT BETWEEN 0 AND 2147483647 THEN RAISE EXCEPTION 'GONGGONG_PAID_PERMIT_UNVERIFIED'; END IF;
 RETURN q;
END $permit$;

CREATE FUNCTION farm_v2_terrace.resolve_gonggong_commit_authority_v1(p_actor uuid,p_key text,p_team uuid,p_week date,p_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $proof$
DECLARE c record; ids uuid[]; q bigint; joined timestamptz; access_ jsonb; pets jsonb; friends int;
 base int; mark_ jsonb; chest jsonb; extra int;
BEGIN
 SELECT * INTO c FROM farm_v2_terrace.live_clock_v1(p_at);
 IF c.week IS DISTINCT FROM p_week OR c.weekly_closed OR public.farm_v2_identity_active(p_actor) IS NOT TRUE THEN RAISE EXCEPTION 'GONGGONG_SCOPE'; END IF;
 SELECT seated_at INTO joined FROM farm_v2_terrace.team_seats_v1 WHERE (week,team_id,occupant_id)=(p_week,p_team,p_actor) AND seated_at<=p_at FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'GONGGONG_SCOPE'; END IF;
 SELECT array_agg(id ORDER BY id) INTO ids FROM (SELECT a.id FROM public.farm_v2_authorization_attempt a WHERE a.user_id=p_actor::text AND a.request_id=p_key AND a.action='POST:/farm/v2/terrace/grid/gonggong' AND a.state='OPEN' ORDER BY a.id LIMIT 2 FOR SHARE) b;
 IF cardinality(ids) IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'GONGGONG_PAID_PERMIT_UNVERIFIED'; END IF;
 q:=farm_v2_terrace.lock_gonggong_core_permit_v1(p_actor,p_key,ids[1]);
 SELECT access_state,pet_state INTO access_,pets FROM public.farm_v2_player_state WHERE user_id=p_actor::text AND first_farm_entered_at IS NOT NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'GONGGONG_POWER_FACTS_UNVERIFIED'; END IF;
 friends:=farm_v2_terrace.lock_native_strike_friend_count_v1(p_actor,p_team,p_week,p_at);
 base:=farm_v2_terrace.compute_native_base_power_v1(access_,pets,q,friends,random());
 -- Approved layer-13 rule (2026-12-22): 山河社稷圖 and 造化神鼎 do not
 -- amplify Gonggong. Do not roll or consume these display effects here;
 -- their authoritative display rows and ordinary terrace behavior are unchanged.
 -- T04--T10 are forbidden on layer 13; only the native mark resolver is used.
 PERFORM pg_advisory_xact_lock(hashtextextended('terrace-spell-actor-v1:'||p_actor::text||':'||p_week::text,0));
 mark_:=farm_v2_terrace.resolve_native_mark_effect_v1(p_actor,p_key,p_team,p_week,'mark',1+floor(random()*5)::int,base,p_at);
 IF mark_->>'primaryKind' IS DISTINCT FROM 'mark' OR jsonb_typeof(mark_->'marks') IS DISTINCT FROM 'number' OR jsonb_typeof(mark_->'extraDamageOnly') IS DISTINCT FROM 'number' THEN RAISE EXCEPTION 'GONGGONG_MARK_UNVERIFIED'; END IF;
 extra:=(mark_->>'extraDamageOnly')::int;
 IF extra NOT IN (0,base) THEN RAISE EXCEPTION 'GONGGONG_EXTRA_UNVERIFIED'; END IF;
 chest:=terrace_chest.roll_and_seal_native_tap_v1(p_actor,p_key);
 IF coalesce(chest->>'status','') NOT IN ('no_drop','awarded') THEN RAISE EXCEPTION 'GONGGONG_CHEST_UNCONFIRMED'; END IF;
 RETURN jsonb_build_object('baseStrike',base,'marks',mark_->'marks','extraDamageOnly',extra,'primaryOnly',true,'treasureSettled',true);
END $proof$;
CREATE OR REPLACE FUNCTION farm_v2_terrace.commit_private_gonggong_v1(
 p_actor uuid,p_key text,p_team uuid,p_week date
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $hit$
DECLARE
 c record; s farm_v2_terrace.team_seats_v1%ROWTYPE;
 atime timestamptz; stone_open boolean; strikes_before bigint; used_marks integer; base integer; marks integer; points integer; extra integer;
 proof jsonb; receipt jsonb; o oid; resolver regprocedure;
BEGIN
 -- Same order as ordinary taps: request -> team -> actor/week -> seat/day
 -- -> all terrain -> mountain. A received retry never needs a fresh draw.
 receipt:=farm_v2_terrace.find_mutation_receipt_v1(p_actor,p_key,p_team,p_week,13,'gonggong','{}');
 IF receipt IS NOT NULL THEN RETURN receipt; END IF;
 PERFORM 1 FROM farm_v2_terrace.team_weeks_v1 WHERE (week,team_id)=(p_week,p_team) FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm-v2-terrace-score-v1:'||p_actor::text||':'||p_week::text,0));
 atime:=clock_timestamp();
 SELECT * INTO c FROM farm_v2_terrace.live_clock_v1(atime);
 IF c.week<>p_week OR c.weekly_closed THEN RETURN jsonb_build_object('status','closed'); END IF;
 SELECT * INTO s FROM farm_v2_terrace.team_seats_v1
 WHERE (week,team_id,occupant_id)=(p_week,p_team,p_actor) FOR UPDATE;
 IF NOT FOUND OR s.seated_at>atime THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 SELECT mark_taps INTO used_marks FROM farm_v2_terrace.live_seat_day_v1
 WHERE (week,team_id,seat_no,day)=(p_week,p_team,s.seat_no,c.day) FOR UPDATE;
 used_marks:=coalesce(used_marks,0);

 PERFORM 1 FROM farm_v2_terrace.live_layers_v1 WHERE (week,team_id)=(p_week,p_team) ORDER BY layer_no FOR UPDATE;
 PERFORM 1 FROM farm_v2_terrace.live_tiles_v1 WHERE (week,team_id)=(p_week,p_team) ORDER BY layer_no,slot FOR UPDATE;
 PERFORM 1 FROM farm_v2_terrace.live_tile_geometry_v1 WHERE (week,team_id)=(p_week,p_team) ORDER BY layer_no,slot FOR UPDATE;
 IF (SELECT count(*) FROM farm_v2_terrace.live_layers_v1 WHERE (week,team_id)=(p_week,p_team))<>12
 OR (SELECT count(*) FROM farm_v2_terrace.live_tiles_v1 WHERE (week,team_id)=(p_week,p_team))<>664
 OR EXISTS(SELECT FROM farm_v2_terrace.live_layers_v1 l WHERE (l.week,l.team_id)=(p_week,p_team)
 AND (l.layer_no NOT BETWEEN 1 AND 12 OR l.slot_count IS DISTINCT FROM (ARRAY[16,19,22,25,36,44,54,64,76,88,100,120])[l.layer_no])) OR EXISTS(
  SELECT 1 FROM farm_v2_terrace.live_layers_v1 l
  LEFT JOIN farm_v2_terrace.live_tiles_v1 t USING(week,team_id,layer_no)
  LEFT JOIN farm_v2_terrace.live_tile_geometry_v1 g USING(week,team_id,layer_no,slot)
  WHERE (l.week,l.team_id)=(p_week,p_team)
  GROUP BY l.layer_no,l.slot_count HAVING count(t.slot)<>l.slot_count OR count(g.slot)<>l.slot_count
 ) THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 IF EXISTS(SELECT 1 FROM farm_v2_terrace.live_tiles_v1 WHERE (week,team_id)=(p_week,p_team) AND barrier>0)
 THEN RETURN jsonb_build_object('status','closed'); END IF;
 SELECT is_open,committed_strikes INTO stone_open,strikes_before FROM farm_v2_terrace.live_gonggong_v1
 WHERE (week,team_id)=(p_week,p_team) FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 IF NOT stone_open THEN RETURN jsonb_build_object('status','closed'); END IF;
 IF used_marks>=3 THEN RETURN jsonb_build_object('status','daily_limit'); END IF;

 -- Owner authority resolves
 -- actor-bound power and T02 damage-only effects, and atomically
 -- settles the real natural treasure draw and any award.

 resolver:=to_regprocedure('farm_v2_terrace.resolve_gonggong_commit_authority_v1(uuid,text,uuid,date,timestamp with time zone)');
 SELECT relowner INTO o FROM pg_class WHERE oid='farm_v2_terrace.live_gonggong_v1'::regclass;
 IF resolver IS NULL OR NOT EXISTS(SELECT 1 FROM pg_proc WHERE oid=resolver AND proowner=o
    AND prokind='f' AND NOT prosecdef AND prorettype='jsonb'::regtype)
 THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 EXECUTE 'SELECT farm_v2_terrace.resolve_gonggong_commit_authority_v1($1,$2,$3,$4,$5)'
  INTO proof USING p_actor,p_key,p_team,p_week,atime;
 IF jsonb_typeof(proof) IS DISTINCT FROM 'object' OR proof->'treasureSettled' IS DISTINCT FROM 'true'::jsonb
 OR proof->'primaryOnly' IS DISTINCT FROM 'true'::jsonb OR jsonb_typeof(proof->'baseStrike') IS DISTINCT FROM 'number'
 OR jsonb_typeof(proof->'marks') IS DISTINCT FROM 'number'
 OR proof->>'baseStrike' !~ '^[0-9]{2,3}$' OR proof->>'marks' !~ '^[1-5]$'
 THEN RAISE EXCEPTION 'GONGGONG_AUTHORITY_UNCONFIRMED'; END IF;
 base:=(proof->>'baseStrike')::int;
 marks:=(proof->>'marks')::int;
 IF jsonb_typeof(proof->'extraDamageOnly') IS DISTINCT FROM 'number' THEN RAISE EXCEPTION 'GONGGONG_EXTRA_UNVERIFIED'; END IF;
 extra:=(proof->>'extraDamageOnly')::int;
 IF extra NOT IN (0,base) THEN RAISE EXCEPTION 'GONGGONG_EXTRA_UNVERIFIED'; END IF;
 IF NOT EXISTS(SELECT FROM farm_v2_terrace.native_mark_effect_uses_v1 m
 WHERE (m.actor_id,m.request_key,m.team_id,m.week)=(p_actor,p_key,p_team,p_week)
 AND m.result->'marks'=proof->'marks' AND m.result->'extraDamageOnly'=proof->'extraDamageOnly' AND m.result->>'primaryKind'='mark')
 OR NOT EXISTS(SELECT FROM terrace_chest.native_tap_links_v1 l WHERE (l.actor_id,l.request_key)=(p_actor,p_key))
 THEN RAISE EXCEPTION 'GONGGONG_NATIVE_RECEIPT_SOURCE_REQUIRED'; END IF;
 IF base NOT BETWEEN 30 AND 157 THEN RAISE EXCEPTION 'GONGGONG_AUTHORITY_UNCONFIRMED'; END IF;

 -- The shared score helper takes a finite-grid cap. Gonggong is unbreakable,
 -- so pass base as the cap and count the full effective natural base strike.
 points:=farm_v2_terrace.reserve_personal_score_v1(p_actor,p_key,p_team,p_week,13::smallint,atime,'mark',base,base);
 UPDATE farm_v2_terrace.live_gonggong_v1 SET committed_strikes=strikes_before+1
 WHERE (week,team_id)=(p_week,p_team) AND is_open AND committed_strikes=strikes_before;
 IF NOT FOUND THEN RAISE EXCEPTION 'GONGGONG_LIFECYCLE_CHANGED'; END IF;
 INSERT INTO farm_v2_terrace.live_seat_day_v1 AS q (week,team_id,seat_no,day,mark_taps)
 VALUES(p_week,p_team,s.seat_no,c.day,1)
 ON CONFLICT(week,team_id,seat_no,day) DO UPDATE SET mark_taps=q.mark_taps+1
 WHERE q.mark_taps=used_marks;
 IF NOT FOUND THEN RAISE EXCEPTION 'GONGGONG_QUOTA_CHANGED'; END IF;
 INSERT INTO farm_v2_terrace.live_actor_team_scores_v1 AS a (week,team_id,actor_id,marks,effective_base_breaks)
 VALUES(p_week,p_team,p_actor,marks,points)
 ON CONFLICT(week,team_id,actor_id) DO UPDATE
 SET marks=a.marks+excluded.marks,effective_base_breaks=a.effective_base_breaks+excluded.effective_base_breaks;
 receipt:=jsonb_build_object('status','ok','damage',base+extra,'marks',marks);
 RETURN farm_v2_terrace.complete_mutation_receipt_v1(p_actor,p_key,p_team,p_week,13,'gonggong','{}',receipt);
END $hit$;
REVOKE ALL ON FUNCTION farm_v2_terrace.commit_private_gonggong_v1(uuid,text,uuid,date)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

CREATE FUNCTION farm_v2_terrace.commit_gonggong_attempt_v1(p_actor uuid,p_attempt uuid,p_request text,p_team uuid,p_week date)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $attempt$
DECLARE receipt jsonb;
BEGIN
 IF session_user<>'farm_v2_runtime' OR p_actor IS NULL OR p_attempt IS NULL OR p_request IS NULL OR p_request !~ '^[A-Za-z0-9._:-]{1,120}$' OR p_request LIKE 'auto-hunt:v1:%' OR p_team IS NULL OR p_week IS NULL OR NOT isfinite(p_week) OR extract(isodow from p_week)<>1 OR public.farm_v2_identity_active(p_actor) IS NOT TRUE THEN RETURN jsonb_build_object('status','closed'); END IF;
 PERFORM FROM farm_v2_terrace.gonggong_control_v1 WHERE singleton AND enabled FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','closed'); END IF;
 PERFORM farm_v2_terrace.lock_gonggong_core_permit_v1(p_actor,p_request,p_attempt);
 receipt:=farm_v2_terrace.commit_private_gonggong_v1(p_actor,p_request,p_team,p_week);
 IF receipt->>'status'='ok' THEN
  SET CONSTRAINTS farm_v2_terrace.personal_score_receipt_scope,farm_v2_terrace.native_mark_effects_verified_after_receipt,terrace_chest.native_chest_tap_source_at_commit IMMEDIATE;
  SET CONSTRAINTS farm_v2_terrace.personal_score_receipt_scope,farm_v2_terrace.native_mark_effects_verified_after_receipt,terrace_chest.native_chest_tap_source_at_commit DEFERRED;
 END IF;
 RETURN receipt;
END $attempt$;
REVOKE ALL ON FUNCTION farm_v2_terrace.lock_gonggong_core_permit_v1(uuid,text,uuid),farm_v2_terrace.resolve_gonggong_commit_authority_v1(uuid,text,uuid,date,timestamptz),farm_v2_terrace.commit_gonggong_attempt_v1(uuid,uuid,text,uuid,date) FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
-- Deliberately no runtime grant: after real isolated validation and rule approval,
-- a separately authorized increment may remove the CHECK(NOT enabled) and grant
-- only this wrapper, then enable it. Never grant resolver/permit/commit directly.
DO $formal_after$
BEGIN
 IF NOT EXISTS(SELECT FROM farm_v2_terrace.manual_primary_control_v1 WHERE singleton AND enabled)
    OR NOT EXISTS(SELECT FROM farm_v2_terrace_chest_delivery.native_gate_v1 WHERE singleton AND NOT enabled)
    OR NOT EXISTS(SELECT FROM farm_v2_terrace.gonggong_control_v1 WHERE singleton AND NOT enabled)
    OR EXISTS(SELECT FROM unnest(ARRAY['anon','authenticated','service_role','farm_v2_runtime']) role
      CROSS JOIN unnest(ARRAY[
        'farm_v2_terrace.lock_gonggong_core_permit_v1(uuid,text,uuid)',
        'farm_v2_terrace.resolve_gonggong_commit_authority_v1(uuid,text,uuid,date,timestamptz)',
        'farm_v2_terrace.commit_gonggong_attempt_v1(uuid,uuid,text,uuid,date)',
        'farm_v2_terrace.commit_private_gonggong_v1(uuid,text,uuid,date)',
        'farm_v2_terrace_sealed_private.seal_published_rank(uuid,smallint)'
      ]) sig WHERE has_function_privilege(role,sig,'EXECUTE'))
    OR NOT has_function_privilege('farm_v2_runtime','farm_v2_terrace_chest_delivery.read_mine(uuid)','EXECUTE')
    OR NOT has_function_privilege('farm_v2_runtime','farm_v2_terrace_chest_delivery.open_mine(uuid,uuid,text,integer)','EXECUTE')
    OR EXISTS(SELECT FROM unnest(ARRAY['anon','authenticated','service_role']) role
      CROSS JOIN unnest(ARRAY['farm_v2_terrace_chest_delivery.read_mine(uuid)','farm_v2_terrace_chest_delivery.open_mine(uuid,uuid,text,integer)']) sig
      WHERE has_function_privilege(role,sig,'EXECUTE'))
 THEN RAISE EXCEPTION 'TERRACE_CLOSED_ADVANCED_FORMAL_GUARD_CHANGED'; END IF;
END $formal_after$;

-- Owner-side T04/T06 adapter. One usage and one debit; no seat charge, marks,
-- treasure draw or individual rank credit. The last square requires the
-- separately attested layer payout path, never a partial settlement.

CREATE TABLE farm_v2_terrace.native_damage_spell_uses_v1(
 actor_id uuid NOT NULL,request_key text NOT NULL,week date NOT NULL,team_id uuid NOT NULL,
 spell text NOT NULL CHECK(spell IN ('T04','T06')),used_at timestamptz NOT NULL CHECK(isfinite(used_at)),
 PRIMARY KEY(actor_id,request_key),FOREIGN KEY(week,team_id) REFERENCES farm_v2_terrace.team_weeks_v1,
 FOREIGN KEY(actor_id,request_key) REFERENCES farm_v2_terrace.mutation_receipts_v1 DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX native_damage_spell_week_cap_v1 ON farm_v2_terrace.native_damage_spell_uses_v1(actor_id,week,spell);
ALTER TABLE farm_v2_terrace.native_damage_spell_uses_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.native_damage_spell_uses_v1 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

CREATE FUNCTION farm_v2_terrace.commit_private_damage_spell_v1(
 p_actor uuid,p_key text,p_team uuid,p_week date,p_layer smallint,p_spell text,p_slot smallint
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog AS $spell$
DECLARE
 clock_row record; atime timestamptz; target record; expected smallint;
 q jsonb; old jsonb; item text; plan jsonb:='[]'::jsonb; hit int; total_damage int:=0;
 complete_count int; active_count int; used int; left_ int; used_cap int; final_hit boolean; payout_ok boolean;
BEGIN
 IF p_layer IS NULL OR p_layer NOT BETWEEN 1 AND 12 OR p_spell IS NULL OR p_spell NOT IN('T04','T06')
 OR (p_spell='T04')<>(p_slot IS NOT NULL) OR (p_slot IS NOT NULL AND p_slot<0)
 THEN RETURN jsonb_build_object('status','wrong_layer'); END IF;
 q:=jsonb_build_object('id',p_spell,'slot',p_slot);
 old:=farm_v2_terrace.find_mutation_receipt_v1(p_actor,p_key,p_team,p_week,p_layer,'damage',q);
 IF old IS NOT NULL THEN RETURN old; END IF;
 PERFORM FROM farm_v2_terrace.team_weeks_v1 WHERE (week,team_id)=(p_week,p_team) FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('terrace-spell-actor-v1:'||p_actor::text||':'||p_week::text,0));
 atime:=clock_timestamp();
 SELECT * INTO clock_row FROM farm_v2_terrace.live_clock_v1(atime);
 IF clock_row.week IS DISTINCT FROM p_week OR clock_row.weekly_closed THEN RETURN jsonb_build_object('status','wrong_layer'); END IF;
 PERFORM FROM farm_v2_terrace.team_seats_v1 WHERE (week,team_id,occupant_id)=(p_week,p_team,p_actor) AND seated_at<=atime FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 IF (SELECT count(*) FROM farm_v2_terrace.live_tiles_v1 WHERE (week,team_id)=(p_week,p_team))<>664
 THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 SELECT min(layer_no) INTO expected FROM farm_v2_terrace.live_tiles_v1
   WHERE (week,team_id)=(p_week,p_team) AND barrier>0;
 IF expected IS DISTINCT FROM p_layer THEN RETURN jsonb_build_object('status','wrong_layer'); END IF;
 SELECT count(*) INTO active_count FROM farm_v2_terrace.live_tiles_v1
   WHERE (week,team_id,layer_no)=(p_week,p_team,p_layer) AND barrier>0;
 complete_count:=0;
 FOR target IN SELECT t.slot,t.barrier
   FROM farm_v2_terrace.live_tiles_v1 t JOIN farm_v2_terrace.sealed_terrain_v1 s ON (s.layer,s.slot)=(t.layer_no,t.slot)
   WHERE (t.week,t.team_id,t.layer_no)=(p_week,p_team,p_layer) AND t.barrier>0 AND s.kind=t.material
    AND (p_spell='T06' OR (t.slot=p_slot AND t.material='rock'))
   ORDER BY random() LIMIT CASE WHEN p_spell='T06' THEN 3 ELSE 1 END FOR UPDATE OF t
 LOOP
  hit:=CASE WHEN p_spell='T04' THEN target.barrier ELSE least(target.barrier,80+floor(random()*41)::int) END;
  left_:=target.barrier-hit;
  total_damage:=total_damage+hit;
  complete_count:=complete_count+CASE WHEN left_=0 THEN 1 ELSE 0 END;
  plan:=plan||jsonb_build_array(jsonb_build_object('slot',target.slot,'damage',hit,'barrier_left',left_,'cleared',left_=0));
 END LOOP;
 IF plan='[]'::jsonb THEN RETURN jsonb_build_object('status',CASE WHEN p_spell='T04' THEN 'rock_required' ELSE 'no_obstacles' END); END IF;
 final_hit:=complete_count=active_count;
 IF final_hit AND to_regprocedure('farm_v2_terrace.settle_native_layer_fruit_v1(uuid,text,uuid,date,smallint,timestamptz)') IS NULL
 THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 used_cap:=CASE WHEN p_spell='T04' THEN 3 ELSE 2 END;
 SELECT count(*) INTO used FROM farm_v2_terrace.native_damage_spell_uses_v1
  WHERE (actor_id,week,spell)=(p_actor,p_week,p_spell);
 IF used>=used_cap THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 PERFORM FROM public.farm_v2_player_state WHERE user_id=p_actor::text FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 item:='farm_tian_gong_'||lower(p_spell);
 UPDATE public.farm_v2_consumable_balances SET quantity=quantity-1,updated_at=greatest(updated_at,atime)
  WHERE user_id=p_actor::text AND item_id=item AND quantity>0;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','unconfirmed'); END IF;
 INSERT INTO public.farm_v2_consumable_ledger(user_id,item_id,quantity,source_type,source_key,created_at)
 VALUES(p_actor::text,item,-1,'farm_v2_terrace_damage_spell',p_key,atime);
 UPDATE farm_v2_terrace.live_tiles_v1 AS t SET barrier=(j->>'barrier_left')::int
 FROM jsonb_array_elements(plan) j WHERE (t.week,t.team_id,t.layer_no)=(p_week,p_team,p_layer)
  AND t.slot=(j->>'slot')::int AND t.barrier=(j->>'barrier_left')::int+(j->>'damage')::int;
 GET DIAGNOSTICS complete_count=ROW_COUNT;
 IF complete_count<>jsonb_array_length(plan) THEN RAISE EXCEPTION 'TERRACE_DAMAGE_TARGET_DRIFT'; END IF;
 IF final_hit THEN
  EXECUTE 'select farm_v2_terrace.settle_native_layer_fruit_v1($1,$2,$3,$4,$5,$6)'
   INTO payout_ok USING p_actor,p_key,p_team,p_week,p_layer,atime;
  IF payout_ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'TERRACE_DAMAGE_LAYER_PAYOUT_UNCONFIRMED'; END IF;
 END IF;
 INSERT INTO farm_v2_terrace.live_team_scores_v1 AS s(week,team_id,harmony) VALUES(p_week,p_team,total_damage)
  ON CONFLICT(week,team_id) DO UPDATE SET harmony=s.harmony+excluded.harmony;
 INSERT INTO farm_v2_terrace.native_damage_spell_uses_v1 VALUES(p_actor,p_key,p_week,p_team,p_spell,atime);
 RETURN farm_v2_terrace.complete_mutation_receipt_v1(p_actor,p_key,p_team,p_week,p_layer,'damage',q,
  jsonb_build_object('status','ok','targets',plan,'marks',0));
END $spell$;
REVOKE ALL ON FUNCTION farm_v2_terrace.commit_private_damage_spell_v1(uuid,text,uuid,date,smallint,text,smallint)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

-- Forward-only #04 release candidate. No gameplay gate is activated.
-- Exact 4443a652 rule bodies, guarded against unknown source or role drift.
-- Serialize replacement against already-live manual taps without changing
-- their enabled control. The same transaction installs an independently closed
-- talisman boundary. A mismatch aborts the entire transaction.

SET LOCAL lock_timeout='5s';
DO $guard$
DECLARE
 a regprocedure:=to_regprocedure('farm_v2_terrace.activate_native_mark_effect_v1(uuid,text,uuid,date,smallint,text)');
 b regprocedure:=to_regprocedure('farm_v2_terrace.resolve_native_amplification_v1(uuid,text,uuid,date,text,integer,timestamptz)');
 c regprocedure:=to_regprocedure('farm_v2_terrace.activate_native_fruit_talisman_v1(uuid,text,uuid,date,smallint,text)');
 d regprocedure:=to_regprocedure('farm_v2_terrace.commit_private_damage_spell_v1(uuid,text,uuid,date,smallint,text,smallint)');
 owner_oid oid;
 old_gate_open boolean;
 auto_gate_open boolean;
BEGIN
 SELECT oid INTO owner_oid FROM pg_roles WHERE rolname=current_user;
 IF a IS NULL OR b IS NULL OR c IS NULL OR d IS NULL
 OR to_regprocedure('farm_v2_terrace.find_mutation_receipt_v1(uuid,text,uuid,date,integer,text,jsonb)') IS NULL
 OR to_regprocedure('farm_v2_terrace.commit_native_event_interaction_v1(uuid,text,uuid,date,smallint,text)') IS NULL
 OR to_regprocedure('public.farm_v2_identity_active(uuid)') IS NULL
 OR to_regclass('farm_v2_terrace.native_event_control_v1') IS NULL
 OR to_regclass('farm_v2_terrace.talisman_native_control_v1') IS NOT NULL
 OR to_regprocedure('farm_v2_terrace.commit_native_talisman_attempt_v1(uuid,uuid,text,uuid,date,smallint,text,text,smallint)') IS NOT NULL
 OR EXISTS(SELECT FROM pg_proc WHERE oid IN (a,b,c,d) AND (proowner<>owner_oid OR prosecdef))
 OR EXISTS(SELECT FROM pg_roles WHERE rolname='farm_v2_runtime' AND (rolsuper OR rolbypassrls OR rolcreaterole))
 OR EXISTS(SELECT FROM unnest(ARRAY[a,b,c,d]) f WHERE
    has_function_privilege('farm_v2_runtime',f,'EXECUTE')
 OR has_function_privilege('anon',f,'EXECUTE')
 OR has_function_privilege('authenticated',f,'EXECUTE')
 OR has_function_privilege('service_role',f,'EXECUTE'))
 THEN RAISE EXCEPTION 'TERRACE_TALISMAN_FORWARD_BASE_REQUIRED'; END IF;
 -- Current production takes FOR SHARE here before every native manual write.
 -- Wait for those transactions rather than setting enabled=false.
 PERFORM FROM farm_v2_terrace.manual_primary_control_v1 WHERE singleton AND enabled FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'TERRACE_TALISMAN_FORMAL_MANUAL_BASE_REQUIRED'; END IF;
 -- Old direct adapter and auto writers must remain blocked during the swap.
 IF to_regclass('farm_v2_terrace.grid_write_control_v1') IS NOT NULL THEN
   EXECUTE 'SELECT enabled FROM farm_v2_terrace.grid_write_control_v1 WHERE singleton FOR UPDATE' INTO old_gate_open;
   IF old_gate_open IS DISTINCT FROM false THEN RAISE EXCEPTION 'TERRACE_TALISMAN_OLD_WRITE_PATH_OPEN'; END IF;
 END IF;
 IF to_regclass('farm_v2_terrace.auto_hunt_run_control_v1') IS NOT NULL THEN
   EXECUTE 'SELECT enabled FROM farm_v2_terrace.auto_hunt_run_control_v1 WHERE singleton FOR UPDATE' INTO auto_gate_open;
   IF auto_gate_open IS DISTINCT FROM false THEN RAISE EXCEPTION 'TERRACE_TALISMAN_AUTO_PATH_OPEN'; END IF;
 END IF;
 IF (SELECT encode(sha256(convert_to(replace(prosrc,E'\r\n',E'\n'),'UTF8')),'hex') FROM pg_proc WHERE oid=a)
      NOT IN ('d4297a1509503349f5ad17e46aa6705d765164c6367c8ecad43f23ae81a74f1e','48574f7035967d552d7a15f796d03688706d1e367750a15d60564c3e4205469c')
 OR (SELECT encode(sha256(convert_to(replace(prosrc,E'\r\n',E'\n'),'UTF8')),'hex') FROM pg_proc WHERE oid=b)
      NOT IN ('2c3a829195056bce60fd79b291b201e5f7bf29e86b4fe2fc5fa3449edf4f3c12','4463e1ebc74f499b672f802fc3a43c8a5039c47b30bd556a6698d10132f02f3e')
 THEN RAISE EXCEPTION 'TERRACE_TALISMAN_RULE_BODY_DRIFT'; END IF;
END $guard$;
CREATE OR REPLACE FUNCTION farm_v2_terrace.activate_native_mark_effect_v1(
 p_actor uuid,p_key text,p_team uuid,p_week date,p_layer smallint,p_id text
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog AS $activate$
DECLARE clock_row record; atime timestamptz; joined timestamptz; previous jsonb;
 params jsonb; limit_ integer; actual_layer integer; item text;
BEGIN
 IF p_layer IS NULL OR p_layer NOT BETWEEN 1 AND 13 OR p_id IS NULL OR p_id NOT IN ('T01','T02','T03','T05','T11','T12') OR (p_layer=13 AND p_id='T05')
 THEN RETURN jsonb_build_object('status','closed'); END IF;
 params:=jsonb_build_object('id',p_id);
 previous:=farm_v2_terrace.find_mutation_receipt_v1(p_actor,p_key,p_team,p_week,p_layer,'talisman',params);
 IF previous IS NOT NULL THEN RETURN previous; END IF;
 PERFORM FROM farm_v2_terrace.team_weeks_v1 WHERE (week,team_id)=(p_week,p_team) FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','closed'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('terrace-spell-actor-v1:'||p_actor::text||':'||p_week::text,0));
 atime:=clock_timestamp();
 SELECT * INTO clock_row FROM farm_v2_terrace.live_clock_v1(atime);
 IF clock_row.weekly_closed OR clock_row.week IS DISTINCT FROM p_week
 THEN RETURN jsonb_build_object('status','weekly_closed'); END IF;
 SELECT seated_at INTO joined FROM farm_v2_terrace.team_seats_v1
  WHERE (week,team_id,occupant_id)=(p_week,p_team,p_actor) AND seated_at<=atime FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','closed'); END IF;
 IF (SELECT count(*) FROM farm_v2_terrace.live_tiles_v1 WHERE (week,team_id)=(p_week,p_team))<>664
 THEN RETURN jsonb_build_object('status','closed'); END IF;
 SELECT coalesce(min(layer_no),13) INTO actual_layer FROM farm_v2_terrace.live_tiles_v1 WHERE (week,team_id)=(p_week,p_team) AND barrier>0;
 IF actual_layer<>p_layer THEN RETURN jsonb_build_object('status','wrong_layer'); END IF;
 IF p_layer=13 AND NOT EXISTS(SELECT FROM farm_v2_terrace.live_gonggong_v1 WHERE (week,team_id)=(p_week,p_team) AND is_open)
 THEN RETURN jsonb_build_object('status','closed'); END IF;
 -- Final approved T01/T03 coexist; resolver gives T03 priority without
 -- consuming T01 charges. Still reject same-ID and T11/T12 overlap.
 IF EXISTS(SELECT FROM farm_v2_terrace.native_mark_effects_v1 e
  WHERE (e.actor_id,e.week,e.team_id,e.joined_at)=(p_actor,p_week,p_team,joined) AND e.remaining>0
  AND (e.talisman=p_id
     OR (e.talisman IN ('T11','T12') AND p_id IN ('T11','T12'))))
 THEN RETURN jsonb_build_object('status','closed'); END IF;
 limit_:=CASE WHEN p_id IN('T03','T12') THEN 1 WHEN p_id IN('T05','T11') THEN 3 ELSE 5 END;
 IF (SELECT count(*) FROM farm_v2_terrace.native_mark_effects_v1
   WHERE (actor_id,week,talisman)=(p_actor,p_week,p_id))>=limit_
 THEN RETURN jsonb_build_object('status','daily_limit'); END IF;
 PERFORM FROM public.farm_v2_player_state WHERE user_id=p_actor::text FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','closed'); END IF;
 item:='farm_tian_gong_'||lower(p_id);
 UPDATE public.farm_v2_consumable_balances SET quantity=quantity-1,updated_at=greatest(updated_at,atime)
 WHERE user_id=p_actor::text AND item_id=item AND quantity>0;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','closed'); END IF;
 INSERT INTO public.farm_v2_consumable_ledger(user_id,item_id,quantity,source_type,source_key,created_at)
 VALUES (p_actor::text,item,-1,'farm_v2_terrace_mark_talisman',p_key,atime);
 INSERT INTO farm_v2_terrace.native_mark_effects_v1 VALUES
  (p_actor,p_key,p_week,p_team,p_id,CASE WHEN p_id IN('T03','T11','T12') THEN 1 ELSE 3 END,atime,joined);
 RETURN farm_v2_terrace.complete_mutation_receipt_v1(p_actor,p_key,p_team,p_week,p_layer,'talisman',params,'{"status":"ok"}');
END $activate$;
CREATE OR REPLACE FUNCTION farm_v2_terrace.resolve_native_amplification_v1(
 p_actor uuid,p_key text,p_team uuid,p_week date,p_kind text,p_base int,p_at timestamptz
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog AS $amp$
DECLARE
 prior farm_v2_terrace.native_primary_amplification_uses_v1%ROWTYPE; charge farm_v2_terrace.native_mark_effects_v1%ROWTYPE;
 c record; joined timestamptz; display jsonb; has_t05 boolean; has_ding boolean; proc boolean:=false; t05_proc boolean:=false; ding_proc boolean:=false; plan jsonb;
BEGIN
 IF p_actor IS NULL OR p_team IS NULL OR p_week IS NULL OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9._:-]{1,120}$'
 OR p_kind IS NULL OR p_kind NOT IN ('mark','assist') OR p_base IS NULL OR p_base NOT BETWEEN 30 AND 157
 OR p_at IS NULL OR NOT isfinite(p_at) THEN RAISE EXCEPTION 'TERRACE_NATIVE_AMPLIFICATION_SCOPE'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm-v2-terrace-receipt-v1:'||p_actor::text||':'||p_key,0));
 SELECT * INTO prior FROM farm_v2_terrace.native_primary_amplification_uses_v1 WHERE (actor_id,request_key)=(p_actor,p_key);
 IF FOUND THEN
  IF (prior.week,prior.team_id) IS DISTINCT FROM (p_week,p_team)
  THEN RAISE EXCEPTION 'TERRACE_NATIVE_AMPLIFICATION_REPLAY_MISMATCH'; END IF;
  RETURN prior.result;
 END IF;
 PERFORM FROM farm_v2_terrace.team_weeks_v1 WHERE (week,team_id)=(p_week,p_team) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'TERRACE_NATIVE_AMPLIFICATION_SCOPE'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('terrace-spell-actor-v1:'||p_actor::text||':'||p_week::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/display/'||p_actor::text,0));
 SELECT * INTO c FROM farm_v2_terrace.live_clock_v1(p_at);
 SELECT seated_at INTO joined FROM farm_v2_terrace.team_seats_v1
  WHERE (week,team_id,occupant_id)=(p_week,p_team,p_actor) AND seated_at<=p_at FOR UPDATE;
 IF NOT FOUND OR c.week IS DISTINCT FROM p_week OR c.weekly_closed THEN RAISE EXCEPTION 'TERRACE_NATIVE_AMPLIFICATION_SCOPE'; END IF;
 IF to_regprocedure('public.farm_v2_terrace_treasure_effects_at(uuid,timestamptz)') IS NULL
 THEN RETURN jsonb_build_object('status','source_unverified'); END IF;
 display:=public.farm_v2_terrace_treasure_effects_at(p_actor,p_at);
 IF display->'double_damage_chance_bps' IS NULL OR display->>'double_damage_chance_bps' NOT IN ('0','1000')
 THEN RETURN jsonb_build_object('status','source_unverified'); END IF;
 has_ding:=display->>'double_damage_chance_bps'='1000';
 SELECT * INTO charge FROM farm_v2_terrace.native_mark_effects_v1
 WHERE (actor_id,team_id,week,joined_at)=(p_actor,p_team,p_week,joined)
   AND talisman='T05' AND remaining>0 AND activated_at<=p_at
 ORDER BY activated_at,request_key LIMIT 1 FOR UPDATE;
 has_t05:=FOUND;
 -- Final approved 12/14 authority: independently roll each active effect,
 -- then cap primary impact at double; T02 damage-only remains separate.
 IF has_t05 THEN
  t05_proc:=random()<0.30;
  UPDATE farm_v2_terrace.native_mark_effects_v1 SET remaining=remaining-1 WHERE (actor_id,request_key)=(p_actor,charge.request_key);
 END IF;
 IF has_ding THEN ding_proc:=random()<0.10; END IF;
 proc:=t05_proc OR ding_proc;
 plan:=jsonb_build_object('status','ok','baseStrike',p_base,'primaryDamage',p_base*(CASE WHEN proc THEN 2 ELSE 1 END),
  'primaryKind',p_kind,'amplifier',CASE WHEN has_t05 AND has_ding THEN 'T05+DING' WHEN has_t05 THEN 'T05' WHEN has_ding THEN 'DING' END);
 INSERT INTO farm_v2_terrace.native_primary_amplification_uses_v1 VALUES(p_actor,p_key,p_week,p_team,plan);
 RETURN plan;
END $amp$;
REVOKE ALL ON FUNCTION farm_v2_terrace.activate_native_mark_effect_v1(uuid,text,uuid,date,smallint,text),farm_v2_terrace.resolve_native_amplification_v1(uuid,text,uuid,date,text,integer,timestamptz) FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
CREATE TABLE farm_v2_terrace.talisman_native_control_v1(singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),enabled boolean NOT NULL DEFAULT false);
INSERT INTO farm_v2_terrace.talisman_native_control_v1(singleton) VALUES(true);
ALTER TABLE farm_v2_terrace.talisman_native_control_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.talisman_native_control_v1 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

CREATE FUNCTION farm_v2_terrace.commit_native_talisman_attempt_v1(
 p_actor uuid,p_attempt uuid,p_request text,p_team uuid,p_week date,p_layer smallint,
 p_operation text,p_id text,p_slot smallint
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $talisman$
DECLARE action_ text; params jsonb; previous jsonb; cap integer;
BEGIN
 IF session_user<>'farm_v2_runtime' OR p_actor IS NULL OR p_attempt IS NULL OR p_team IS NULL
 OR p_request IS NULL OR p_request !~ '^[A-Za-z0-9._:-]{1,120}$'
 OR p_request LIKE 'auto-hunt:v1:%' OR p_request LIKE 'auto-event:v1:%'
 OR p_week IS NULL OR NOT isfinite(p_week) OR extract(isodow FROM p_week)<>1
 OR p_layer IS NULL OR p_layer NOT BETWEEN 1 AND 12 OR p_id IS NULL
 OR p_operation IS NULL OR p_operation NOT IN ('talisman','damage')
 THEN RETURN jsonb_build_object('status','identity_required'); END IF;
 cap:=(ARRAY[16,19,22,25,36,44,54,64,76,88,100,120])[p_layer];
 IF p_operation='damage' THEN
   IF p_id NOT IN ('T04','T06') OR (p_id='T04')<>(p_slot IS NOT NULL)
     OR (p_slot IS NOT NULL AND (p_slot<0 OR p_slot>=cap)) THEN RETURN '{"status":"identity_required"}'::jsonb; END IF;
   action_:='POST:/farm/v2/terrace/grid/talisman/damage';
   params:=jsonb_build_object('id',p_id,'slot',p_slot);
 ELSE
   IF p_slot IS NOT NULL OR p_id NOT IN ('T01','T02','T03','T05','T07','T08','T09','T10','T11','T12')
   THEN RETURN '{"status":"identity_required"}'::jsonb; END IF;
   action_:='POST:/farm/v2/terrace/grid/talisman';
   params:=jsonb_build_object('id',p_id);
 END IF;
 PERFORM FROM public.farm_v2_authorization_attempt a WHERE
  (a.id,a.user_id,a.request_id,a.action,a.state)=(p_attempt,p_actor::text,p_request,action_,'OPEN') FOR SHARE;
 IF NOT FOUND OR public.farm_v2_identity_active(p_actor) IS NOT TRUE THEN RETURN '{"status":"identity_required"}'::jsonb; END IF;
 PERFORM FROM public.farm_v2_paid_operations p WHERE
  (p.id,p.user_id,p.request_id,p.action,p.state)=(p_attempt,p_actor,p_request,action_,'OPEN') FOR SHARE;
 IF NOT FOUND THEN RETURN '{"status":"identity_required"}'::jsonb; END IF;
 PERFORM FROM farm_v2_terrace.talisman_native_control_v1 WHERE singleton AND enabled FOR SHARE;
 IF NOT FOUND THEN RETURN '{"status":"closed"}'::jsonb; END IF;
 previous:=farm_v2_terrace.find_mutation_receipt_v1(p_actor,p_request,p_team,p_week,p_layer,p_operation,params);
 IF previous IS NOT NULL THEN RETURN previous; END IF;
 -- The fortune effects are only meaningful when actual event delivery is open.
 IF p_id IN ('T11','T12') THEN
   PERFORM FROM farm_v2_terrace.native_event_control_v1 WHERE singleton AND enabled FOR SHARE;
   IF NOT FOUND THEN RETURN '{"status":"closed"}'::jsonb; END IF;
 END IF;
 IF p_operation='damage' THEN
   RETURN farm_v2_terrace.commit_private_damage_spell_v1(p_actor,p_request,p_team,p_week,p_layer,p_id,p_slot);
 ELSIF p_id IN ('T07','T08','T09','T10') THEN
   RETURN farm_v2_terrace.activate_native_fruit_talisman_v1(p_actor,p_request,p_team,p_week,p_layer,p_id);
 ELSE
   RETURN farm_v2_terrace.activate_native_mark_effect_v1(p_actor,p_request,p_team,p_week,p_layer,p_id);
 END IF;
END $talisman$;
REVOKE ALL ON FUNCTION farm_v2_terrace.commit_native_talisman_attempt_v1(uuid,uuid,text,uuid,date,smallint,text,text,smallint) FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
GRANT EXECUTE ON FUNCTION farm_v2_terrace.commit_native_talisman_attempt_v1(uuid,uuid,text,uuid,date,smallint,text,text,smallint) TO farm_v2_runtime;
DO $verify$
BEGIN
 IF NOT EXISTS(SELECT FROM farm_v2_terrace.manual_primary_control_v1 WHERE singleton AND enabled)
 OR NOT EXISTS(SELECT FROM farm_v2_terrace.talisman_native_control_v1 WHERE singleton AND NOT enabled)
 OR has_function_privilege('anon','farm_v2_terrace.commit_native_talisman_attempt_v1(uuid,uuid,text,uuid,date,smallint,text,text,smallint)','EXECUTE')
 OR has_function_privilege('authenticated','farm_v2_terrace.commit_native_talisman_attempt_v1(uuid,uuid,text,uuid,date,smallint,text,text,smallint)','EXECUTE')
 OR has_function_privilege('service_role','farm_v2_terrace.commit_native_talisman_attempt_v1(uuid,uuid,text,uuid,date,smallint,text,text,smallint)','EXECUTE')
 OR NOT has_function_privilege('farm_v2_runtime','farm_v2_terrace.commit_native_talisman_attempt_v1(uuid,uuid,text,uuid,date,smallint,text,text,smallint)','EXECUTE')
 THEN RAISE EXCEPTION 'TERRACE_TALISMAN_CONTROL_OR_ACL_INVALID'; END IF;
END $verify$;

-- Native talisman panel only; leave the deployed native_basic grid unchanged.

DO $guard$
DECLARE owner_oid oid;
 n regprocedure:=to_regprocedure('farm_v2_terrace.read_native_grid_base_at_v1(uuid,timestamptz)');
BEGIN
 SELECT oid INTO owner_oid FROM pg_roles WHERE rolname=current_user;
 IF n IS NULL OR to_regprocedure('farm_v2_terrace.first_team_seat_v1(uuid,timestamptz)') IS NULL
 OR to_regprocedure('farm_v2_terrace.live_clock_v1(timestamptz)') IS NULL
 OR to_regprocedure('public.farm_v2_identity_active(uuid)') IS NULL
 OR to_regclass('farm_v2_terrace.ordinary_team_identity_v1') IS NULL
 OR to_regclass('farm_v2_terrace.native_mark_effects_v1') IS NULL
 OR to_regclass('farm_v2_terrace.native_fruit_talisman_v1') IS NULL
 OR to_regclass('farm_v2_terrace.talisman_native_control_v1') IS NULL
 OR to_regprocedure('farm_v2_terrace.read_native_talisman_panel_v1(uuid)') IS NOT NULL
 OR EXISTS(SELECT FROM pg_proc WHERE oid=n AND (proowner<>owner_oid OR prosecdef))
 OR EXISTS(SELECT FROM pg_roles WHERE rolname='farm_v2_runtime' AND (rolsuper OR rolbypassrls OR rolcreaterole))
 OR has_function_privilege('anon',n,'EXECUTE')
 OR has_function_privilege('authenticated',n,'EXECUTE')
 OR has_function_privilege('service_role',n,'EXECUTE')
 OR has_function_privilege('farm_v2_runtime',n,'EXECUTE')
 THEN RAISE EXCEPTION 'TERRACE_TALISMAN_PANEL_NATIVE_BASE_REQUIRED'; END IF;
 IF NOT EXISTS(SELECT FROM farm_v2_terrace.talisman_native_control_v1 WHERE singleton AND NOT enabled)
 OR NOT EXISTS(SELECT FROM farm_v2_terrace.manual_primary_control_v1 WHERE singleton AND enabled)
 THEN RAISE EXCEPTION 'TERRACE_TALISMAN_PANEL_CLOSED_GATE_REQUIRED'; END IF;
END $guard$;

CREATE FUNCTION farm_v2_terrace.read_native_talisman_panel_v1(p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $panel$
DECLARE p_at timestamptz:=current_timestamp; c record; s farm_v2_terrace.team_seats_v1%ROWTYPE; phase smallint;
 base jsonb; panel_bag jsonb; effects jsonb;
BEGIN
 IF session_user<>'farm_v2_runtime' OR p_actor IS NULL OR public.farm_v2_identity_active(p_actor) IS NOT TRUE
 THEN RETURN '{"status":"identity_required"}'::jsonb; END IF;
 IF NOT EXISTS(SELECT FROM farm_v2_terrace.talisman_native_control_v1 WHERE singleton AND enabled)
 THEN RETURN '{"status":"closed"}'::jsonb; END IF;
 SELECT * INTO c FROM farm_v2_terrace.live_clock_v1(p_at);
 IF NOT FOUND OR c.week IS NULL OR c.weekly_closed IS DISTINCT FROM false THEN RETURN '{"status":"weekly_closed"}'::jsonb; END IF;
 SELECT * INTO s FROM farm_v2_terrace.first_team_seat_v1(p_actor,p_at);
 IF NOT FOUND THEN
  RETURN jsonb_build_object('status',CASE WHEN EXISTS(SELECT FROM farm_v2_terrace.team_seats_v1
    WHERE (week,occupant_id)=(c.week,p_actor) AND seated_at<=p_at)
    THEN 'team_selection_required' ELSE 'not_member' END);
 END IF;
 IF s.week IS DISTINCT FROM c.week OR NOT EXISTS(SELECT FROM farm_v2_terrace.ordinary_team_identity_v1 i
   WHERE (i.week,i.team_id)=(s.week,s.team_id))
 THEN RETURN '{"status":"not_published"}'::jsonb; END IF;
 -- Exact deployed native projection, never the legacy fallback. Same STABLE statement snapshot.
 base:=farm_v2_terrace.read_native_grid_base_at_v1(p_actor,p_at);
 IF base->>'status' IS DISTINCT FROM 'ok' THEN
   RETURN jsonb_build_object('status',CASE WHEN base->>'status' IN ('weekly_closed','not_member','team_selection_required') THEN base->>'status' ELSE 'not_published' END); END IF;
 IF base->>'snapshot_kind' IS DISTINCT FROM 'native_basic'
 OR base->>'teamId' IS DISTINCT FROM s.team_id::text
 OR base->>'week' IS DISTINCT FROM to_char(s.week,'YYYY-MM-DD')
 OR jsonb_typeof(base->'layer') IS DISTINCT FROM 'number'
 OR coalesce(base->>'layer','') !~ '^([1-9]|1[0-3])$'
 THEN RETURN '{"status":"not_published"}'::jsonb; END IF;
 phase:=(base->>'layer')::smallint;
 IF phase=13 THEN RETURN '{"status":"closed"}'::jsonb; END IF;
 SELECT coalesce(jsonb_object_agg(upper(right(item_id,3)),quantity),'{}') INTO panel_bag
 FROM public.farm_v2_consumable_balances WHERE user_id=p_actor::text AND item_id~'^farm_tian_gong_t(0[1-9]|1[0-2])$' AND quantity>0;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',sp.id,'name',label.name,'remaining',sp.remaining) ORDER BY sp.id),'[]')
 INTO effects FROM (
   SELECT talisman AS id,remaining FROM farm_v2_terrace.native_mark_effects_v1 WHERE (actor_id,week,team_id,joined_at)=(p_actor,s.week,s.team_id,s.seated_at)
    AND remaining>0 AND activated_at<=p_at AND NOT (phase=13 AND talisman='T05')
   UNION ALL
   SELECT spell,1 FROM farm_v2_terrace.native_fruit_talisman_v1 WHERE
    (actor_id,week,team_id,joined_at,layer_no)=(p_actor,s.week,s.team_id,s.seated_at,phase) AND activated_at<=p_at
 ) sp JOIN (VALUES('T01','天工保底符'),('T02','天工增擊符'),('T03','天工滿印符'),('T05','天工裂地符'),
   ('T07','天工豐收符'),('T08','朱果賜福符'),('T09','菩提賜福符'),('T10','造化賜福符'),
   ('T11','天工感應符'),('T12','天工問道符')) label(id,name) ON label.id=sp.id;
 RETURN jsonb_build_object('status','ok','teamId',s.team_id,'week',to_char(s.week,'YYYY-MM-DD'),
  'layer',phase,'bag',panel_bag,'effects',effects);
END $panel$;
REVOKE ALL ON FUNCTION farm_v2_terrace.read_native_talisman_panel_v1(uuid) FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
GRANT EXECUTE ON FUNCTION farm_v2_terrace.read_native_talisman_panel_v1(uuid) TO farm_v2_runtime;
DO $verify$
BEGIN
 IF NOT EXISTS(SELECT FROM farm_v2_terrace.talisman_native_control_v1 WHERE singleton AND NOT enabled)
 OR NOT EXISTS(SELECT FROM farm_v2_terrace.manual_primary_control_v1 WHERE singleton AND enabled)
 OR NOT has_function_privilege('farm_v2_runtime','farm_v2_terrace.read_native_talisman_panel_v1(uuid)','EXECUTE')
 OR has_function_privilege('anon','farm_v2_terrace.read_native_talisman_panel_v1(uuid)','EXECUTE')
 OR has_function_privilege('authenticated','farm_v2_terrace.read_native_talisman_panel_v1(uuid)','EXECUTE')
 OR has_function_privilege('service_role','farm_v2_terrace.read_native_talisman_panel_v1(uuid)','EXECUTE')
 THEN RAISE EXCEPTION 'TERRACE_TALISMAN_PANEL_CONTROL_OR_ACL_INVALID'; END IF;
END $verify$;

DO $first_batch_postcheck$ BEGIN
IF NOT EXISTS(SELECT FROM farm_v2_terrace.manual_primary_control_v1 WHERE singleton AND enabled)
OR NOT EXISTS(SELECT FROM farm_v2_terrace.native_event_control_v1 WHERE singleton AND enabled)
OR NOT EXISTS(SELECT FROM farm_v2_terrace.talisman_native_control_v1 WHERE singleton AND NOT enabled)
OR NOT EXISTS(SELECT FROM farm_v2_terrace.gonggong_control_v1 WHERE singleton AND NOT enabled)
OR NOT EXISTS(SELECT FROM farm_v2_terrace_chest_delivery.native_gate_v1 WHERE singleton AND NOT enabled)
THEN RAISE EXCEPTION 'FIRST_BATCH_GATE_DRIFT'; END IF;
END $first_batch_postcheck$;
COMMIT;