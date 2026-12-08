BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';

CREATE TABLE public.farm_v2_talisman_protection (
 user_id text PRIMARY KEY REFERENCES public.farm_v2_player_state(user_id),
 expires_at timestamptz NOT NULL
);
ALTER TABLE public.farm_v2_talisman_protection ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.farm_v2_talisman_protection FROM PUBLIC,anon,authenticated,farm_v2_runtime;

ALTER TABLE public.farm_v2_task_event DROP CONSTRAINT farm_v2_task_event_source_check,
 ADD CONSTRAINT farm_v2_task_event_source_check CHECK(source IN('mutation','visit','talisman','talisman_harvest')),
 DROP CONSTRAINT farm_v2_task_event_event_type_check,
 ADD CONSTRAINT farm_v2_task_event_event_type_check CHECK(event_type IN('plant','harvest','trade','visit','borrow','feed','synthesize','assist','talisman'));

CREATE FUNCTION farm_v2_rewards.talisman_protection_active(p_user text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.farm_v2_talisman_protection p WHERE p.user_id=p_user AND p.expires_at>statement_timestamp())
$$;

CREATE FUNCTION farm_v2_rewards.consume_talisman(p_user text,p_request text,p_item text,p_land integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE at_time timestamptz; action_key text; expiry timestamptz;
BEGIN
 IF p_item IS NULL OR p_item NOT IN('farm_protection_1h','double_harvest','instant_harvest')
 OR p_request IS NULL OR p_request!~'^[A-Za-z0-9._:-]{1,120}$' THEN RAISE EXCEPTION 'INVALID_FARM_TALISMAN'; END IF;
 IF (p_item='farm_protection_1h' AND p_land IS NOT NULL) OR
    (p_item<>'farm_protection_1h' AND (p_land IS NULL OR p_land NOT BETWEEN 1 AND 6))
 THEN RAISE EXCEPTION 'INVALID_FARM_TALISMAN_LAND'; END IF;
 action_key:='TALISMAN:'||p_item||':'||COALESCE(p_land::text,'all');
 IF public.farm_v2_resolve_verified_wallet_owner(p_user) IS NULL THEN RAISE EXCEPTION 'UNVERIFIED_FARM_IDENTITY'; END IF;
 -- This operation is only a child of the authenticated Farm transaction.
 PERFORM 1 FROM public.farm_v2_mutation m
 WHERE m.user_id=p_user AND m.request_id=p_request AND m.action=action_key
 AND m.transaction_state='PENDING' AND m.response IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'FARM_TALISMAN_MUTATION_REQUIRED'; END IF;
 UPDATE public.farm_v2_consumable_balances
 SET quantity=quantity-1,updated_at=clock_timestamp()
 WHERE user_id=p_user AND item_id=p_item AND quantity>0;
 IF NOT FOUND THEN RAISE EXCEPTION 'FARM_TALISMAN_NO_STOCK'; END IF;
 at_time:=clock_timestamp();
 INSERT INTO public.farm_v2_consumable_ledger(user_id,item_id,quantity,source_type,source_key,created_at)
 VALUES(p_user,p_item,-1,'talisman_use',p_request,at_time);
 IF p_item='farm_protection_1h' THEN
   INSERT INTO public.farm_v2_talisman_protection(user_id,expires_at) VALUES(p_user,at_time+interval '1 hour')
   ON CONFLICT(user_id) DO UPDATE SET expires_at=greatest(public.farm_v2_talisman_protection.expires_at,at_time)+interval '1 hour'
   RETURNING expires_at INTO expiry;
 END IF;
 RETURN jsonb_build_object('protectionExpiresAt',expiry);
END $$;

CREATE FUNCTION public.farm_v2_talisman_completed_mutation() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE event_time timestamptz; item text;
BEGIN
 IF NEW.transaction_state<>'COMPLETED' OR NEW.action!~'^TALISMAN:(farm_protection_1h|instant_harvest|double_harvest):(all|[1-6])$'
 OR NEW.response->'successful' IS DISTINCT FROM 'true'::jsonb THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND OLD.transaction_state='COMPLETED' THEN RETURN NEW; END IF;
 item:=split_part(NEW.action,':',2);
 SELECT l.created_at INTO event_time FROM public.farm_v2_consumable_ledger l
 WHERE l.user_id=NEW.user_id AND l.item_id=item AND l.quantity=-1 AND l.source_type='talisman_use' AND l.source_key=NEW.request_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'FARM_TALISMAN_DEBIT_REQUIRED'; END IF;
 INSERT INTO public.farm_v2_task_event(user_id,source,event_id,event_type,occurred_at)
 VALUES(NEW.user_id,'talisman',NEW.request_id,'talisman',event_time) ON CONFLICT DO NOTHING;
 IF item<>'farm_protection_1h' AND NEW.response->>'creditedQuantity'~'^[1-9][0-9]*$' THEN
   INSERT INTO public.farm_v2_task_event(user_id,source,event_id,event_type,occurred_at)
   VALUES(NEW.user_id,'talisman_harvest',NEW.request_id,'harvest',event_time) ON CONFLICT DO NOTHING;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER farm_v2_talisman_completed AFTER INSERT OR UPDATE OF transaction_state ON public.farm_v2_mutation
 FOR EACH ROW EXECUTE FUNCTION public.farm_v2_talisman_completed_mutation();

CREATE OR REPLACE FUNCTION public.farm_v2_task_definitions()
RETURNS TABLE(period text,ord integer,task_id text,target integer,item text,quantity integer,available boolean)
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 VALUES ('daily',1,'plant',1,'coins',3,true),('daily',2,'harvest',1,'coins',3,true),
 ('daily',3,'trade',1,'coins',3,true),('daily',4,'all',3,'coins',6,true),
 ('weekly',1,'visit',10,'farm_protection_1h',8,true),('weekly',2,'borrow',5,'double_harvest',5,true),
 ('weekly',3,'feed',5,'instant_harvest',3,true),('weekly',4,'talisman',3,'random_yellow_pot',2,true),
 ('weekly',5,'synthesize',1,'spirit_sand',3,true),('weekly',6,'assist',10,'jade_marrow',1,true),
 ('weekly',7,'all',6,'coins',50,true)
$$;

REVOKE ALL ON FUNCTION farm_v2_rewards.talisman_protection_active(text), farm_v2_rewards.consume_talisman(text,text,text,integer),
 public.farm_v2_talisman_completed_mutation() FROM PUBLIC,anon,authenticated,farm_v2_runtime;
GRANT EXECUTE ON FUNCTION farm_v2_rewards.talisman_protection_active(text), farm_v2_rewards.consume_talisman(text,text,text,integer) TO farm_v2_runtime;
COMMIT;
