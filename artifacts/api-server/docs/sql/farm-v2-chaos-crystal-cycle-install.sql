BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';

-- Dormant installation. Activate explicitly only after the matching API/UI
-- deploys. Never infer pre-cutover display time from a pot's acquisition.
CREATE TABLE farm_v2_rewards.chaos_crystal_config (
  singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
  activated_at timestamptz
);
INSERT INTO farm_v2_rewards.chaos_crystal_config VALUES (true,NULL);

-- This namespace is only species 6. Each verified wallet has one timer,
-- independent of the pot asset UUID.
CREATE TABLE farm_v2_rewards.chaos_crystal_timer (
  owner_id uuid PRIMARY KEY,
  displayed_grade text CHECK(displayed_grade IN ('黃','玄','地','天','仙','神')),
  settled_at timestamptz NOT NULL,
  accrued_ms bigint NOT NULL CHECK(accrued_ms BETWEEN 0 AND 2591999999),
  completed_cycles bigint NOT NULL CHECK(completed_cycles>=0)
);
CREATE TABLE farm_v2_rewards.chaos_crystal_cycle (
  owner_id uuid NOT NULL,
  cycle_no bigint NOT NULL CHECK(cycle_no>0),
  completed_at timestamptz NOT NULL,
  grade text NOT NULL CHECK(grade IN ('黃','玄','地','天','仙','神')),
  chaos_seeds smallint NOT NULL CHECK(chaos_seeds BETWEEN 1 AND 3),
  earth_vouchers smallint NOT NULL CHECK(earth_vouchers BETWEEN 0 AND 3),
  PRIMARY KEY(owner_id,cycle_no),
  FOREIGN KEY(owner_id) REFERENCES farm_v2_rewards.chaos_crystal_timer(owner_id)
);
CREATE TABLE farm_v2_rewards.chaos_crystal_delivery (
  owner_id uuid NOT NULL,
  cycle_no bigint NOT NULL,
  delivered_at timestamptz NOT NULL,
  PRIMARY KEY(owner_id,cycle_no),
  FOREIGN KEY(owner_id,cycle_no) REFERENCES farm_v2_rewards.chaos_crystal_cycle(owner_id,cycle_no)
);
CREATE TABLE farm_v2_rewards.chaos_crystal_earth_voucher_award (
  owner_id uuid NOT NULL,
  cycle_no bigint NOT NULL,
  quantity smallint NOT NULL CHECK(quantity BETWEEN 1 AND 3),
  PRIMARY KEY(owner_id,cycle_no),
  FOREIGN KEY(owner_id,cycle_no) REFERENCES farm_v2_rewards.chaos_crystal_delivery(owner_id,cycle_no)
);
ALTER TABLE farm_v2_rewards.chaos_crystal_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_rewards.chaos_crystal_timer ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_rewards.chaos_crystal_cycle ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_rewards.chaos_crystal_delivery ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_rewards.chaos_crystal_earth_voucher_award ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE farm_v2_rewards.chaos_crystal_config,farm_v2_rewards.chaos_crystal_timer,
  farm_v2_rewards.chaos_crystal_cycle,farm_v2_rewards.chaos_crystal_delivery,
  farm_v2_rewards.chaos_crystal_earth_voucher_award FROM PUBLIC,anon,authenticated,farm_v2_runtime;

