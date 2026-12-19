-- Only the canonical owner can reserve a score, inside the tap transaction.
BEGIN;
CREATE TABLE farm_v2_terrace.personal_score_receipts_v1 (
 actor_id uuid NOT NULL, request_key text NOT NULL, team_id uuid NOT NULL, week date NOT NULL, day date NOT NULL,
 daily_ordinal smallint NOT NULL CHECK(daily_ordinal BETWEEN 1 AND 3),
 weekly_ordinal smallint NOT NULL CHECK(weekly_ordinal BETWEEN 1 AND 63),
 layer smallint NOT NULL CHECK(layer BETWEEN 1 AND 13),
 effective_base_breaks integer NOT NULL CHECK(effective_base_breaks>0),
 PRIMARY KEY(actor_id,request_key),
 UNIQUE(actor_id,team_id,day,daily_ordinal),
 UNIQUE(actor_id,week,weekly_ordinal),
 CHECK(day>=week AND day<week+7),
 FOREIGN KEY(week,team_id) REFERENCES farm_v2_terrace.team_weeks_v1,
 FOREIGN KEY(actor_id,request_key) REFERENCES farm_v2_terrace.mutation_receipts_v1 DEFERRABLE INITIALLY DEFERRED
);
ALTER TABLE farm_v2_terrace.personal_score_receipts_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.personal_score_receipts_v1 FROM PUBLIC,anon,authenticated,farm_v2_runtime;

CREATE FUNCTION farm_v2_terrace.verify_personal_score_scope_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $scope$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM farm_v2_terrace.mutation_receipts_v1 r WHERE
  (r.actor_id,r.request_key,r.team_id,r.week,r.layer)=(NEW.actor_id,NEW.request_key,NEW.team_id,NEW.week,NEW.layer)
  AND r.operation=CASE WHEN NEW.layer=13 THEN 'gonggong' ELSE 'tap' END AND r.receipt->>'status'='ok')
 THEN RAISE EXCEPTION 'TERRACE_SCORE_RECEIPT_SCOPE_MISMATCH' USING ERRCODE='23514'; END IF;
 RETURN NULL;
END;
$scope$;
REVOKE ALL ON FUNCTION farm_v2_terrace.verify_personal_score_scope_v1() FROM PUBLIC,anon,authenticated,farm_v2_runtime;
CREATE CONSTRAINT TRIGGER personal_score_receipt_scope AFTER INSERT OR UPDATE ON farm_v2_terrace.personal_score_receipts_v1
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION farm_v2_terrace.verify_personal_score_scope_v1();

-- After original receipt lookup and locked tap validation; caller owns one
-- actor/team tap per transaction and completes matching mutation receipt last.
-- All inputs are canonical locked server values, never public fields.
CREATE FUNCTION farm_v2_terrace.reserve_personal_score_v1(
 p_actor uuid,p_key text,p_team uuid,p_week date,p_layer smallint,p_at timestamptz,
 p_tap_kind text,p_base integer,p_remaining_before integer
) RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $reserve$
DECLARE c record; next_daily int; next_weekly int; score int;
BEGIN
 IF current_setting('transaction_isolation')<>'read committed' THEN
  RAISE EXCEPTION 'TERRACE_SCORE_READ_COMMITTED_REQUIRED' USING ERRCODE='25001';
 END IF;
 IF p_actor IS NULL OR p_team IS NULL OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9._:-]{1,120}$'
  OR p_week IS NULL OR p_layer IS NULL OR p_layer NOT BETWEEN 1 AND 13 OR p_at IS NULL OR NOT isfinite(p_at)
  OR p_tap_kind IS NULL OR p_tap_kind NOT IN ('mark','assist') OR p_base IS NULL OR p_base<0
  OR p_remaining_before IS NULL OR p_remaining_before<0
 THEN RAISE EXCEPTION 'TERRACE_SCORE_INVALID' USING ERRCODE='22023'; END IF;
 SELECT * INTO c FROM farm_v2_terrace.live_clock_v1(p_at);
 IF c.week<>p_week OR c.weekly_closed THEN RAISE EXCEPTION 'TERRACE_SCORE_STALE'; END IF;
 IF p_tap_kind='assist' THEN RETURN 0; END IF;
 score:=least(p_base,p_remaining_before);
 IF score=0 THEN RETURN 0; END IF;
 -- Serializes an actor's ordinals across all three team locks.
 PERFORM pg_advisory_xact_lock(hashtextextended('farm-v2-terrace-score-v1:'||p_actor::text||':'||p_week::text,0));
 IF EXISTS(SELECT 1 FROM farm_v2_terrace.personal_score_receipts_v1 WHERE actor_id=p_actor AND request_key=p_key)
 THEN RAISE EXCEPTION 'TERRACE_SCORE_DUPLICATE_USE_ORIGINAL_RECEIPT' USING ERRCODE='23505'; END IF;
 SELECT coalesce(max(daily_ordinal),0)+1 INTO next_daily FROM farm_v2_terrace.personal_score_receipts_v1
 WHERE actor_id=p_actor AND team_id=p_team AND day=c.day;
 SELECT coalesce(max(weekly_ordinal),0)+1 INTO next_weekly FROM farm_v2_terrace.personal_score_receipts_v1
 WHERE actor_id=p_actor AND week=p_week;
 IF next_daily>3 OR next_weekly>63 THEN RETURN 0; END IF;
 INSERT INTO farm_v2_terrace.personal_score_receipts_v1 VALUES
 (p_actor,p_key,p_team,p_week,c.day,next_daily,next_weekly,p_layer,score);
 RETURN score;
END;
$reserve$;
REVOKE ALL ON FUNCTION farm_v2_terrace.reserve_personal_score_v1(uuid,text,uuid,date,smallint,timestamptz,text,integer,integer)
 FROM PUBLIC,anon,authenticated,farm_v2_runtime;
COMMIT;
