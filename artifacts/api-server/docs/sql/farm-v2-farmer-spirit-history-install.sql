BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';

-- Dormant on install. Store only the authorized fixed spirit effect and its
-- expiry; never copy account identity, full pet inventory or player balances.
CREATE TABLE farm_v2_rewards.farmer_spirit_config (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 active_from_ms bigint CHECK(active_from_ms > 0),
 capture_enabled boolean NOT NULL DEFAULT false,
 CHECK (NOT capture_enabled OR active_from_ms IS NOT NULL)
);
INSERT INTO farm_v2_rewards.farmer_spirit_config DEFAULT VALUES;
CREATE TABLE farm_v2_rewards.farmer_spirit_event (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 user_id text NOT NULL,
 epoch_ms bigint NOT NULL CHECK (epoch_ms > 0),
 observed_ms bigint NOT NULL CHECK (observed_ms >= epoch_ms),
 before_spirit jsonb,
 after_spirit jsonb,
 CHECK (before_spirit IS DISTINCT FROM after_spirit)
);
CREATE INDEX farmer_spirit_history_order ON farm_v2_rewards.farmer_spirit_event(user_id,epoch_ms,observed_ms,id);
ALTER TABLE farm_v2_rewards.farmer_spirit_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_rewards.farmer_spirit_event ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_rewards.farmer_spirit_config,farm_v2_rewards.farmer_spirit_event
 FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;

CREATE FUNCTION farm_v2_rewards.farmer_fixed_spirit(p_pet jsonb,p_paid integer) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path='' AS $spirit$
 SELECT CASE WHEN p_pet->>'activePetId' IN ('尋星犬','乾坤麒麟')
  AND (p_pet->>'activePetId'<>'乾坤麒麟' OR p_paid>=799)
  AND jsonb_typeof(p_pet->'owned')='array' AND (p_pet->'owned') ? (p_pet->>'activePetId')
  AND jsonb_typeof(p_pet->'activeUntil')='number'
  AND CASE WHEN p_pet->>'activeUntil' ~ '^[1-9][0-9]{0,15}$'
           THEN (p_pet->>'activeUntil')::numeric<=8640000000000000 ELSE false END
 THEN jsonb_build_object('pet',p_pet->'activePetId','untilMs',p_pet->'activeUntil') END
$spirit$;

CREATE FUNCTION farm_v2_rewards.capture_farmer_fixed_spirit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $capture$
DECLARE epoch bigint; before_state jsonb; after_state jsonb; observed bigint; last_ms bigint;
BEGIN
 IF OLD.pet_state IS NOT DISTINCT FROM NEW.pet_state
 AND OLD.effective_paid_crystals IS NOT DISTINCT FROM NEW.effective_paid_crystals THEN RETURN NULL; END IF;
 SELECT active_from_ms INTO epoch FROM farm_v2_rewards.farmer_spirit_config WHERE singleton AND capture_enabled;
 IF epoch IS NULL THEN RETURN NULL; END IF;
 before_state:=farm_v2_rewards.farmer_fixed_spirit(OLD.pet_state,OLD.effective_paid_crystals);
 after_state:=farm_v2_rewards.farmer_fixed_spirit(NEW.pet_state,NEW.effective_paid_crystals);
 IF before_state IS NOT DISTINCT FROM after_state THEN RETURN NULL; END IF;
 SELECT e.observed_ms INTO last_ms FROM farm_v2_rewards.farmer_spirit_event e
 WHERE e.user_id=NEW.user_id AND e.epoch_ms=epoch ORDER BY e.observed_ms DESC,e.id DESC LIMIT 1;
 -- The same player's update already holds its row lock; evidence commits with it.
 observed:=greatest(epoch,last_ms,ceil(extract(epoch FROM clock_timestamp())*1000)::bigint);
 INSERT INTO farm_v2_rewards.farmer_spirit_event(user_id,epoch_ms,observed_ms,before_spirit,after_spirit)
 VALUES(NEW.user_id,epoch,observed,before_state,after_state);
 RETURN NULL;
END $capture$;
CREATE TRIGGER farm_v2_capture_farmer_fixed_spirit
 AFTER UPDATE OF pet_state,effective_paid_crystals ON public.farm_v2_player_state
 FOR EACH ROW EXECUTE FUNCTION farm_v2_rewards.capture_farmer_fixed_spirit();

CREATE FUNCTION farm_v2_rewards.read_farmer_spirit_history(p_user text,p_since bigint,p_until bigint) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $history$
DECLARE epoch bigint; from_ms bigint; first_spirit jsonb; timeline jsonb;
BEGIN
 SELECT active_from_ms INTO epoch FROM farm_v2_rewards.farmer_spirit_config WHERE singleton AND capture_enabled;
 IF epoch IS NULL OR p_since IS NULL OR p_until IS NULL OR p_since>p_until OR p_until<epoch THEN RETURN NULL; END IF;
 from_ms:=greatest(epoch,p_since);
 SELECT e.after_spirit INTO first_spirit FROM farm_v2_rewards.farmer_spirit_event e
 WHERE e.user_id=p_user AND e.epoch_ms=epoch AND e.observed_ms<=from_ms ORDER BY e.observed_ms DESC,e.id DESC LIMIT 1;
 IF NOT FOUND THEN
   SELECT e.before_spirit INTO first_spirit FROM farm_v2_rewards.farmer_spirit_event e
   WHERE e.user_id=p_user AND e.epoch_ms=epoch AND e.observed_ms>from_ms ORDER BY e.observed_ms,e.id LIMIT 1;
   IF NOT FOUND THEN
     SELECT farm_v2_rewards.farmer_fixed_spirit(p.pet_state,p.effective_paid_crystals) INTO first_spirit
       FROM public.farm_v2_player_state p WHERE p.user_id=p_user;
     IF NOT FOUND THEN RETURN NULL; END IF;
     -- A player created after the requested time has no prior evidence.
     IF EXISTS(SELECT 1 FROM public.farm_v2_player_state p WHERE p.user_id=p_user AND
        p.first_farm_entered_at>timestamptz 'epoch'+from_ms*interval '1 millisecond')
       THEN first_spirit:=NULL; END IF;
   END IF;
 END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('atMs',observed_ms,'spirit',after_spirit) ORDER BY observed_ms,id),'[]'::jsonb)
 INTO timeline FROM farm_v2_rewards.farmer_spirit_event WHERE user_id=p_user AND epoch_ms=epoch AND observed_ms>from_ms AND observed_ms<=p_until;
 RETURN jsonb_build_object('activeFromMs',from_ms,'baseline',first_spirit,'events',timeline);
END $history$;

REVOKE ALL ON FUNCTION farm_v2_rewards.farmer_fixed_spirit(jsonb,integer),farm_v2_rewards.capture_farmer_fixed_spirit(),
 farm_v2_rewards.read_farmer_spirit_history(text,bigint,bigint) FROM PUBLIC,anon,authenticated,service_role,farm_v2_runtime;
GRANT EXECUTE ON FUNCTION farm_v2_rewards.read_farmer_spirit_history(text,bigint,bigint) TO farm_v2_runtime;
COMMIT;
