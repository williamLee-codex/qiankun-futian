-- Exact deployed Core wallet routines for a disposable test only.
-- No role grants, account records, or production migration.

-- SHA-256 ba5d88e8fef8e6c226f0afd5d8010219cbb61b71deb45a251a0f781f2ee67108
CREATE OR REPLACE FUNCTION public.core_crystal_credit_pool(p_reason text, p_reference_type text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
  select case
    when lower(btrim(coalesce(p_reference_type, ''))) in (
      'newebpay_payment_order', 'stripe_payment_order', 'paid_top_up'
    ) then 'paid'
    when coalesce(p_reason, '') ~* '(purchase|top[\s_-]?up|recharge)' then 'paid'
    else 'free'
  end;
$function$;

-- SHA-256 40cbce35285914ea3cc7f4d029922950b67d63b9d5bc07ee3dcccb5bd8489de6
CREATE OR REPLACE FUNCTION public.core_wallet_get_or_create(p_owner_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_wallet public.core_wallets;
begin
  insert into public.core_wallets(owner_id) values (p_owner_id)
  on conflict (owner_id) do nothing;
  select * into v_wallet from public.core_wallets where owner_id = p_owner_id;
  return jsonb_build_object(
    'wallet_id', v_wallet.id, 'owner_id', v_wallet.owner_id,
    'coin_balance', v_wallet.coin_balance, 'crystal_balance', v_wallet.crystal_balance,
    'free_crystal_balance', v_wallet.free_crystal_balance,
    'paid_crystal_balance', v_wallet.paid_crystal_balance,
    'destiny_ticket_balance', v_wallet.destiny_ticket_balance, 'status', v_wallet.status,
    'created_at', v_wallet.created_at, 'updated_at', v_wallet.updated_at
  );
end; $function$;

-- SHA-256 12607c6fb003e054891f24630d27c792b493b362788ba0e1250a6645abbf3ef0
CREATE OR REPLACE FUNCTION public.core_wallet_apply_transaction(p_owner_id uuid, p_amount integer, p_currency text, p_direction text, p_idempotency_key text, p_reason text, p_reference_id text, p_reference_type text, p_reversal_of uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_wallet public.core_wallets;
  v_entry public.core_wallet_ledger;
  v_balance integer;
  v_sign integer;
  v_free integer := 0;
  v_paid integer := 0;
begin
  if p_owner_id is null or p_amount <= 0 or p_currency not in ('coin','crystal','destiny_ticket')
    or p_direction not in ('credit','debit') or btrim(p_idempotency_key) = '' then
    raise exception 'Invalid core wallet transaction';
  end if;

  perform public.core_wallet_get_or_create(p_owner_id);

  select * into v_entry from public.core_wallet_ledger
   where owner_id = p_owner_id and idempotency_key = p_idempotency_key;
  if found then
    if v_entry.amount <> p_amount or v_entry.currency <> p_currency or v_entry.direction <> p_direction
      or v_entry.reason <> p_reason or v_entry.reference_id <> p_reference_id
      or v_entry.reference_type <> p_reference_type then
      return jsonb_build_object('result_status','duplicate_conflict');
    end if;
    select * into v_wallet from public.core_wallets where owner_id = p_owner_id;
    return jsonb_build_object('result_status','duplicate',
      'wallet', public.core_wallet_get_or_create(p_owner_id), 'transaction', to_jsonb(v_entry));
  end if;

  select * into v_wallet from public.core_wallets where owner_id = p_owner_id for update;
  v_sign := case when p_direction = 'credit' then 1 else -1 end;
  v_balance := case p_currency
    when 'coin' then v_wallet.coin_balance
    when 'crystal' then v_wallet.crystal_balance
    else v_wallet.destiny_ticket_balance end;

  if p_direction = 'debit' and v_balance < p_amount then
    return jsonb_build_object('result_status','insufficient_funds');
  end if;

  if p_currency = 'crystal' then
    if p_direction = 'credit' then
      if public.core_crystal_credit_pool(p_reason, p_reference_type) = 'paid' then
        v_paid := p_amount;
      else
        v_free := p_amount;
      end if;
    else
      -- Free crystals are always spent before paid crystals.
      v_free := least(v_wallet.free_crystal_balance, p_amount);
      v_paid := p_amount - v_free;
    end if;
  end if;

  update public.core_wallets set
    coin_balance = coin_balance
      + case when p_currency = 'coin' then v_sign * p_amount else 0 end,
    crystal_balance = crystal_balance
      + case when p_currency = 'crystal' then v_sign * p_amount else 0 end,
    free_crystal_balance = free_crystal_balance + v_sign * v_free,
    paid_crystal_balance = paid_crystal_balance + v_sign * v_paid,
    destiny_ticket_balance = destiny_ticket_balance
      + case when p_currency = 'destiny_ticket' then v_sign * p_amount else 0 end,
    updated_at = now()
  where id = v_wallet.id
  returning * into v_wallet;

  insert into public.core_wallet_ledger(
    wallet_id, owner_id, amount, currency, direction, idempotency_key, reason,
    reference_id, reference_type, reversal_of, free_crystal_amount, paid_crystal_amount
  ) values (
    v_wallet.id, p_owner_id, p_amount, p_currency, p_direction, p_idempotency_key, p_reason,
    p_reference_id, p_reference_type, p_reversal_of, v_free, v_paid
  ) returning * into v_entry;

  return jsonb_build_object('result_status','created',
    'wallet', public.core_wallet_get_or_create(p_owner_id), 'transaction', to_jsonb(v_entry));
end; $function$;

-- SHA-256 a2bbbd9a179daf9997cafde5153f030b8429ee99e7ad174e0b85188f89797082
CREATE OR REPLACE FUNCTION public.farm_v2_identity_active(p_user_id uuid)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
 SELECT EXISTS(SELECT 1 FROM auth.users WHERE id=p_user_id AND deleted_at IS NULL
  AND (banned_until IS NULL OR banned_until<=now()))
 AND NOT EXISTS(SELECT 1 FROM core.users WHERE auth_user_id=p_user_id AND (status<>'active' OR deleted_at IS NOT NULL));
$function$;

-- SHA-256 8eb3b0eb99b856af674ad553bea99ea0fedde245759e09cdf7cb01c8c43816b3
CREATE OR REPLACE FUNCTION public.farm_v2_resolve_verified_wallet_owner(p_user_id text)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
DECLARE v_owner uuid;
BEGIN
 BEGIN v_owner:=p_user_id::uuid; EXCEPTION WHEN invalid_text_representation THEN RETURN NULL; END;
 IF v_owner IS NULL OR p_user_id<>v_owner::text THEN RETURN NULL; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.farm_v2_player_state WHERE user_id=p_user_id)
 OR NOT public.farm_v2_identity_active(v_owner)
 OR NOT EXISTS(SELECT 1 FROM public.core_wallets WHERE owner_id=v_owner AND status='active')
 THEN RETURN NULL; END IF;
 RETURN v_owner;
END; $function$;
