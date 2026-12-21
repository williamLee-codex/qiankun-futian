-- 建隊原子交易（v3）：席位與成員沿用 law_join_at／law_seats，扣款沿用
-- coin_charge_sources 白名單與 post_coin，回執為持久化建隊紀錄。
-- 安裝順序：0010（錢包扣款來源明細）→ 0001（隊伍加入權威）→ 0012（本檔）。
-- 不新增規則、不改動 88 以外任何金額、不擴充其他扣款來源。
BEGIN;

-- 1. 建隊用途寫入錢包真正的扣款來源白名單（唯一權威），不自建判斷。
INSERT INTO farm_v2_bank.coin_charge_sources(reason) VALUES ('terrace_team_create')
ON CONFLICT DO NOTHING;

-- 2. 持久化建隊回執：證明建隊成立的是這張表，不是成員資格。
CREATE TABLE IF NOT EXISTS farm_v2_terrace.team_creation_receipts(
  actor_id uuid NOT NULL,
  request_id text NOT NULL,
  team_id uuid NOT NULL,
  week_key date NOT NULL,
  amount integer NOT NULL,
  seat_no smallint NOT NULL,
  wallet_receipt text NOT NULL,
  created_at timestamptz NOT NULL,
  PRIMARY KEY(actor_id, request_id)
);
ALTER TABLE farm_v2_terrace.team_creation_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE farm_v2_terrace.team_creation_receipts FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION farm_v2_terrace.create_team_atomic_at(
  p_actor uuid, p_request text, p_team uuid, p_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE
  c record; saved farm_v2_terrace.team_creation_receipts%ROWTYPE;
  debit jsonb; st text; seat smallint; cost constant integer := 88;
  wallet_key text;
BEGIN
  IF p_actor IS NULL OR p_team IS NULL OR p_at IS NULL OR NOT isfinite(p_at)
     OR p_request IS NULL OR p_request !~ '^[A-Za-z0-9._:-]{1,120}$'
  THEN RETURN jsonb_build_object('status','invalid_input'); END IF;

  -- 與 law_join_at、team_join_request_at 同一命名空間，三路互斥。
  PERFORM pg_advisory_xact_lock(hashtextextended(
    'farm_v2_terrace/join/'||p_actor::text||'/'||
    ((SELECT x.week_key FROM farm_v2_terrace.clock_at(p_at) x) - date '2000-01-01')::text,0));

  SELECT * INTO c FROM farm_v2_terrace.clock_at(p_at);
  IF NOT c.opens THEN RETURN jsonb_build_object('status','weekly_closed'); END IF;

  SELECT * INTO saved FROM farm_v2_terrace.team_creation_receipts r
   WHERE r.actor_id = p_actor AND r.request_id = p_request;
  IF FOUND THEN
    IF saved.team_id <> p_team OR saved.week_key <> c.week_key OR saved.amount <> cost THEN
      RETURN jsonb_build_object('status','request_conflict');
    END IF;
    RETURN jsonb_build_object('status','already_created','team_id',saved.team_id,
      'seat',saved.seat_no,'week',saved.week_key,'amount',saved.amount,
      'transaction',saved.wallet_receipt);
  END IF;

  -- 扣款來源必須在錢包白名單內，否則不進入任何寫入。
  IF NOT EXISTS(SELECT 1 FROM farm_v2_bank.coin_charge_sources s
                WHERE s.reason = 'terrace_team_create')
  THEN RAISE EXCEPTION 'TERRACE_TEAM_CREATE_SOURCE_NOT_ALLOWED'; END IF;

  -- 隊伍主紀錄；law_join_at 需要該週隊伍存在。
  INSERT INTO farm_v2_terrace.week_runs(team_id, week_key)
  VALUES(p_team, c.week_key) ON CONFLICT (team_id, week_key) DO NOTHING;

  -- 席位、成員與每週三隊上限全部交給 law_join_at，不再另寫一張席位表。
  st := farm_v2_terrace.law_join_at(p_team, p_actor, p_at);
  IF st NOT IN ('ok','already_joined') THEN
    RETURN jsonb_build_object('status',
      CASE st WHEN 'weekly_closed' THEN 'weekly_closed'
              WHEN 'weekly_team_limit' THEN 'weekly_team_limit'
              WHEN 'team_full' THEN 'team_full'
              WHEN 'general_seats_full' THEN 'general_seats_full'
              WHEN 'unknown_team_week' THEN 'unknown_team_week'
              ELSE 'unconfirmed' END);
  END IF;

  SELECT s.seat_no INTO seat FROM farm_v2_terrace.law_seats s
   WHERE s.team_id = p_team AND s.week_key = c.week_key AND s.occupant = p_actor;
  IF seat IS NULL THEN RAISE EXCEPTION 'TERRACE_TEAM_CREATE_SEAT_MISSING'; END IF;

  -- 88 金幣扣款。鍵固定 36 字元，遠低於 120 上限。
  wallet_key := 'ttc:'||md5(p_actor::text||':'||p_request);
  debit := farm_v2_bank.post_coin(p_actor, wallet_key, cost, 'debit', 'terrace_team_create', p_team::text);
  IF debit IS NULL OR debit->>'id' IS NULL THEN
    RAISE EXCEPTION 'TERRACE_TEAM_CREATE_DEBIT_FAILED';
  END IF;
  IF COALESCE((debit->>'duplicate')::boolean,false) THEN
    RAISE EXCEPTION 'TERRACE_TEAM_CREATE_DEBIT_REPLAY';
  END IF;

  INSERT INTO farm_v2_terrace.team_creation_receipts(actor_id,request_id,team_id,week_key,amount,seat_no,wallet_receipt,created_at)
  VALUES(p_actor,p_request,p_team,c.week_key,cost,seat,debit->>'id',p_at);

  RETURN jsonb_build_object('status','ok','team_id',p_team,'seat',seat,'week',c.week_key,
    'amount',cost,'coins',debit->'coins','transaction',debit->>'id');
END $$;

REVOKE ALL ON FUNCTION farm_v2_terrace.create_team_atomic_at(uuid,text,uuid,timestamptz)
  FROM PUBLIC, anon, authenticated;

COMMIT;
