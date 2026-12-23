-- Live-forward candidate: retain enabled ordinary creation and extend canonical weekly team rows, not the immutable origin
-- or original purchase receipt. No renewal, wallet debit, name release or grant.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $guard$
BEGIN
 -- Existing live ordinary-create takes FOR SHARE on this same row before work.
 PERFORM FROM farm_v2_terrace.team_admission_control_v1 WHERE singleton AND ordinary_create_enabled FOR UPDATE;
 IF NOT FOUND
 OR NOT EXISTS(SELECT FROM pg_constraint WHERE conrelid='farm_v2_terrace.ordinary_team_identity_v1'::regclass AND contype='p' AND pg_get_constraintdef(oid)='PRIMARY KEY (team_id)')
 OR NOT EXISTS(SELECT FROM pg_constraint WHERE conrelid='farm_v2_terrace.team_weeks_v1'::regclass AND contype='p' AND pg_get_constraintdef(oid)='PRIMARY KEY (week, team_id)')
 OR EXISTS(SELECT FROM (VALUES('anon'),('authenticated'),('service_role'),('farm_v2_runtime')) r(role_name)
  WHERE has_table_privilege(r.role_name,'farm_v2_terrace.team_weeks_v1','INSERT,UPDATE,DELETE,TRUNCATE'))
 OR EXISTS(SELECT FROM farm_v2_terrace.ordinary_team_identity_v1 i WHERE NOT EXISTS(SELECT FROM farm_v2_terrace.team_weeks_v1 w WHERE (w.week,w.team_id)=(i.week,i.team_id)))
 THEN RAISE EXCEPTION 'TERRACE_WEEKLY_IDENTITY_LIVE_BASE_REQUIRED'; END IF;
END $guard$;
ALTER TABLE farm_v2_terrace.team_weeks_v1
 ADD COLUMN week_display_name text,
 ADD COLUMN week_name_key text,
 ADD COLUMN week_badge smallint,
 ADD COLUMN week_identity_actor uuid,
 ADD CONSTRAINT terrace_week_identity_all_or_none CHECK(
  (week_display_name IS NULL AND week_name_key IS NULL AND week_badge IS NULL AND week_identity_actor IS NULL)
  OR (week_display_name IS NOT NULL AND week_name_key IS NOT NULL AND length(week_name_key)>0
      AND week_badge IS NOT NULL AND week_badge BETWEEN 1 AND 24 AND week_identity_actor IS NOT NULL));
-- Exact existing origin rows only. No inferred old names, winners, renewals or
-- historical weeks. The original identity and purchase receipt stay untouched.
UPDATE farm_v2_terrace.team_weeks_v1 w SET
 week_display_name=i.display_name,week_name_key=i.name_key,week_badge=i.badge,week_identity_actor=i.creator_id
 FROM farm_v2_terrace.ordinary_team_identity_v1 i WHERE (w.week,w.team_id)=(i.week,i.team_id);
CREATE UNIQUE INDEX terrace_week_identity_unique_name_v1
 ON farm_v2_terrace.team_weeks_v1(week,week_name_key) WHERE week_name_key IS NOT NULL;

