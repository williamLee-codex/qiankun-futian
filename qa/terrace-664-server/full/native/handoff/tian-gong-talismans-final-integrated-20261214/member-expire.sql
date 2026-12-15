-- Unified leave/reset of personal active effects. No balance writes/refunds.
BEGIN;
DO $guard$ BEGIN
 IF current_setting('farm_v2.terrace_isolated',true) IS DISTINCT FROM 'synthetic-proof-only'
 OR current_database()<>'postgres' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
 OR NOT EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('farm_v2_terrace.tian_event_effects') AND attname='expired_at' AND NOT attisdropped)
 OR NOT EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('farm_v2_terrace.tian_gong_fruit_queue') AND attname='expired_at' AND NOT attisdropped)
 THEN RAISE EXCEPTION 'TIAN_MEMBER_EXPIRY_LOCAL_ONLY'; END IF;
END $guard$;

ALTER TABLE farm_v2_terrace.members ADD COLUMN law_left_at timestamptz,
 ADD CHECK(law_left_at IS NULL OR (NOT active AND isfinite(law_left_at) AND law_left_at>=joined_at));
ALTER TABLE farm_v2_terrace.tian_mark_effects ADD COLUMN expired_at timestamptz,
 ADD CHECK(expired_at IS NULL OR (remaining=0 AND isfinite(expired_at) AND expired_at>=activated_at));

CREATE FUNCTION farm_v2_terrace.tian_expire_membership_effects() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE left_time timestamptz:=coalesce(NEW.law_left_at,clock_timestamp());
BEGIN
 IF NOT farm_v2_terrace.tian_gong_isolated() THEN RAISE EXCEPTION 'TIAN_MEMBER_EXPIRY_LOCAL_ONLY'; END IF;
 UPDATE farm_v2_terrace.tian_mark_effects SET remaining=0,expired_at=greatest(left_time,activated_at)
 WHERE actor_id=NEW.actor_id AND team_id=NEW.team_id AND week_key=NEW.week_key AND remaining>0;
 UPDATE farm_v2_terrace.tian_event_effects SET remaining=0,expired_at=greatest(left_time,activated_at)
 WHERE actor_id=NEW.actor_id AND team_id=NEW.team_id AND week_key=NEW.week_key AND remaining>0;
 UPDATE farm_v2_terrace.tian_gong_fruit_queue AS q SET expired_at=greatest(left_time,queued_at)
 WHERE q.actor_id=NEW.actor_id AND q.team_id=NEW.team_id AND q.week_key=NEW.week_key AND q.expired_at IS NULL
 AND EXISTS(SELECT 1 FROM farm_v2_terrace.week_runs w WHERE (w.team_id,w.week_key,w.layer)=(q.team_id,q.week_key,q.layer))
 AND NOT EXISTS(SELECT 1 FROM farm_v2_terrace.layer_clears c WHERE (c.team_id,c.week_key,c.layer)=(q.team_id,q.week_key,q.layer));
 RETURN NEW;
END $$;
CREATE TRIGGER tian_expire_membership_effects AFTER UPDATE OF active ON farm_v2_terrace.members
 FOR EACH ROW WHEN(OLD.active AND NOT NEW.active) EXECUTE FUNCTION farm_v2_terrace.tian_expire_membership_effects();
REVOKE ALL ON FUNCTION farm_v2_terrace.tian_expire_membership_effects() FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION farm_v2_terrace.law_leave_at(p_team uuid,p_actor uuid,p_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE c record; v_seat smallint; st jsonb;
BEGIN
 IF p_team IS NULL OR p_actor IS NULL OR p_at IS NULL OR NOT isfinite(p_at) THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
 SELECT * INTO c FROM farm_v2_terrace.clock_at(p_at);
 PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/join/'||p_actor::text||'/'||(c.week_key-date '2000-01-01')::text,0));
 st:=farm_v2_terrace.law_settle_team_at(p_team,c.week_key,p_at);
 IF st->>'status'<>'ok' THEN RETURN st; END IF;
 SELECT seat_no INTO v_seat FROM farm_v2_terrace.law_seats WHERE team_id=p_team AND week_key=c.week_key AND occupant=p_actor;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','not_member'); END IF;
 UPDATE farm_v2_terrace.law_seats SET occupant=NULL,occupied_at=NULL WHERE team_id=p_team AND week_key=c.week_key AND seat_no=v_seat;
 UPDATE farm_v2_terrace.members SET active=false,law_left_at=p_at WHERE team_id=p_team AND week_key=c.week_key AND actor_id=p_actor AND active;
 IF NOT FOUND THEN RAISE EXCEPTION 'TERRACE_LAW_SEAT_MEMBERSHIP_MISMATCH'; END IF;
 INSERT INTO farm_v2_terrace.law_fruit_departures
 SELECT p_team,c.week_key,p_actor,p_at,coalesce(max(layer),0) FROM farm_v2_terrace.base_fruit_grants
 WHERE team_id=p_team AND week_key=c.week_key AND actor_id=p_actor;
 RETURN jsonb_build_object('status','ok','notice','受天工法則影響，今日於此席位取得的天工印記不得帶走，將由繼任仙友承繼。');
END $$;
COMMIT;
