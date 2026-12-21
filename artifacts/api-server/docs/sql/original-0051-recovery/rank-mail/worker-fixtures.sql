INSERT INTO results SELECT 'worker-first',public.farm_v2_rank_mail_maintenance();
INSERT INTO results SELECT 'worker-replay',public.farm_v2_rank_mail_maintenance();
SELECT pg_temp.ok_transport('maintenance queues the remaining frozen recipient once and does not resend any of the three prior letters',
 (SELECT result->>'queued'='1' AND result->>'failed'='0' FROM results WHERE stage='worker-first')
 AND (SELECT result->>'queued'='0' FROM results WHERE stage='worker-replay')
 AND (SELECT count(*)=4 FROM core.mail_messages WHERE kind IN ('ranking_reward','achievement_reward')));
SELECT farm_v2_rank.set_reward_mail_policy(false,false);
SELECT pg_temp.ok_transport('the disabled worker returns paused before any queries that could send',
 public.farm_v2_rank_mail_maintenance()->>'status'='paused'
 AND (SELECT count(*)=4 FROM core.mail_messages WHERE kind IN ('ranking_reward','achievement_reward')));
