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
