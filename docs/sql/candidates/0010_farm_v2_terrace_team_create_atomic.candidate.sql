-- 建隊原子交易：88 福田金幣扣款、隊長入隊、席位成立，同一交易完成。
-- 任一環節失敗整筆回滾。金幣數值沿用原核定 88，不在此重新定義。
-- 席位沿用 farm_v2_terrace.team_seats_v1；成員沿用 farm_v2_terrace.members；
-- 扣款沿用 farm_v2_bank.post_coin 的請求鍵去重。
BEGIN;

CREATE OR REPLACE FUNCTION farm_v2_terrace.create_team_atomic_at(
  p_actor uuid, p_request uuid, p_team uuid, p_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE
  c record; cost constant integer := 88; seat_no smallint := 1;
  debit jsonb; replay boolean;
BEGIN
  IF p_actor IS NULL OR p_request IS NULL OR p_team IS NULL OR p_at IS NULL OR NOT isfinite(p_at)
  THEN RETURN jsonb_build_object('status','invalid_input'); END IF;

  -- 同一玩家同一請求只會成立一次。
  PERFORM pg_advisory_xact_lock(
    hashtextextended('farm_v2_terrace/team-create/'||p_actor::text||'/'||p_request::text,0));

  SELECT * INTO c FROM farm_v2_terrace.clock_at(p_at);
  IF NOT c.opens THEN RETURN jsonb_build_object('status','weekly_closed'); END IF;

  -- 重送回原結果，不重複扣款。
  SELECT EXISTS(SELECT 1 FROM farm_v2_terrace.members m
                WHERE m.team_id=p_team AND m.week_key=c.week_key
                  AND m.actor_id=p_actor AND m.active) INTO replay;
  IF replay THEN
    RETURN jsonb_build_object('status','already_created','team_id',p_team,'seat',seat_no);
  END IF;

  -- 與好友加入、隨機配隊共用同一週別與成員紀錄，先取同一把鎖再計數。
  PERFORM pg_advisory_xact_lock(
    hashtextextended('farm_v2_terrace/join/'||p_actor::text||'/'||
      (c.week_key - date '2000-01-01')::text,0));
  IF (SELECT count(*) FROM farm_v2_terrace.members m
      WHERE m.week_key=c.week_key AND m.actor_id=p_actor AND m.active) >= 3
  THEN RETURN jsonb_build_object('status','weekly_team_limit'); END IF;

  -- 88 金幣扣款。失敗即拋出，整筆交易回滾，不留隊、不留席位。
  debit := farm_v2_bank.post_coin(
    p_actor,
    'terrace-team-create:'||p_actor::text||':'||p_request::text,
    cost, 'debit', 'terrace_team_create', p_team::text);
  IF COALESCE(debit->>'result_status','') NOT IN ('created','duplicate') THEN
    RAISE EXCEPTION 'TERRACE_TEAM_CREATE_DEBIT_FAILED';
  END IF;
  IF debit->>'result_status' = 'duplicate' AND NOT replay THEN
    RAISE EXCEPTION 'TERRACE_TEAM_CREATE_DEBIT_REPLAY';
  END IF;

  INSERT INTO farm_v2_terrace.team_seats_v1(week,team_id,seat_no,occupant_id,occupant_team_lane,seated_at)
  VALUES(c.week_key,p_team,seat_no,p_actor,1,p_at)
  ON CONFLICT (week,team_id,seat_no) DO NOTHING;
  IF NOT FOUND THEN RAISE EXCEPTION 'TERRACE_TEAM_CREATE_SEAT_TAKEN'; END IF;

  INSERT INTO farm_v2_terrace.members(team_id,week_key,actor_id,active,joined_at)
  VALUES(p_team,c.week_key,p_actor,true,p_at)
  ON CONFLICT (team_id,week_key,actor_id) DO UPDATE SET active=true, joined_at=excluded.joined_at;

  RETURN jsonb_build_object('status','ok','team_id',p_team,'seat',seat_no,
                            'week',c.week_key,'coins_left',debit->'coins');
END $$;

REVOKE ALL ON FUNCTION farm_v2_terrace.create_team_atomic_at(uuid,uuid,uuid,timestamptz)
  FROM PUBLIC, anon, authenticated;

COMMIT;
