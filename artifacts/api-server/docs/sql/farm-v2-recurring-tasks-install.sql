BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';

CREATE TABLE public.farm_v2_task_event (
 user_id text NOT NULL REFERENCES public.farm_v2_player_state(user_id),
 source text NOT NULL CHECK(source IN('mutation','visit')),
 event_id text NOT NULL,
 event_type text NOT NULL CHECK(event_type IN('plant','harvest','trade','visit','borrow','feed','synthesize','assist')),
 occurred_at timestamptz NOT NULL,
 PRIMARY KEY(user_id,source,event_id)
);
CREATE INDEX farm_v2_task_event_period_idx ON public.farm_v2_task_event(user_id,event_type,occurred_at);
CREATE TABLE public.farm_v2_task_claim (
 user_id text NOT NULL REFERENCES public.farm_v2_player_state(user_id),
 period text NOT NULL CHECK(period IN('daily','weekly')),
 period_key date NOT NULL,
 task_id text NOT NULL,
 reward jsonb NOT NULL,
 claimed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(user_id,period,period_key,task_id)
);
ALTER TABLE public.farm_v2_task_event ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.farm_v2_task_claim ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.farm_v2_task_event,public.farm_v2_task_claim FROM PUBLIC,anon,authenticated,farm_v2_runtime;

CREATE FUNCTION public.farm_v2_task_period(p_period text,p_now timestamptz) RETURNS date
LANGUAGE sql IMMUTABLE STRICT SET search_path='' AS $$
 SELECT CASE p_period
 WHEN 'daily' THEN (p_now AT TIME ZONE 'Asia/Taipei'-interval '5 hours')::date
 WHEN 'weekly' THEN date_trunc('week',p_now AT TIME ZONE 'Asia/Taipei'-interval '5 hours')::date END
$$;
CREATE FUNCTION public.farm_v2_task_definitions()
RETURNS TABLE(period text,ord integer,task_id text,target integer,item text,quantity integer,available boolean)
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 VALUES ('daily',1,'plant',1,'coins',3,true),('daily',2,'harvest',1,'coins',3,true),
 ('daily',3,'trade',1,'coins',3,true),('daily',4,'all',3,'coins',6,true),
 ('weekly',1,'visit',10,'farm_protection_1h',8,true),('weekly',2,'borrow',5,'double_harvest',5,true),
 ('weekly',3,'feed',5,'instant_harvest',3,true),('weekly',4,'talisman',3,'random_yellow_pot',2,false),
 ('weekly',5,'synthesize',1,'spirit_sand',3,true),('weekly',6,'assist',10,'jade_marrow',1,true),
 ('weekly',7,'all',6,'coins',50,true)
$$;

CREATE FUNCTION public.farm_v2_task_completed_mutation() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE e text; cmd jsonb;
BEGIN
 IF NEW.transaction_state<>'COMPLETED' OR jsonb_typeof(NEW.response) IS DISTINCT FROM 'object' THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND OLD.transaction_state='COMPLETED' THEN RETURN NEW; END IF;
 -- Late recovery stays in the operation's original period rather than leaking into the new period.
 IF NEW.action~'^SOW:[1-6]$' AND NEW.response#>>'{land,plantedQuantity}'~'^[1-9][0-9]*$' THEN e:='plant';
 ELSIF NEW.action~'^HARVEST:[1-6]$' AND NEW.response->>'creditedQuantity'~'^[1-9][0-9]*$' THEN e:='harvest';
 ELSIF NEW.action~'^crop-exchange:[1-6]:[0-9]+$' AND NEW.response->>'cropsConsumed'~'^[1-9][0-9]*$' THEN e:='trade';
 ELSIF NEW.response->'successful'='true'::jsonb AND NEW.action~'^FRIEND:(BORROW|ASSIST):[^:]+:[2-5]$' THEN
   e:=CASE split_part(NEW.action,':',2) WHEN 'BORROW' THEN 'borrow' ELSE 'assist' END;
 ELSIF left(NEW.action,9)='WORKSHOP:' THEN
   BEGIN cmd:=substring(NEW.action FROM 10)::jsonb; EXCEPTION WHEN invalid_text_representation THEN RETURN NEW; END;
   e:=CASE cmd->>'kind' WHEN 'feedPet' THEN 'feed' WHEN 'synthesize' THEN 'synthesize' END;
 END IF;
 IF e IS NOT NULL THEN
   INSERT INTO public.farm_v2_task_event(user_id,source,event_id,event_type,occurred_at)
   VALUES (NEW.user_id,'mutation',NEW.request_id,e,NEW.created_at) ON CONFLICT DO NOTHING;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER farm_v2_task_completed AFTER INSERT OR UPDATE OF transaction_state ON public.farm_v2_mutation
 FOR EACH ROW EXECUTE FUNCTION public.farm_v2_task_completed_mutation();

