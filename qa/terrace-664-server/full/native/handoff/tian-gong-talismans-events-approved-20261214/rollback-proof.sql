SET search_path=farm_v2_terrace,public;
CREATE FUNCTION pg_temp.refuse_event_receipt() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'TIAN_EVENT_ATOMIC_FAILURE'; END $$;
DO $$
DECLARE t timestamptz:='2026-12-15 05:00+08';
 team uuid:='42000000-0000-4000-8000-000000000091'; a uuid:='52000000-0000-4000-8000-000000000091'; k uuid:=gen_random_uuid();
BEGIN
 CREATE TRIGGER refuse_event_receipt BEFORE INSERT ON event_interactions FOR EACH ROW EXECUTE FUNCTION pg_temp.refuse_event_receipt();
 BEGIN
   PERFORM event_interact_at(team,a,k,'ambient-01',t);
   RAISE EXCEPTION 'TRIGGER_UNREACHED';
 EXCEPTION WHEN raise_exception THEN
   IF SQLERRM<>'TIAN_EVENT_ATOMIC_FAILURE' THEN RAISE; END IF;
 END;
 IF EXISTS(SELECT 1 FROM event_interactions WHERE actor_id=a)
 OR (SELECT remaining FROM tian_event_effects WHERE actor_id=a)<>1
 THEN RAISE EXCEPTION 'ROLLED_BACK_EVENT_LEFT EFFECT SPENT'; END IF;
 DROP TRIGGER refuse_event_receipt ON event_interactions;
END $$;
SELECT 'TIAN_EVENT_ATOMIC_PASS: event receipt failure leaves effect available, no natural interaction consumed';
