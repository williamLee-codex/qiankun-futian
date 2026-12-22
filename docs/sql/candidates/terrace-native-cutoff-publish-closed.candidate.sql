-- Owner-only composition of the existing native cutoffs and approved payout
-- queue. No rank rows, awards, recipient names, scheduler, grants or activation.
BEGIN;
DO $guard$ BEGIN
 IF current_setting('farm_v2.terrace_native_cutoff_publish_install',true) IS DISTINCT FROM 'reviewed-candidate'
 OR EXISTS(SELECT FROM (VALUES
  ('farm_v2_terrace.freeze_craft_week_v1(date)'),
  ('farm_v2_terrace.freeze_break_week_v1(date)'),
  ('farm_v2_terrace.freeze_harmony_name_deed_week_v1(date)'),
  ('farm_v2_terrace.freeze_harmony_membership_v1(date)'),
  ('farm_v2_terrace_sealed_private.cutoff_board_bundle_v1(text,date,uuid)'),
  ('farm_v2_terrace_sealed_private.queue_cutoff_board_mail_v1(text,date,uuid)')
 ) v(signature) LEFT JOIN pg_proc p ON p.oid=to_regprocedure(v.signature)
 WHERE p.oid IS NULL OR p.proowner<>(SELECT oid FROM pg_roles WHERE rolname=current_user)
 OR EXISTS(SELECT FROM (VALUES('anon'),('authenticated'),('service_role'),('farm_v2_runtime')) r(role_name)
  WHERE has_function_privilege(r.role_name,p.oid,'EXECUTE')))
 THEN RAISE EXCEPTION 'TERRACE_NATIVE_CUTOFF_PUBLISH_BASE_REQUIRED'; END IF;
END $guard$;
CREATE TABLE farm_v2_terrace_sealed_private.cutoff_publish_gate_v1(
 singleton boolean PRIMARY KEY CHECK(singleton),craft_enabled boolean NOT NULL DEFAULT false,
 harmony_enabled boolean NOT NULL DEFAULT false);
INSERT INTO farm_v2_terrace_sealed_private.cutoff_publish_gate_v1(singleton) VALUES(true);
ALTER TABLE farm_v2_terrace_sealed_private.cutoff_publish_gate_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace_sealed_private.cutoff_publish_gate_v1 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
CREATE FUNCTION farm_v2_terrace_sealed_private.publish_native_cutoff_board_v1(p_board text,p_week date)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $publish$
DECLARE sealed jsonb; rows_ jsonb; r record; delivered int:=0; attempted int:=0; ambiguous int:=0;
BEGIN
 IF p_board IS NULL OR p_board NOT IN('craft','harmony') OR p_week IS NULL OR NOT isfinite(p_week)
 OR extract(isodow FROM p_week)<>1 OR current_setting('transaction_isolation')<>'read committed'
 THEN RETURN jsonb_build_object('status','invalid_scope'); END IF;
 PERFORM FROM farm_v2_terrace_sealed_private.cutoff_publish_gate_v1 g WHERE singleton
 AND CASE p_board WHEN 'craft' THEN craft_enabled ELSE harmony_enabled END FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','paused'); END IF;
 PERFORM FROM farm_v2_rank.reward_mail_control WHERE send_enabled AND claim_enabled FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','paused'); END IF;
 PERFORM FROM farm_v2_rank.control WHERE reward_enabled FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','paused'); END IF;
 IF clock_timestamp()<((p_week+7)+time '05:00') AT TIME ZONE 'Asia/Taipei'
 THEN RETURN jsonb_build_object('status','not_due'); END IF;
 IF p_board='craft' THEN
  sealed:=farm_v2_terrace.freeze_craft_week_v1(p_week);
  IF sealed->>'status' IS DISTINCT FROM 'frozen'
  THEN RETURN jsonb_build_object('status',coalesce(sealed->>'status','source_unverified'),'source','craft'); END IF;
  SELECT places INTO rows_ FROM farm_v2_terrace.craft_week_snapshot_v1
  WHERE week=p_week AND source_sha256=sealed->>'sha256';
  IF EXISTS(SELECT FROM jsonb_array_elements(rows_) x WHERE x->>'exactTie'='true')
  THEN RETURN jsonb_build_object('status','exact_tie_unresolved','source','craft'); END IF;
 ELSE
  -- Existing true mark-hit cutoff precedes membership, just as its native
  -- contract requires. Break reward preparation remains the original worker.
  sealed:=farm_v2_terrace.freeze_break_week_v1(p_week);
  IF sealed->>'status' IS DISTINCT FROM 'frozen'
  THEN RETURN jsonb_build_object('status',coalesce(sealed->>'status','source_unverified'),'source','break'); END IF;
  sealed:=farm_v2_terrace.freeze_harmony_name_deed_week_v1(p_week);
  IF sealed->>'status' IS DISTINCT FROM 'frozen'
  THEN RETURN jsonb_build_object('status',coalesce(sealed->>'status','source_unverified'),'source','harmony'); END IF;
  sealed:=farm_v2_terrace.freeze_harmony_membership_v1(p_week);
  IF sealed->>'status' IS DISTINCT FROM 'frozen'
  THEN RETURN jsonb_build_object('status',coalesce(sealed->>'status','source_unverified'),'source','membership'); END IF;
  SELECT members INTO rows_ FROM farm_v2_terrace.harmony_membership_frozen_v1
  WHERE week=p_week AND source_sha=sealed->>'sha256';
 END IF;
 IF rows_ IS NULL OR jsonb_typeof(rows_) IS DISTINCT FROM 'array'
 THEN RETURN jsonb_build_object('status','source_unverified'); END IF;
 -- Existing delivery key is one recipient/board/week. Until qualification for
 -- simultaneous multiple Harmony teams is resolved, fail only that recipient
 -- closed rather than pick a team arbitrarily or duplicate rewards.
 FOR r IN SELECT (x->>'actorId')::uuid AS actor_id,count(*) AS n
  FROM jsonb_array_elements(rows_) x GROUP BY (x->>'actorId')::uuid ORDER BY (x->>'actorId')::uuid LOOP
  IF r.n<>1 THEN ambiguous:=ambiguous+1; CONTINUE; END IF;
  IF farm_v2_terrace_sealed_private.cutoff_board_bundle_v1(p_board,p_week,r.actor_id) IS NULL THEN CONTINUE; END IF;
  attempted:=attempted+1;
  IF farm_v2_terrace_sealed_private.queue_cutoff_board_mail_v1(p_board,p_week,r.actor_id) IS NOT NULL THEN delivered:=delivered+1; END IF;
 END LOOP;
 RETURN jsonb_build_object('status',CASE WHEN ambiguous>0 THEN 'recipient_scope_unconfirmed' WHEN attempted=delivered THEN 'ready' ELSE 'incomplete' END,
 'board',p_board,'week',p_week,'attempted',attempted,'accepted',delivered,'ambiguous',ambiguous);
END $publish$;
REVOKE ALL ON FUNCTION farm_v2_terrace_sealed_private.publish_native_cutoff_board_v1(text,date)
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
COMMIT;
