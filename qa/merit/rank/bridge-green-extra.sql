SELECT farm_v2_rank.project_legacy_merit_donation('00000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001');
SELECT farm_v2_rank.project_merit(1);
SELECT * FROM farm_v2_rank.drain_legacy_merit_donations(10);
SELECT * FROM farm_v2_rank.drain_merit(10);
DO $check$ BEGIN
 IF (SELECT count(*) FROM farm_v2_rank.score_events)<>4 OR (SELECT count(*) FROM farm_v2_rank.period_events)<>8 THEN RAISE EXCEPTION 'replay created duplicate score'; END IF;
END $check$;
-- New actor not verified as a participant cannot be silently classified and remains pending.
INSERT INTO farm_v2_bank.ledger VALUES ('20000000-0000-0000-0000-000000000003','00000000-0000-0000-0000-000000000002','op:merit:10000000-0000-0000-0000-000000000003',100,'debit','farm_merit_donation','merit:10000000-0000-0000-0000-000000000003');
INSERT INTO public.farm_v2_merit_donations VALUES ('00000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000003',100,100,'2026-12-01',0,'2026-12-24 11:00:00Z','{"status":"committed"}');
DO $check$ BEGIN
 IF EXISTS(SELECT FROM farm_v2_rank.score_events WHERE member_id='00000000-0000-0000-0000-000000000002') THEN RAISE EXCEPTION 'unclassified actor was scored'; END IF;
 BEGIN UPDATE farm_v2_rank.periods SET finalized_at=now() WHERE id=1;
   RAISE EXCEPTION 'pending donation finalization was accepted';
 EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
END $check$;
