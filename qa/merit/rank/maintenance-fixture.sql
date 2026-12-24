CREATE TABLE farm_v2_rank.reward_mail_control(singleton bool,send_enabled bool,claim_enabled bool,peak_send_enabled bool,peak_claim_enabled bool);
INSERT INTO farm_v2_rank.reward_mail_control VALUES(true,false,false,false,false);
CREATE TABLE farm_v2_rank.rank_settlement_control(singleton bool,enabled bool);
INSERT INTO farm_v2_rank.rank_settlement_control VALUES(true,true);
CREATE TABLE farm_v2_rank.earnings_import_control(singleton bool,enabled bool);
INSERT INTO farm_v2_rank.earnings_import_control VALUES(true,false);
-- Isolated schedule witness: asserts that both canonical sources have been projected before the unchanged settlement call.
CREATE FUNCTION farm_v2_rank.run_rank_settlement_tick(p_at timestamptz) RETURNS TABLE(outcome text) LANGUAGE plpgsql AS $$ BEGIN
 IF (SELECT coalesce(sum(points),0) FROM farm_v2_rank.score_events WHERE board='merit')<>1600 THEN RAISE EXCEPTION 'RED: scheduler reaches settlement before merit projection'; END IF;
 RETURN QUERY SELECT 'pending_source'::text;
END $$;
