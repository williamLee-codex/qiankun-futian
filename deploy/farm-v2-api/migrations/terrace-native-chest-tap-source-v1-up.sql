-- Bind a sealed natural award to a successful native tap receipt. This is not
-- a roll API: only the owner-side, separately approved probability engine
-- supplies the result. A rollback, missing receipt, or wrong action cannot pay.
BEGIN;
CREATE TABLE terrace_chest.native_tap_links_v1(
 actor_id uuid NOT NULL,request_key text NOT NULL,award_id uuid NOT NULL UNIQUE,
 PRIMARY KEY(actor_id,request_key),
 FOREIGN KEY(actor_id,request_key) REFERENCES farm_v2_terrace.mutation_receipts_v1 DEFERRABLE INITIALLY DEFERRED,
 FOREIGN KEY(actor_id,award_id) REFERENCES farm_v2_terrace_sealed_private.awards(owner_id,id)
);
ALTER TABLE terrace_chest.native_tap_links_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON terrace_chest.native_tap_links_v1 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
CREATE TRIGGER native_tap_links_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON terrace_chest.native_tap_links_v1
 FOR EACH STATEMENT EXECUTE FUNCTION terrace_chest.no_edit_awards_v1();

CREATE FUNCTION terrace_chest.verify_native_tap_source_v1() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $check$
BEGIN
 IF NOT EXISTS(SELECT FROM farm_v2_terrace.mutation_receipts_v1 r
  JOIN farm_v2_terrace_sealed_private.awards a ON a.owner_id=r.actor_id AND a.id=NEW.award_id
  WHERE (r.actor_id,r.request_key)=(NEW.actor_id,NEW.request_key)
    AND r.operation IN ('tap','gonggong') AND r.receipt->>'status'='ok'
    AND jsonb_typeof(r.receipt->'damage')='number' AND (r.receipt->>'damage')::numeric>0
    AND a.source_kind='tap' AND a.ordinal=1)
 THEN RAISE EXCEPTION 'TERRACE_NATIVE_CHEST_SOURCE_UNVERIFIED'; END IF;
 RETURN NULL;
END $check$;
CREATE CONSTRAINT TRIGGER native_chest_tap_source_at_commit
 AFTER INSERT ON terrace_chest.native_tap_links_v1 DEFERRABLE INITIALLY DEFERRED
 FOR EACH ROW EXECUTE FUNCTION terrace_chest.verify_native_tap_source_v1();

CREATE FUNCTION terrace_chest.seal_native_tap_v1(p_actor uuid,p_key text,p_tier text,p_reward text,p_amount integer,p_pool_version integer DEFAULT 1)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog AS $seal$
DECLARE old farm_v2_terrace_sealed_private.awards%ROWTYPE;
BEGIN
 IF p_actor IS NULL OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9._:-]{1,120}$'
 OR p_pool_version IS NULL OR p_pool_version<=0
 OR (p_tier IS NULL AND (p_reward IS NOT NULL OR p_amount IS NOT NULL))
 OR (p_tier IS NOT NULL AND NOT coalesce(terrace_chest.approved_award_v1(p_tier,p_reward,p_amount),false))
 THEN RAISE EXCEPTION 'TERRACE_NATIVE_CHEST_AWARD_INVALID'; END IF;
 -- Same durable key, then same warehouse/owner lock used by Open.
 PERFORM pg_advisory_xact_lock(hashtextextended('farm-v2-terrace-receipt-v1:'||p_actor::text||':'||p_key,0));
 PERFORM FROM public.farm_v2_player_state WHERE user_id=p_actor::text FOR UPDATE;
 IF NOT FOUND OR public.farm_v2_resolve_verified_wallet_owner(p_actor::text) IS DISTINCT FROM p_actor
 THEN RAISE EXCEPTION 'TERRACE_NATIVE_CHEST_OWNER_UNVERIFIED'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm-v2-terrace-sealed:'||p_actor::text,0));
 SELECT a.* INTO old FROM terrace_chest.native_tap_links_v1 l
 JOIN farm_v2_terrace_sealed_private.awards a ON (a.owner_id,a.id)=(l.actor_id,l.award_id)
 WHERE (l.actor_id,l.request_key)=(p_actor,p_key);
 IF NOT FOUND THEN
  INSERT INTO farm_v2_terrace_sealed_private.awards(owner_id,source_id,source_kind,ordinal,tier,reward,amount,pool_version)
  VALUES(p_actor,gen_random_uuid(),'tap',1,p_tier,p_reward,p_amount,p_pool_version) RETURNING * INTO old;
  INSERT INTO terrace_chest.native_tap_links_v1 VALUES(p_actor,p_key,old.id);
 END IF;
 RETURN CASE WHEN old.tier IS NULL THEN jsonb_build_object('status','no_drop')
  ELSE jsonb_build_object('status','awarded','tier',old.tier,'chest_id',old.id) END;
END $seal$;
REVOKE ALL ON FUNCTION terrace_chest.verify_native_tap_source_v1(),
 terrace_chest.seal_native_tap_v1(uuid,text,text,text,integer,integer) FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
COMMIT;
