-- 建隊原子交易（v2）：隊伍主紀錄、隊長席位、成員與 88 福田金幣扣款同一交易成立。
-- 安裝順序：0005（自動開荒）→ 0011（本檔）。與 0009／0010 無編號衝突。
-- 錢包契約：farm_v2_bank.post_coin 回傳 id／duplicate／coins；本檔只依此判定。
BEGIN;

CREATE TABLE IF NOT EXISTS farm_v2_terrace.team_creation_receipts(
  actor_id uuid NOT NULL,
  request_id text NOT NULL,
  team_id uuid NOT NULL,
  week_key date NOT NULL,
  amount integer NOT NULL,
  seat_no smallint NOT NULL,
  created_at timestamptz NOT NULL,
  PRIMARY KEY(actor_id, request_id)
);
ALTER TABLE farm_v2_terrace.team_creation_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE farm_v2_terrace.team_creation_receipts FROM PUBLIC, anon, authenticated;

-- 建隊用途的專屬扣款白名單：只認此用途與核定金額，不收放其他錢包來源。
CREATE OR REPLACE FUNCTION farm_v2_terrace.team_create_charge_allowed(
  p_reason text, p_amount integer)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  SELECT p_reason = 'terrace_team_create' AND p_amount = 88;
$$;

CREATE OR REPLACE FUNCTION farm_v2_terrace.create_team_atomic_at(
  p_actor uuid, p_request text, p_team uuid, p_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE
  c record; saved farm_v2_terrace.team_creation_receipts%ROWTYPE;
  debit jsonb; seat_no constant smallint := 1; cost constant integer := 88;
BEGIN
  IF p_actor IS NULL OR p_team IS NULL OR p_at IS NULL OR NOT isfinite(p_at)
     OR p_request IS NULL OR p_request !~ '^[A-Za-z0-9._:-]{1,120}$'
  THEN RETURN jsonb_build_object('status','invalid_input'); END IF;

  PERFORM pg_advisory_xact_lock(
    hashtextextended('farm_v2_terrace/team-create/'||p_actor::text||'/'||p_request,0));

  SELECT * INTO c FROM farm_v2_terrace.clock_at(p_at);
  IF NOT c.opens THEN RETURN jsonb_build_object('status','weekly_closed'); END IF;

  -- 持久化回執：同 actor+request 只成立一次，且必須整組相符才算同一筆。
  SELECT * INTO saved FROM farm_v2_terrace.team_creation_receipts r
   WHERE r.actor_id = p_actor AND r.request_id = p_request;
  IF FOUND THEN
    IF saved.team_id <> p_team OR saved.week_key <> c.week_key OR saved.amount <> cost THEN
      RETURN jsonb_build_object('status','request_conflict');
    END IF;
    RETURN jsonb_build_object('status','already_created','team_id',saved.team_id,
      'seat',saved.seat_no,'week',saved.week_key,'amount',saved.amount);
  END IF;

  IF NOT farm_v2_terrace.team_create_charge_allowed('terrace_team_create', cost)
  THEN RAISE EXCEPTION 'TERRACE_TEAM_CREATE_CHARGE_NOT_ALLOWED'; END IF;

  -- 與好友加入、隨機配隊同一把鎖與同一份成員紀錄，再計每週三隊上限。
  PERFORM pg_advisory_xact_lock(
    hashtextextended('farm_v2_terrace/join/'||p_actor::text||'/'||
      (c.week_key - date '2000-01-01')::text,0));
  IF (SELECT count(*) FROM farm_v2_terrace.members m
      WHERE m.week_key = c.week_key AND m.actor_id = p_actor AND m.active) >= 3
  THEN RETURN jsonb_build_object('status','weekly_team_limit'); END IF;

  -- 88 金幣扣款先行；失敗即拋出，整筆回滾，不留隊、不留席位。
  debit := farm_v2_bank.post_coin(
    p_actor,
    'terrace-team-create:'||p_actor::text||':'||p_request,
    cost, 'debit', 'terrace_team_create', p_team::text);
  IF debit IS NULL OR debit->>'id' IS NULL THEN
    RAISE EXCEPTION 'TERRACE_TEAM_CREATE_DEBIT_FAILED';
  END IF;
  IF COALESCE((debit->>'duplicate')::boolean,false) THEN
    RAISE EXCEPTION 'TERRACE_TEAM_CREATE_DEBIT_REPLAY';
  END IF;

  INSERT INTO farm_v2_terrace.week_runs(team_id, week_key)
  VALUES(p_team, c.week_key) ON CONFLICT (team_id, week_key) DO NOTHING;

  INSERT INTO farm_v2_terrace.team_seats_v1(week,team_id,seat_no,occupant_id,occupant_team_lane,seated_at)
  VALUES(c.week_key,p_team,seat_no,p_actor,1,p_at)
  ON CONFLICT (week,team_id,seat_no) DO NOTHING;
  IF NOT FOUND THEN RAISE EXCEPTION 'TERRACE_TEAM_CREATE_SEAT_TAKEN'; END IF;

  INSERT INTO farm_v2_terrace.members(team_id,week_key,actor_id,active,joined_at)
  VALUES(p_team,c.week_key,p_actor,true,p_at)
  ON CONFLICT (team_id,week_key,actor_id) DO UPDATE SET active=true, joined_at=excluded.joined_at;

  INSERT INTO farm_v2_terrace.team_creation_receipts(actor_id,request_id,team_id,week_key,amount,seat_no,created_at)
  VALUES(p_actor,p_request,p_team,c.week_key,cost,seat_no,p_at);

  RETURN jsonb_build_object('status','ok','team_id',p_team,'seat',seat_no,
    'week',c.week_key,'amount',cost,'coins',debit->'coins','transaction',debit->>'id');
END $$;

REVOKE ALL ON FUNCTION farm_v2_terrace.create_team_atomic_at(uuid,text,uuid,timestamptz)
  FROM PUBLIC, anon, authenticated;

COMMIT;