CREATE FUNCTION farm_v2_rewards.chaos_crystal_displayed(p_warehouse jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  SELECT CASE WHEN count(*)=1 AND max(pot->>'id')<>'' AND max(pot->>'grade') IN ('黃','玄','地','天','仙','神')
    THEN jsonb_build_object('id',max(pot->>'id'),'grade',max(pot->>'grade')) END
  FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_warehouse#>'{workshop,pots}')='array'
    THEN p_warehouse#>'{workshop,pots}' ELSE '[]'::jsonb END) q(pot)
  WHERE pot->'species'='6'::jsonb AND pot->'displayed'='true'::jsonb
$$;
CREATE FUNCTION farm_v2_rewards.chaos_crystal_reward(p_grade text) RETURNS TABLE(seeds smallint,vouchers smallint)
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  SELECT r.seeds::smallint,r.vouchers::smallint
  FROM (VALUES ('黃',1,0),('玄',1,1),('地',2,0),('天',2,2),('仙',3,0),('神',3,3)) r(grade,seeds,vouchers)
  WHERE r.grade=p_grade
$$;

-- Internal callers already hold the canonical player's row lock. They
-- settle against the old grade before applying any display transition.
CREATE FUNCTION farm_v2_rewards.chaos_crystal_advance(
  p_owner uuid,p_old_grade text,p_next_grade text,p_now timestamptz,p_baseline timestamptz
) RETURNS farm_v2_rewards.chaos_crystal_timer
LANGUAGE plpgsql VOLATILE SET search_path='' AS $advance$
DECLARE
  v_timer farm_v2_rewards.chaos_crystal_timer%ROWTYPE;
  v_now timestamptz:=date_trunc('milliseconds',p_now);
  v_baseline timestamptz:=date_trunc('milliseconds',p_baseline);
  v_period constant bigint:=2592000000;
  v_accrued bigint; v_elapsed bigint:=0; v_cycles bigint;
  v_seeds smallint; v_vouchers smallint;
BEGIN
  IF p_owner IS NULL OR v_now IS NULL OR v_baseline IS NULL THEN
    RAISE EXCEPTION 'FARM_CHAOS_CRYSTAL_INVALID_CLOCK';
  END IF;
  SELECT * INTO v_timer FROM farm_v2_rewards.chaos_crystal_timer WHERE owner_id=p_owner FOR UPDATE;
  IF NOT FOUND THEN
    INSERT INTO farm_v2_rewards.chaos_crystal_timer(owner_id,displayed_grade,settled_at,accrued_ms,completed_cycles)
    VALUES(p_owner,p_old_grade,least(v_baseline,v_now),0,0) RETURNING * INTO v_timer;
  END IF;
  -- A backwards wall clock never moves the accounting cursor backwards.
  v_now:=greatest(v_now,v_timer.settled_at);
  IF v_timer.displayed_grade IS DISTINCT FROM p_old_grade THEN
    RAISE EXCEPTION 'FARM_CHAOS_CRYSTAL_DISPLAY_DRIFT';
  END IF;
  IF v_timer.displayed_grade IS NOT NULL THEN
    v_elapsed:=floor(extract(epoch FROM (v_now-v_timer.settled_at))*1000)::bigint;
  END IF;
  v_accrued:=v_timer.accrued_ms+v_elapsed;
  v_cycles:=v_accrued/v_period;
  IF v_cycles>0 THEN
    SELECT seeds,vouchers INTO STRICT v_seeds,v_vouchers
     FROM farm_v2_rewards.chaos_crystal_reward(v_timer.displayed_grade);
    INSERT INTO farm_v2_rewards.chaos_crystal_cycle(owner_id,cycle_no,completed_at,grade,chaos_seeds,earth_vouchers)
    SELECT p_owner,v_timer.completed_cycles+i,
      v_timer.settled_at+((i*v_period-v_timer.accrued_ms)*interval '1 millisecond'),
      v_timer.displayed_grade,v_seeds,v_vouchers
    FROM generate_series(1::bigint,v_cycles) i;
  END IF;
  UPDATE farm_v2_rewards.chaos_crystal_timer
  SET displayed_grade=p_next_grade,settled_at=v_now,accrued_ms=v_accrued%v_period,
      completed_cycles=v_timer.completed_cycles+v_cycles
  WHERE owner_id=p_owner RETURNING * INTO v_timer;
  RETURN v_timer;
END $advance$;

CREATE FUNCTION farm_v2_rewards.chaos_crystal_on_display_write() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $watch$
DECLARE
  v_cutover timestamptz; v_owner uuid; v_before jsonb; v_after jsonb;
  v_now timestamptz; v_baseline timestamptz;
BEGIN
  IF TG_OP='UPDATE' AND (OLD.warehouse_state#>'{workshop,pots}') IS NOT DISTINCT FROM
                        (NEW.warehouse_state#>'{workshop,pots}') THEN RETURN NULL; END IF;
  SELECT activated_at INTO v_cutover FROM farm_v2_rewards.chaos_crystal_config WHERE singleton;
  IF v_cutover IS NULL THEN RETURN NULL; END IF;
  v_after:=farm_v2_rewards.chaos_crystal_displayed(NEW.warehouse_state);
  IF TG_OP='UPDATE' THEN
    v_before:=farm_v2_rewards.chaos_crystal_displayed(OLD.warehouse_state);
    IF v_before IS NOT DISTINCT FROM v_after THEN RETURN NULL; END IF;
  ELSIF v_after IS NULL THEN
    RETURN NULL;
  END IF;
  v_owner:=public.farm_v2_resolve_verified_wallet_owner(NEW.user_id);
  IF v_owner IS NULL THEN RETURN NULL; END IF;
  v_now:=clock_timestamp();
  v_baseline:=v_now;
  IF TG_OP='UPDATE' THEN
    v_baseline:=greatest(v_cutover,coalesce(OLD.first_farm_entered_at,OLD.updated_at));
  END IF;
  PERFORM farm_v2_rewards.chaos_crystal_advance(v_owner,v_before->>'grade',v_after->>'grade',v_now,v_baseline);
  -- Never mutate warehouse, including on swaps, synthesis or Mystic promotion.
  RETURN NULL;
END $watch$;
CREATE TRIGGER farm_v2_chaos_crystal_display_write
  AFTER INSERT OR UPDATE OF warehouse_state ON public.farm_v2_player_state
  FOR EACH ROW EXECUTE FUNCTION farm_v2_rewards.chaos_crystal_on_display_write();

-- Trusted Farm API passes its already authenticated user, never a body user ID.
-- Observation persists earned cycles; delivery is explicit and atomic.
CREATE FUNCTION farm_v2_rewards.settle_chaos_crystal(p_user text,p_deliver boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $settle$
DECLARE
  v_cutover timestamptz; v_owner uuid; v_now timestamptz; v_grade text;
  v_player public.farm_v2_player_state%ROWTYPE;
  v_timer farm_v2_rewards.chaos_crystal_timer%ROWTYPE;
  v_pending bigint; v_delivered bigint:=0; v_seeds bigint; v_existing bigint;
  v_seed_json jsonb; v_status text:='ready'; v_rewards jsonb;
BEGIN
  SELECT activated_at INTO v_cutover FROM farm_v2_rewards.chaos_crystal_config WHERE singleton;
  IF v_cutover IS NULL THEN RETURN jsonb_build_object('status','not_active'); END IF;
  SELECT * INTO v_player FROM public.farm_v2_player_state WHERE user_id=p_user FOR UPDATE;
  v_owner:=public.farm_v2_resolve_verified_wallet_owner(p_user);
  IF v_owner IS NULL THEN RETURN jsonb_build_object('status','unverified_identity'); END IF;

  v_now:=clock_timestamp();
  v_grade:=farm_v2_rewards.chaos_crystal_displayed(v_player.warehouse_state)->>'grade';
  v_timer:=farm_v2_rewards.chaos_crystal_advance(v_owner,v_grade,v_grade,v_now,
    greatest(v_cutover,coalesce(v_player.first_farm_entered_at,v_player.updated_at)));
  SELECT count(*),coalesce(sum(c.chaos_seeds),0) INTO v_pending,v_seeds
  FROM farm_v2_rewards.chaos_crystal_cycle c
  LEFT JOIN farm_v2_rewards.chaos_crystal_delivery d USING(owner_id,cycle_no)
  WHERE c.owner_id=v_owner AND d.cycle_no IS NULL;

  IF p_deliver AND v_pending>0 THEN
    IF EXISTS (SELECT 1 FROM public.farm_v2_mutation
      WHERE user_id=p_user AND transaction_state IN ('PENDING','WALLET_PENDING','WALLET_APPLIED','COMPENSATING')
        AND wallet_transaction->'assetPlan' IS NOT NULL) THEN
      v_status:='recovery_required';
    ELSE
      v_seed_json:=v_player.warehouse_state#>'{seeds,6}';
      IF jsonb_typeof(v_player.warehouse_state->'seeds') IS DISTINCT FROM 'object'
         OR (v_seed_json IS NOT NULL AND (jsonb_typeof(v_seed_json)<>'number'
             OR v_seed_json::text !~ '^[0-9]{1,10}$')) THEN
        RAISE EXCEPTION 'FARM_CHAOS_CRYSTAL_INVALID_WAREHOUSE';
      END IF;
      v_existing:=coalesce(v_seed_json::text::bigint,0);
      IF v_existing+v_seeds>2147483647 THEN RAISE EXCEPTION 'FARM_CHAOS_CRYSTAL_SEED_OVERFLOW'; END IF;

      UPDATE public.farm_v2_player_state
        SET warehouse_state=jsonb_set(v_player.warehouse_state,'{seeds,6}',to_jsonb(v_existing+v_seeds)),
            updated_at=greatest(updated_at,v_now)
        WHERE user_id=p_user;
      WITH receipts AS (
        INSERT INTO farm_v2_rewards.chaos_crystal_delivery(owner_id,cycle_no,delivered_at)
        SELECT c.owner_id,c.cycle_no,v_now
        FROM farm_v2_rewards.chaos_crystal_cycle c
        LEFT JOIN farm_v2_rewards.chaos_crystal_delivery d USING(owner_id,cycle_no)
        WHERE c.owner_id=v_owner AND d.cycle_no IS NULL
        RETURNING owner_id,cycle_no
      ) INSERT INTO farm_v2_rewards.chaos_crystal_earth_voucher_award(owner_id,cycle_no,quantity)
      SELECT r.owner_id,r.cycle_no,c.earth_vouchers
      FROM receipts r JOIN farm_v2_rewards.chaos_crystal_cycle c USING(owner_id,cycle_no)
      WHERE c.earth_vouchers>0;

      v_delivered:=v_pending;
      v_pending:=0;
    END IF;
  END IF;
  SELECT jsonb_build_object('chaosSeeds',seeds,'earthPotVouchers',vouchers) INTO v_rewards
    FROM farm_v2_rewards.chaos_crystal_reward(v_timer.displayed_grade);
  RETURN jsonb_build_object('status',v_status,'displayedGrade',v_timer.displayed_grade,
    'completedCycles',v_timer.completed_cycles,'remainingActiveMs',2592000000-v_timer.accrued_ms,
    'cycleRewards',v_rewards,'pendingCycles',v_pending,'deliveredCycles',v_delivered);
END $settle$;

REVOKE ALL ON FUNCTION farm_v2_rewards.chaos_crystal_displayed(jsonb),
  farm_v2_rewards.chaos_crystal_reward(text),
  farm_v2_rewards.chaos_crystal_advance(uuid,text,text,timestamptz,timestamptz),
  farm_v2_rewards.chaos_crystal_on_display_write(),
  farm_v2_rewards.settle_chaos_crystal(text,boolean) FROM PUBLIC,anon,authenticated,farm_v2_runtime;
GRANT EXECUTE ON FUNCTION farm_v2_rewards.settle_chaos_crystal(text,boolean) TO farm_v2_runtime;
COMMIT;
