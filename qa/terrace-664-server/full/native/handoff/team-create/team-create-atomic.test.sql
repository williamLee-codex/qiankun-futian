-- 建隊原子交易隔離驗收（交小威執行）。
-- 前置：已安裝 0005 與 0011，且 farm_v2_bank.post_coin 可用。
-- 全程在單一交易內執行，結束 ROLLBACK，不寫入任何持久資料。
\set ON_ERROR_STOP on
BEGIN;

-- 0. 準備一名玩家與隊伍（以既有輔助函式建立，不新增資料表）。
CREATE TEMP TABLE probe ON COMMIT DROP AS
SELECT '11111111-2222-3333-4444-555555555555'::uuid AS actor,
       'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'::uuid AS team,
       'probe-request-1'::text AS request;

DO $$
DECLARE actor uuid; team uuid; week date; r jsonb; again jsonb; conflict jsonb;
BEGIN
  SELECT p.actor, p.team INTO actor, team FROM probe p;
  SELECT c.week_key INTO week FROM farm_v2_terrace.clock_at(now()) c;

  -- 1. 首次建隊成功，且回執帶 id 與 coins。
  r := farm_v2_terrace.create_team_atomic_at(actor, 'probe-request-1', team, now());
  IF r->>'status' <> 'ok' THEN RAISE EXCEPTION 'CREATE_NOT_OK: %', r; END IF;
  IF r->>'seat' <> '1' THEN RAISE EXCEPTION 'LEADER_SEAT_WRONG: %', r; END IF;
  IF (r->>'amount')::int <> 88 THEN RAISE EXCEPTION 'AMOUNT_WRONG: %', r; END IF;
  IF r->>'transaction' IS NULL THEN RAISE EXCEPTION 'NO_WALLET_RECEIPT: %', r; END IF;
  IF NOT EXISTS(SELECT 1 FROM farm_v2_terrace.team_creation_receipts x
                WHERE x.actor_id=actor AND x.request_id='probe-request-1') THEN
    RAISE EXCEPTION 'NO_PERSISTENT_RECEIPT';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM farm_v2_terrace.team_seats_v1 s
                WHERE s.week=week AND s.team_id=team AND s.seat_no=1 AND s.occupant_id=actor) THEN
    RAISE EXCEPTION 'LEADER_SEAT_MISSING';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM farm_v2_terrace.members m
                WHERE m.team_id=team AND m.week_key=week AND m.actor_id=actor AND m.active) THEN
    RAISE EXCEPTION 'MEMBER_ROW_MISSING';
  END IF;

  -- 2. 同 actor+request 重送：回原回執，不再扣款。
  again := farm_v2_terrace.create_team_atomic_at(actor, 'probe-request-1', team, now());
  IF again->>'status' <> 'already_created' THEN RAISE EXCEPTION 'REPLAY_NOT_IDEMPOTENT: %', again; END IF;

  -- 3. 同 request 換隊伍：拒絕，不得冒充成功。
  conflict := farm_v2_terrace.create_team_atomic_at(actor, 'probe-request-1',
    'bbbbbbbb-cccc-dddd-eeee-ffffffffffff'::uuid, now());
  IF conflict->>'status' <> 'request_conflict' THEN RAISE EXCEPTION 'CONFLICT_NOT_REFUSED: %', conflict; END IF;

  -- 4. 請求鍵格式與路由一致。
  IF (farm_v2_terrace.create_team_atomic_at(actor, 'bad id!', team, now()))->>'status' <> 'invalid_input' THEN
    RAISE EXCEPTION 'REQUEST_FORMAT_NOT_REFUSED';
  END IF;

  RAISE NOTICE 'TEAM_CREATE_ATOMIC_OK week=% seat=% coins=%', week, r->>'seat', r->'coins';
END $$;

-- 5. 失敗回滾：餘額不足時不得留下隊伍、席位或成員。
SAVEPOINT insufficient;
DO $$
DECLARE actor uuid; team uuid; before_seats int; before_members int; r jsonb;
BEGIN
  SELECT p.actor, p.team INTO actor, team FROM probe p;
  SELECT count(*) INTO before_seats FROM farm_v2_terrace.team_seats_v1;
  SELECT count(*) INTO before_members FROM farm_v2_terrace.members;
  BEGIN
    r := farm_v2_terrace.create_team_atomic_at(actor, 'probe-request-insufficient',
      'cccccccc-dddd-eeee-ffff-111111111111'::uuid, now());
    IF r->>'status' = 'ok' THEN RAISE EXCEPTION 'INSUFFICIENT_NOT_REFUSED'; END IF;
  EXCEPTION WHEN OTHERS THEN
    NULL; -- 扣款失敗以例外回滾，屬預期。
  END;
  IF (SELECT count(*) FROM farm_v2_terrace.team_seats_v1) <> before_seats
     OR (SELECT count(*) FROM farm_v2_terrace.members) <> before_members THEN
    RAISE EXCEPTION 'PARTIAL_WRITE_LEFT_BEHIND';
  END IF;
  RAISE NOTICE 'TEAM_CREATE_ROLLBACK_OK';
END $$;
ROLLBACK TO SAVEPOINT insufficient;

ROLLBACK;
