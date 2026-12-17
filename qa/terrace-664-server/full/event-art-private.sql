-- Unmounted local extension to the retained atomic event receipt. No lottery,
-- reward, asset, UI, or legacy event mapping is installed or changed.
BEGIN;
DO $$ BEGIN
 IF NOT terrace_spirit_qa.isolated() OR current_setting('terrace_chest.qa',true) IS DISTINCT FROM 'disposable'
 OR NOT EXISTS(SELECT FROM pg_trigger WHERE tgrelid='farm_v2_terrace.event_interactions'::regclass
               AND tgname='spirit_natural_damage' AND tgenabled IN ('O','A'))
 OR (SELECT count(*) FROM terrace_tap_qa.event_damage_mapping m JOIN (VALUES
     ('ambient-04','initial','chip_1'),('ambient-01','resonance','chip_2'),
     ('ambient-01','manifest','clear_1'),('ambient-01','descent','clear_3')
    ) v(ambient,tier,effect) USING(ambient,tier,effect))<>4
 THEN RAISE EXCEPTION 'TERRACE_EVENT_ART_AUTHORITY_UNAVAILABLE'; END IF;
END $$;
-- Map only the four witnessed sourced-rules.sql bindings. The 30-entry
-- terrace-approved-media-20261217.json manifest is art authority, not award authority.
CREATE FUNCTION terrace_tap_qa.seal_event_art_receipt() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE art text; effect text; applied jsonb;
BEGIN
 IF TG_OP='UPDATE' THEN
  IF (NEW.receipt->'event_id',NEW.receipt->'sprite_code') IS DISTINCT FROM
     (OLD.receipt->'event_id',OLD.receipt->'sprite_code') THEN RAISE EXCEPTION 'TERRACE_EVENT_ART_IMMUTABLE'; END IF;
  RETURN NEW;
 END IF;
 applied:=NEW.receipt->'obstacle_effect';
 IF NEW.tier='none' THEN
  IF applied IS NOT NULL THEN RAISE EXCEPTION 'TERRACE_EVENT_MISS_WITH_EFFECT'; END IF;
  NEW.receipt:=NEW.receipt-ARRAY['event_id','eventId','sprite_code','code','event_code','reward','rewards','award','loot','obstacle_effect'];
  RETURN NEW;
 END IF;
 SELECT m.art,m.effect INTO art,effect FROM (VALUES
  ('ambient-04','initial','initial-04','chip_1'),('ambient-01','resonance','resonance-01','chip_2'),
  ('ambient-01','manifest','manifest-01','clear_1'),('ambient-01','descent','descent-01','clear_3')
 ) m(ambient,tier,art,effect) WHERE (m.ambient,m.tier)=(NEW.ambient_id,NEW.tier);
 IF applied IS NULL THEN
  NEW.receipt:=NEW.receipt-ARRAY['event_id','eventId','sprite_code','code','event_code','reward','rewards','award','loot'];
  RETURN NEW;
 END IF;
 IF art IS NULL OR applied->>'status' IS DISTINCT FROM 'ok'
 OR applied->>'effect' IS DISTINCT FROM effect OR applied->>'event_id' IS DISTINCT FROM art
 THEN RAISE EXCEPTION 'TERRACE_EVENT_ART_UNCONFIRMED'; END IF;
 NEW.receipt:=NEW.receipt || jsonb_build_object('event_id',gen_random_uuid(),'sprite_code',art);
 RETURN NEW;
END $$;
CREATE TRIGGER zz_terrace_event_art_receipt BEFORE INSERT OR UPDATE ON farm_v2_terrace.event_interactions
 FOR EACH ROW EXECUTE FUNCTION terrace_tap_qa.seal_event_art_receipt();
CREATE UNIQUE INDEX terrace_event_art_id_unique ON farm_v2_terrace.event_interactions((receipt->>'event_id'))
 WHERE receipt ? 'event_id';
REVOKE ALL ON FUNCTION terrace_tap_qa.seal_event_art_receipt() FROM PUBLIC,anon,authenticated,terrace_tap_worker_qa;
COMMIT;
