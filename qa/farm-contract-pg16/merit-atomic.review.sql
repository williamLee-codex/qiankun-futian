-- QA kernel ONLY: never register, grant, or install as a public function.
-- This proves the canonical local coin wallet + merit ledger transaction boundary.
-- It does not implement identity authority or realm reward issuance.
CREATE FUNCTION pg_temp.farm_merit_atomic_proof(p_user uuid,p_request uuid,p_amount integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE
  w_balance integer;
  previous public.farm_v2_merit_donations%ROWTYPE;
  wallet_row farm_v2_bank.ledger%ROWTYPE;
  ledger_key text;
  at_ts timestamptz := transaction_timestamp();
  carry_in integer;
BEGIN
  IF current_database() <> 'farm_merit_atomic_pg16'
    OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
    OR current_setting('server_version_num')::int NOT BETWEEN 160000 AND 169999
  THEN RAISE EXCEPTION 'DISPOSABLE_PG16_REQUIRED'; END IF;
  IF p_user IS NULL OR p_request IS NULL OR p_amount IS NULL OR p_amount < 1
  THEN RAISE EXCEPTION 'MERIT_AMOUNT_INVALID'; END IF;

  ledger_key := 'merit:' || p_request::text;
  -- Match the established coin bank's wallet-row lock order.
  SELECT balance INTO w_balance FROM farm_v2_bank.wallets WHERE user_id=p_user FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'MERIT_WALLET_INSUFFICIENT'; END IF;
  SELECT * INTO previous FROM public.farm_v2_merit_donations WHERE user_id=p_user AND request_id=p_request;
  SELECT * INTO wallet_row FROM farm_v2_bank.ledger WHERE user_id=p_user AND request_key=ledger_key;
  IF previous.request_id IS NOT NULL THEN
    IF previous.coins IS DISTINCT FROM p_amount THEN RAISE EXCEPTION 'MERIT_REQUEST_MISMATCH'; END IF;
    IF wallet_row.id IS NULL OR (wallet_row.amount,wallet_row.direction,wallet_row.reason,wallet_row.reference)
      IS DISTINCT FROM (previous.coins,'debit'::text,'merit_donation'::text,p_request::text)
    THEN RAISE EXCEPTION 'MERIT_RECONCILIATION_REQUIRED'; END IF;
    RETURN previous.receipt;
  END IF;
  IF wallet_row.id IS NOT NULL OR EXISTS (SELECT 1 FROM farm_v2_bank.ledger
       WHERE user_id=p_user AND request_key='op:'||p_request::text)
  THEN RAISE EXCEPTION 'MERIT_RECONCILIATION_REQUIRED'; END IF;
  IF w_balance < p_amount THEN RAISE EXCEPTION 'MERIT_WALLET_INSUFFICIENT'; END IF;
  SELECT carry INTO carry_in FROM public.farm_v2_merit_donations
    WHERE user_id=p_user ORDER BY occurred_at DESC,request_id DESC LIMIT 1;

  UPDATE farm_v2_bank.wallets SET balance=balance-p_amount,updated_at=at_ts WHERE user_id=p_user;
  INSERT INTO farm_v2_bank.ledger(user_id,request_key,amount,direction,reason,reference)
    VALUES(p_user,ledger_key,p_amount,'debit','merit_donation',p_request::text);
  RETURN public.farm_v2_merit_record_donation(p_user,p_request,p_amount,p_amount,
    to_char(at_ts AT TIME ZONE 'UTC','YYYY-MM-01'),coalesce(carry_in,0),at_ts);
END $$;
REVOKE ALL ON FUNCTION pg_temp.farm_merit_atomic_proof(uuid,uuid,integer) FROM PUBLIC, anon, authenticated, service_role, farm_v2_runtime;