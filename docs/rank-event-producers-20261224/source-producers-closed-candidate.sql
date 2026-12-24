-- Candidate only. No live changes. Never relabel existing test or normal participants.
BEGIN;
SELECT pg_advisory_xact_lock(1712211002,17408);
DO $guard$ BEGIN
 IF md5(pg_get_functiondef('farm_v2_rank.register_participant(uuid,boolean)'::regprocedure)) IS DISTINCT FROM '1d545f35fcffffc2d68cc34e6aabd85a'
 OR md5(pg_get_functiondef('farm_v2_rank.note_verified_friend_accept(uuid)'::regprocedure)) IS DISTINCT FROM '94f299d4889353481da36337a5b6810e'
 OR md5(pg_get_functiondef('public.platform_friend_resolve_invite(uuid,uuid,text)'::regprocedure)) IS DISTINCT FROM '446fcbeaaba84c64632f832aadf4cc80'
 OR md5(pg_get_functiondef('public.farm_v2_identity_active(uuid)'::regprocedure)) IS DISTINCT FROM '8f6434b497c3507acd6a34dbe52f3737'
 THEN RAISE EXCEPTION 'RANK_PRODUCER_SOURCE_CHANGED'; END IF;
 IF EXISTS(SELECT FROM farm_v2_rank.engagement_control WHERE social_enabled OR practice_enabled OR intake_enabled OR go_live_at IS NOT NULL) THEN RAISE EXCEPTION 'RANK_PRODUCER_NOT_CLOSED'; END IF;
 IF EXISTS(SELECT FROM pg_trigger WHERE tgname IN ('farm_v2_rank_new_player_participant','farm_v2_rank_friend_accept_deferred')) THEN RAISE EXCEPTION 'RANK_PRODUCER_ALREADY_EXISTS'; END IF;
 IF EXISTS(SELECT FROM public.farm_v2_player_state p WHERE p.user_id ~ '^[a-f0-9-]{36}$' AND NOT EXISTS(SELECT FROM farm_v2_rank.participants r WHERE r.member_id::text=p.user_id)) THEN RAISE EXCEPTION 'RANK_UNCLASSIFIED_EXISTING_PLAYERS'; END IF;
END $guard$;
CREATE FUNCTION farm_v2_rank.note_new_verified_farm_participant()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $f$
DECLARE a uuid;
BEGIN
 IF NEW.user_id !~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' THEN RETURN NEW; END IF;
 a:=NEW.user_id::uuid;
 IF EXISTS(SELECT FROM farm_v2_rank.participants WHERE member_id=a) THEN RETURN NEW; END IF;
 IF NOT public.farm_v2_identity_active(a) OR NOT EXISTS(SELECT FROM core.users WHERE auth_user_id=a AND status='active' AND deleted_at IS NULL) THEN RETURN NEW; END IF;
 -- Normal first-entry only. A designated test must be registered as test before entering Farm.
 PERFORM farm_v2_rank.register_participant(a,false);
 RETURN NEW;
END $f$;
REVOKE ALL ON FUNCTION farm_v2_rank.note_new_verified_farm_participant() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER farm_v2_rank_new_player_participant AFTER INSERT ON public.farm_v2_player_state
 FOR EACH ROW EXECUTE FUNCTION farm_v2_rank.note_new_verified_farm_participant();
CREATE FUNCTION farm_v2_rank.note_farm_friend_accept_deferred()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $f$
BEGIN
 IF OLD.status IS DISTINCT FROM 'pending' OR NEW.status IS DISTINCT FROM 'accepted' OR NEW.resolved_at IS NULL THEN RETURN NEW; END IF;
 IF NOT EXISTS(SELECT FROM farm_v2_rank.engagement_control WHERE social_enabled AND go_live_at IS NOT NULL) THEN RETURN NEW; END IF;
 IF NOT (SELECT count(*)=2 FROM farm_v2_rank.participants WHERE member_id IN(NEW.sender_id,NEW.recipient_id)) OR NOT farm_v2_rank.eligible_social_pair(NEW.sender_id,NEW.recipient_id) THEN RETURN NEW; END IF;
 -- Core resolves invitation before it writes friendship in the same transaction.
 -- Deferred invocation sees the committed-in-transaction relationship and uses existing first-pair dedupe.
 PERFORM farm_v2_rank.note_verified_friend_accept(NEW.id);
 RETURN NEW;
END $f$;
REVOKE ALL ON FUNCTION farm_v2_rank.note_farm_friend_accept_deferred() FROM PUBLIC,anon,authenticated,service_role;
CREATE CONSTRAINT TRIGGER farm_v2_rank_friend_accept_deferred AFTER UPDATE OF status ON public.platform_friend_invites
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION farm_v2_rank.note_farm_friend_accept_deferred();
COMMIT;