CREATE FUNCTION farm_v2_terrace.guard_week_identity_snapshot_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $guard$
BEGIN
 IF TG_OP='TRUNCATE' THEN
  IF EXISTS(SELECT FROM farm_v2_terrace.team_weeks_v1 WHERE week_name_key IS NOT NULL)
  THEN RAISE EXCEPTION 'TERRACE_WEEK_IDENTITY_IMMUTABLE'; END IF;
  RETURN NULL;
 END IF;
 IF TG_OP='DELETE' THEN
  IF OLD.week_name_key IS NOT NULL THEN RAISE EXCEPTION 'TERRACE_WEEK_IDENTITY_IMMUTABLE'; END IF;
  RETURN OLD;
 END IF;
 IF TG_OP='UPDATE' AND OLD.week_name_key IS NOT NULL THEN
  IF (OLD.week,OLD.team_id,OLD.week_name_key,OLD.week_display_name,OLD.week_badge,OLD.week_identity_actor)
   IS DISTINCT FROM (NEW.week,NEW.team_id,NEW.week_name_key,NEW.week_display_name,NEW.week_badge,NEW.week_identity_actor)
  THEN RAISE EXCEPTION 'TERRACE_WEEK_IDENTITY_IMMUTABLE'; END IF;
  RETURN NEW;
 END IF;
 -- No arbitrary weekly identities, even by the current owner. Creation rows
 -- have their exact original identity recorded before capture. A future
 -- continuation writer must replace this closed branch with genuine paid
 -- continuation receipt binding; neither a matching name nor captain suffices.
 IF NEW.week_name_key IS NOT NULL AND NOT EXISTS(SELECT FROM farm_v2_terrace.ordinary_team_identity_v1 i
  WHERE (i.week,i.team_id,i.name_key,i.display_name,i.badge,i.creator_id)=
   (NEW.week,NEW.team_id,NEW.week_name_key,NEW.week_display_name,NEW.week_badge,NEW.week_identity_actor))
 THEN RAISE EXCEPTION 'TERRACE_CONTINUATION_RECEIPT_REQUIRED'; END IF;
 RETURN NEW;
END $guard$;
CREATE TRIGGER terrace_week_identity_immutable_v1 BEFORE INSERT OR UPDATE OR DELETE ON farm_v2_terrace.team_weeks_v1
 FOR EACH ROW EXECUTE FUNCTION farm_v2_terrace.guard_week_identity_snapshot_v1();
CREATE TRIGGER terrace_week_identity_no_truncate_v1 BEFORE TRUNCATE ON farm_v2_terrace.team_weeks_v1
 FOR EACH STATEMENT EXECUTE FUNCTION farm_v2_terrace.guard_week_identity_snapshot_v1();

-- Capture the existing native create transaction's exact creation identity.
-- This runs inside that transaction; it neither changes the original purchase
-- receipt/replay join nor grants creation/continuation permission.
CREATE FUNCTION farm_v2_terrace.capture_creation_week_identity_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $capture$
BEGIN
 UPDATE farm_v2_terrace.team_weeks_v1 w SET
  week_display_name=NEW.display_name,week_name_key=NEW.name_key,week_badge=NEW.badge,week_identity_actor=NEW.creator_id
 WHERE (w.week,w.team_id)=(NEW.week,NEW.team_id) AND w.week_name_key IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'TERRACE_CREATION_WEEK_IDENTITY_UNVERIFIED'; END IF;
 RETURN NEW;
END $capture$;
CREATE TRIGGER terrace_capture_creation_week_identity_v1 AFTER INSERT ON farm_v2_terrace.ordinary_team_identity_v1
 FOR EACH ROW EXECUTE FUNCTION farm_v2_terrace.capture_creation_week_identity_v1();
REVOKE ALL ON FUNCTION farm_v2_terrace.guard_week_identity_snapshot_v1(),farm_v2_terrace.capture_creation_week_identity_v1()
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

-- Owner-only shape, not an eligibility/settlement proof. Existing Harmony and
-- Name Deed readers remain untouched until a real paid continuation transaction
-- and its immutable receipt can authorize cross-week snapshots. Do not wire
-- this view as qualifying history based on existence of rows alone.
CREATE VIEW farm_v2_terrace.weekly_team_identity_v1 AS
 SELECT w.week,w.team_id,w.week_display_name AS display_name,w.week_name_key AS name_key,
  w.week_badge AS badge,w.week_identity_actor AS identity_actor
 FROM farm_v2_terrace.team_weeks_v1 w WHERE w.week_name_key IS NOT NULL;
REVOKE ALL ON farm_v2_terrace.weekly_team_identity_v1 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
COMMIT;