-- Only the existing successful authenticated Farm friend-route calls this function.
CREATE FUNCTION farm_v2_rewards.recurring_task_visit(p_user text,p_friend text,p_visit uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF p_visit IS NULL OR p_friend=p_user OR public.farm_v2_resolve_verified_wallet_owner(p_user) IS NULL
 OR NOT EXISTS(SELECT 1 FROM public.platform_friendships f
 JOIN public.farm_v2_player_state p ON p.user_id=p_friend
 WHERE f.status='active' AND f.blocked_by_user_id IS NULL
 AND ((f.user_a_id::text=p_user AND f.user_b_id::text=p_friend) OR (f.user_b_id::text=p_user AND f.user_a_id::text=p_friend))
 AND public.farm_v2_resolve_verified_wallet_owner(p_friend) IS NOT NULL) THEN RETURN false; END IF;
 INSERT INTO public.farm_v2_task_event(user_id,source,event_id,event_type,occurred_at)
 VALUES(p_user,'visit',p_visit::text,'visit',clock_timestamp()) ON CONFLICT DO NOTHING;
 RETURN FOUND;
END $$;

CREATE FUNCTION public.farm_v2_task_rows(p_user text,p_period text,p_key date)
RETURNS TABLE(ord integer,task_id text,target integer,progress integer,item text,quantity integer,available boolean,complete boolean,claimed boolean)
LANGUAGE sql STABLE SET search_path='' AS $$
 WITH base AS (
 SELECT d.*,CASE WHEN d.available THEN (SELECT count(*)::integer FROM (
    SELECT 1 FROM public.farm_v2_task_event e
    WHERE e.user_id=p_user AND e.event_type=d.task_id
    AND e.occurred_at >= (p_key+time '05:00') AT TIME ZONE 'Asia/Taipei'
    AND e.occurred_at < (p_key+CASE p_period WHEN 'daily' THEN 1 ELSE 7 END+time '05:00') AT TIME ZONE 'Asia/Taipei'
    LIMIT d.target) matches) ELSE 0 END AS progress
 FROM public.farm_v2_task_definitions() d WHERE d.period=p_period AND d.task_id<>'all'
 ), rows AS (
 SELECT b.ord,b.task_id,b.target,b.progress,b.item,b.quantity,b.available FROM base b
 UNION ALL
 SELECT d.ord,d.task_id,d.target,(SELECT count(*)::integer FROM base b WHERE b.progress>=b.target),
 d.item,d.quantity,NOT EXISTS(SELECT 1 FROM base b WHERE NOT b.available)
 FROM public.farm_v2_task_definitions() d WHERE d.period=p_period AND d.task_id='all'
 )
 SELECT r.*,r.progress>=r.target,c.task_id IS NOT NULL FROM rows r
 LEFT JOIN public.farm_v2_task_claim c ON c.user_id=p_user AND c.period=p_period AND c.period_key=p_key AND c.task_id=r.task_id
 ORDER BY r.ord
$$;

CREATE FUNCTION public.farm_v2_task_snapshot(p_user text,p_now timestamptz,p_status text) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 WITH cycle AS (
 SELECT period,public.farm_v2_task_period(period,p_now) key FROM (VALUES('daily'),('weekly')) t(period)
 ), summary AS (
 SELECT period,key,jsonb_agg(jsonb_build_object('id',task_id,'target',target,'progress',progress,
 'reward',jsonb_build_object('item',item,'quantity',quantity),'available',available,'complete',complete,'claimed',claimed,
 'eligible',available AND complete AND NOT claimed) ORDER BY ord) tasks,bool_or(available AND complete AND NOT claimed) pending
 FROM cycle CROSS JOIN LATERAL public.farm_v2_task_rows(p_user,period,key) GROUP BY period,key
 )
 SELECT jsonb_build_object('status',p_status,'dailyKey',d.key,'weeklyKey',w.key,'daily',d.tasks,'weekly',w.tasks,
 'hasUnclaimed',d.pending OR w.pending) FROM summary d CROSS JOIN summary w WHERE d.period='daily' AND w.period='weekly'
$$;

CREATE FUNCTION farm_v2_rewards.recurring_tasks(p_user text,p_period text DEFAULT NULL,p_task text DEFAULT NULL,p_expected date DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE player public.farm_v2_player_state%ROWTYPE; owner_id uuid; at_time timestamptz:=clock_timestamp();
 period_key date; task record; result jsonb; source_key text; receipt jsonb;
 w jsonb; workshop jsonb; material text; amount integer; pots jsonb; i integer;
BEGIN
 owner_id:=public.farm_v2_resolve_verified_wallet_owner(p_user);
 IF owner_id IS NULL THEN RETURN jsonb_build_object('status','unverified_identity'); END IF;
 IF p_period IS NULL AND p_task IS NULL AND p_expected IS NULL THEN
  IF NOT EXISTS(SELECT 1 FROM public.farm_v2_player_state WHERE user_id=p_user) THEN
    RETURN jsonb_build_object('status','not_initialized');
  END IF;
  RETURN public.farm_v2_task_snapshot(p_user,at_time,'ready');
 END IF;
 IF p_period IS NULL OR p_period NOT IN('daily','weekly') OR p_task IS NULL OR p_expected IS NULL THEN
  RETURN jsonb_build_object('status','invalid_claim');
 END IF;
 SELECT * INTO player FROM public.farm_v2_player_state WHERE user_id=p_user FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','not_initialized'); END IF;
 -- Locking first prevents a request queued across a reset from claiming the wrong period.
 at_time:=clock_timestamp();
 period_key:=public.farm_v2_task_period(p_period,at_time);
 IF period_key<>p_expected THEN RETURN public.farm_v2_task_snapshot(p_user,at_time,'period_changed'); END IF;
 SELECT * INTO task FROM public.farm_v2_task_rows(p_user,p_period,period_key) t WHERE t.task_id=p_task;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','invalid_claim'); END IF;
 IF task.claimed THEN RETURN public.farm_v2_task_snapshot(p_user,at_time,'already_claimed'); END IF;
 IF NOT task.available OR NOT task.complete THEN RETURN public.farm_v2_task_snapshot(p_user,at_time,'locked'); END IF;
 source_key:=p_period||':'||period_key::text||':'||p_task;
 receipt:=jsonb_build_object('item',task.item,'quantity',task.quantity);
 IF task.item='coins' THEN
   result:=public.core_wallet_apply_transaction(owner_id,task.quantity,'coin','credit',
     'farm-v2:task:'||p_user||':'||source_key,'farm_v2_task_reward',source_key,'farm_v2_task_reward',NULL);
   IF COALESCE(result->>'result_status','') NOT IN('created','duplicate') OR NULLIF(result#>>'{transaction,id}','') IS NULL THEN
     RAISE EXCEPTION 'FARM_TASK_WALLET_CREDIT_FAILED';
   END IF;
   receipt:=receipt||jsonb_build_object('transaction',result#>>'{transaction,id}');
 ELSIF task.item IN('farm_protection_1h','double_harvest','instant_harvest') THEN
   INSERT INTO public.farm_v2_consumable_balances(user_id,item_id,quantity)
   VALUES(p_user,task.item,task.quantity)
   ON CONFLICT(user_id,item_id) DO UPDATE SET quantity=public.farm_v2_consumable_balances.quantity+excluded.quantity,updated_at=at_time
   WHERE public.farm_v2_consumable_balances.quantity<=2147483647-excluded.quantity;
   IF NOT FOUND THEN RETURN public.farm_v2_task_snapshot(p_user,at_time,'inventory_overflow'); END IF;
   INSERT INTO public.farm_v2_consumable_ledger(user_id,item_id,quantity,source_type,source_key)
   VALUES(p_user,task.item,task.quantity,'farm_v2_task_reward',source_key);
 ELSE
   IF EXISTS(SELECT 1 FROM public.farm_v2_mutation m WHERE m.user_id=p_user
    AND m.transaction_state IN('PENDING','WALLET_PENDING','WALLET_APPLIED','COMPENSATING')
    AND m.wallet_transaction->'assetPlan' IS NOT NULL) THEN
    RETURN public.farm_v2_task_snapshot(p_user,at_time,'recovery_required');
   END IF;
   w:=player.warehouse_state;
   workshop:=COALESCE(w->'workshop','{"pots":[],"decor":[],"potGallery":{},"decorGallery":{},"materials":{"蘊靈砂":0,"九霄玉髓":0}}');
   IF jsonb_typeof(w) IS DISTINCT FROM 'object' OR jsonb_typeof(workshop->'pots') IS DISTINCT FROM 'array'
    OR jsonb_typeof(workshop->'materials') IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'FARM_TASK_INVALID_WORKSHOP'; END IF;
   IF task.item IN('spirit_sand','jade_marrow') THEN
     material:=CASE task.item WHEN 'spirit_sand' THEN '蘊靈砂' ELSE '九霄玉髓' END;
     IF COALESCE(workshop#>>ARRAY['materials',material],'') !~ '^[0-9]{1,10}$'
       OR (workshop#>>ARRAY['materials',material])::bigint>2147483647-task.quantity THEN
       RETURN public.farm_v2_task_snapshot(p_user,at_time,'inventory_overflow');
     END IF;
     amount:=(workshop#>>ARRAY['materials',material])::integer+task.quantity;
     workshop:=jsonb_set(workshop,ARRAY['materials',material],to_jsonb(amount));
   ELSIF task.item='random_yellow_pot' THEN
     pots:='[]';
     FOR i IN 1..task.quantity LOOP
       pots:=pots||jsonb_build_array(jsonb_build_object('id',gen_random_uuid(),'species',1+floor(random()*6)::integer,
       'grade','黃','displayed',false,'acquiredAt',floor(extract(epoch FROM at_time)*1000)::bigint));
     END LOOP;
     workshop:=jsonb_set(workshop,'{pots}',(workshop->'pots')||pots);
     receipt:=receipt||jsonb_build_object('pots',pots);
   ELSE RAISE EXCEPTION 'FARM_TASK_UNKNOWN_REWARD'; END IF;
   UPDATE public.farm_v2_player_state SET warehouse_state=jsonb_set(w,'{workshop}',workshop),updated_at=at_time WHERE user_id=p_user;
 END IF;
 INSERT INTO public.farm_v2_task_claim(user_id,period,period_key,task_id,reward)
 VALUES(p_user,p_period,period_key,p_task,receipt);
 RETURN public.farm_v2_task_snapshot(p_user,at_time,'claimed');
END $$;

REVOKE ALL ON FUNCTION public.farm_v2_task_period(text,timestamptz),public.farm_v2_task_definitions(),
 public.farm_v2_task_completed_mutation(),public.farm_v2_task_rows(text,text,date),public.farm_v2_task_snapshot(text,timestamptz,text),
 farm_v2_rewards.recurring_tasks(text,text,text,date),farm_v2_rewards.recurring_task_visit(text,text,uuid)
 FROM PUBLIC,anon,authenticated,farm_v2_runtime;
GRANT EXECUTE ON FUNCTION farm_v2_rewards.recurring_tasks(text,text,text,date),farm_v2_rewards.recurring_task_visit(text,text,uuid) TO farm_v2_runtime;
COMMIT;
