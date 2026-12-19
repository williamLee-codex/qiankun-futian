-- Depends on mutation receipts, team seats, private tap lock, and score ledger.
BEGIN;
-- All writers touching these rows must take the same team lock first. One
-- team/actor tap per transaction: receipt -> team -> actor/week -> seat/day/tiles.
-- This wrapper is read/lock only and has no client-clock entry point.
CREATE FUNCTION farm_v2_terrace.begin_clock_safe_tap_v1(
 p_actor uuid,p_key text,p_team uuid,p_week date,p_layer smallint,p_slot smallint,p_auto boolean
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $body$
DECLARE p jsonb; previous jsonb; locked jsonb; atime timestamptz;
BEGIN
 IF p_layer IS NULL OR p_layer NOT BETWEEN 1 AND 12 OR p_auto IS NULL
 OR (p_auto AND p_slot IS NOT NULL) OR (NOT p_auto AND (p_slot IS NULL OR p_slot<0))
 THEN RAISE EXCEPTION 'TERRACE_TAP_INVALID' USING ERRCODE='22023'; END IF;
 p:=jsonb_build_object('slot',p_slot,'auto',p_auto);
 previous:=farm_v2_terrace.find_mutation_receipt_v1(p_actor,p_key,p_team,p_week,p_layer,'tap',p);
 IF previous IS NOT NULL THEN RETURN jsonb_build_object('status','replay','receipt',previous); END IF;
 PERFORM 1 FROM farm_v2_terrace.team_weeks_v1 WHERE week=p_week AND team_id=p_team FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','stale_scope'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm-v2-terrace-score-v1:'||p_actor::text||':'||p_week::text,0));
 -- Do not use transaction_timestamp: the previous locks may have waited
 -- through 05:00 or 08:00. Reuse this stamped instant for the whole tap.
 atime:=clock_timestamp();
 locked:=farm_v2_terrace.lock_private_tap_v1(p_actor,p_team,p_week,p_layer,p_slot,p_auto,atime);
 IF locked->>'status'<>'ok' THEN RETURN locked; END IF;
 RETURN locked || jsonb_build_object('authorityAt',atime,'receiptParameters',p);
END;
$body$;
REVOKE ALL ON FUNCTION farm_v2_terrace.begin_clock_safe_tap_v1(uuid,text,uuid,date,smallint,smallint,boolean)
 FROM PUBLIC,anon,authenticated,farm_v2_runtime;
COMMIT;
