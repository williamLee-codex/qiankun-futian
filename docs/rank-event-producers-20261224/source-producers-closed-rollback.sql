-- Roll back installation only before engagement activation; preserve all participant and score history.
BEGIN;
SELECT pg_advisory_xact_lock(1712211002,17408);
DO $guard$ BEGIN
 IF md5(pg_get_functiondef('farm_v2_rank.note_farm_friend_accept_deferred()'::regprocedure)) IS DISTINCT FROM 'ed0db2cf35af204d80ed00a968548210'
 OR md5(pg_get_functiondef('farm_v2_rank.note_new_verified_farm_participant()'::regprocedure)) IS DISTINCT FROM '0d1c11f83f9cc950f4bb2db790205603'
 THEN RAISE EXCEPTION 'RANK_SOURCE_ROLLBACK_MISMATCH'; END IF;
 IF EXISTS(SELECT FROM farm_v2_rank.engagement_control WHERE social_enabled OR practice_enabled OR intake_enabled OR go_live_at IS NOT NULL) THEN RAISE EXCEPTION 'RANK_SOURCE_ROLLBACK_NOT_CLOSED'; END IF;
END $guard$;
DROP TRIGGER farm_v2_rank_friend_accept_deferred ON public.platform_friend_invites;
DROP TRIGGER farm_v2_rank_new_player_participant ON public.farm_v2_player_state;
DROP FUNCTION farm_v2_rank.note_farm_friend_accept_deferred();
DROP FUNCTION farm_v2_rank.note_new_verified_farm_participant();
COMMIT;