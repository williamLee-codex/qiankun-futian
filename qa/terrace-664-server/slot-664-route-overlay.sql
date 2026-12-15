-- Extend the isolated request/receipt layers; install after the isolated core and real QA wrappers.
BEGIN;
DO $guard$
BEGIN
 IF NOT terrace_spirit_qa.isolated() OR current_setting('terrace_chest.qa',true) IS DISTINCT FROM 'disposable' THEN
  RAISE EXCEPTION 'TERRACE_664_ROUTES_DISPOSABLE_ONLY';
 END IF;
END $guard$;

DO $bounds$
DECLARE p text; body text; a constant text:='p_slot NOT BETWEEN 1 AND 110';
BEGIN
 FOREACH p IN ARRAY ARRAY[
  'terrace_tap_qa.perform_tap(uuid,date,uuid,uuid,integer,integer,text,integer,integer,timestamp with time zone)',
  'terrace_tap_qa.perform_authoritative_power(uuid,date,uuid,uuid,integer,integer,text,timestamp with time zone)',
  'terrace_tap_qa.perform_ordinary_seat(uuid,date,uuid,uuid,integer,integer,text,integer,integer,timestamp with time zone)',
  'terrace_tap_qa.spirit_use_damage_spell(uuid,uuid,uuid,text,date,integer,integer,timestamp with time zone)',
  'farm_v2_terrace.tian_gong_approved_use_at(uuid,uuid,uuid,date,text,integer,integer,timestamp with time zone)'
 ] LOOP
  SELECT pg_get_functiondef(p::regprocedure) INTO body;
  IF cardinality(string_to_array(body,a)) IS DISTINCT FROM 2 THEN
   RAISE EXCEPTION 'TERRACE_664_ROUTE_ANCHOR:%',p;
  END IF;
  EXECUTE replace(body,a,'p_slot NOT BETWEEN 1 AND terrace_spirit_qa.max_slot(p_team,p_week,p_layer)');
 END LOOP;
 -- Existing native UI-phase column is a capped compatibility sentinel, not damage.
 -- Keep 0..734 until all 664 cells reach 0, then atomically set 735 with phase 13.
 SELECT pg_get_functiondef('terrace_tap_qa.apply_spirit_progress()'::regprocedure) INTO body;
 IF cardinality(string_to_array(body,'effective_progress=x.effective_progress+delta,layer=upcoming')) IS DISTINCT FROM 2 THEN
  RAISE EXCEPTION 'TERRACE_664_PROGRESS_ANCHOR';
 END IF;
 EXECUTE replace(body,'effective_progress=x.effective_progress+delta,layer=upcoming',$progress$
  effective_progress=CASE WHEN EXISTS(SELECT FROM terrace_spirit_qa.layout_664_week
     WHERE (team_id,week_key)=(NEW.team_id,NEW.week_key))
    THEN CASE WHEN upcoming=13 THEN 735 ELSE least(734,(
      SELECT floor(sum(t.max_hp-t.hp)::numeric*735/nullif(sum(t.max_hp),0))::int
      FROM terrace_spirit_qa.tile t WHERE (t.team_id,t.week_key)=(NEW.team_id,NEW.week_key)
    )) END ELSE x.effective_progress+delta END,layer=upcoming
 $progress$);
END $bounds$;

ALTER TABLE terrace_tap_qa.receipt DROP CONSTRAINT receipt_requested_slot_check;
ALTER TABLE terrace_tap_qa.receipt ADD CONSTRAINT tap_requested_slot_absolute CHECK(requested_slot BETWEEN 1 AND 120);
ALTER TABLE terrace_tap_qa.power_receipt DROP CONSTRAINT power_receipt_requested_slot_check;
ALTER TABLE terrace_tap_qa.power_receipt ADD CONSTRAINT power_requested_slot_absolute CHECK(requested_slot BETWEEN 1 AND 120);
ALTER TABLE terrace_tap_qa.ordinary_seat_receipt DROP CONSTRAINT ordinary_seat_receipt_requested_slot_check;
ALTER TABLE terrace_tap_qa.ordinary_seat_receipt ADD CONSTRAINT ordinary_requested_slot_absolute CHECK(requested_slot BETWEEN 1 AND 120);
ALTER TABLE terrace_tap_qa.spell_damage_receipt DROP CONSTRAINT spell_damage_receipt_requested_slot_check;
ALTER TABLE terrace_tap_qa.spell_damage_receipt ADD CONSTRAINT spell_requested_slot_absolute CHECK(requested_slot BETWEEN 1 AND 120);
-- Preserve actual layout authorization independently of the envelope bound.
CREATE FUNCTION terrace_spirit_qa.versioned_receipt_gate() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF NEW.requested_slot IS NOT NULL AND NEW.requested_slot NOT BETWEEN 1 AND terrace_spirit_qa.max_slot(NEW.team_id,NEW.week_key,NEW.layer) THEN
  RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='TERRACE_664_RECEIPT_SLOT_LIMIT';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER qa_664_tap_receipt BEFORE INSERT OR UPDATE ON terrace_tap_qa.receipt
 FOR EACH ROW EXECUTE FUNCTION terrace_spirit_qa.versioned_receipt_gate();
CREATE TRIGGER qa_664_power_receipt BEFORE INSERT OR UPDATE ON terrace_tap_qa.power_receipt
 FOR EACH ROW EXECUTE FUNCTION terrace_spirit_qa.versioned_receipt_gate();
CREATE TRIGGER qa_664_ordinary_receipt BEFORE INSERT OR UPDATE ON terrace_tap_qa.ordinary_seat_receipt
 FOR EACH ROW EXECUTE FUNCTION terrace_spirit_qa.versioned_receipt_gate();
CREATE TRIGGER qa_664_spell_receipt BEFORE INSERT OR UPDATE ON terrace_tap_qa.spell_damage_receipt
 FOR EACH ROW EXECUTE FUNCTION terrace_spirit_qa.versioned_receipt_gate();
REVOKE ALL ON FUNCTION terrace_spirit_qa.versioned_receipt_gate() FROM PUBLIC,anon,authenticated;
COMMIT;
