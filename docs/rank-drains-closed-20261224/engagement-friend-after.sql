CREATE OR REPLACE FUNCTION farm_v2_rank.engagement_friend_mutation()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE a uuid; t uuid; k text; at_time timestamptz; selector text;
BEGIN
 IF NEW.transaction_state<>'COMPLETED' OR NEW.response->'successful' IS DISTINCT FROM 'true'::jsonb
  OR NEW.action !~ '^FRIEND:(BORROW|ASSIST):[a-f0-9-]{36}:([2-5]|AUTO)$' THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND OLD.transaction_state='COMPLETED' THEN RETURN NEW; END IF;
 IF NOT (SELECT social_enabled FROM farm_v2_rank.engagement_control) THEN RETURN NEW; END IF;
 BEGIN a:=NEW.user_id::uuid; t:=split_part(NEW.action,':',3)::uuid;
 EXCEPTION WHEN invalid_text_representation THEN RETURN NEW; END;
 k:=lower(split_part(NEW.action,':',2)); at_time:=clock_timestamp();
 selector:=split_part(NEW.action,':',4);
 IF selector='AUTO' THEN
   -- Production one-click children use the exact held receipt. No preview flags,
   -- client fields, test friendScore, or extra land-based points are accepted.
   IF NEW.request_id !~ ('^farm-'||k||'-all:')
      OR NEW.response->'oneClick' IS DISTINCT FROM 'true'::jsonb
      OR jsonb_typeof(NEW.response->'landIds') IS DISTINCT FROM 'array'
   THEN RETURN NEW; END IF;
   IF jsonb_array_length(NEW.response->'landIds')=0 THEN RETURN NEW; END IF;
   IF NOT EXISTS (
       SELECT FROM farm_v2_friend_batch_release.verified_holds h
       WHERE h.actor=a AND h.target=t AND h.child_request=NEW.request_id
         AND h.kind=upper(k)
         AND h.day_start=((floor(extract(epoch FROM at_time)*1000)::bigint+10800000)/86400000)*86400000-10800000
         AND floor(extract(epoch FROM at_time)*1000)::bigint>=h.verified_at_ms
         AND floor(extract(epoch FROM at_time)*1000)::bigint<h.expires_at_ms
   ) THEN RETURN NEW; END IF;
   -- Existing DEFERRABLE constraint trigger validates both operation permits.
   -- A failed/rolled-back native receipt rolls back these queued events as well.
 END IF;
 PERFORM farm_v2_rank.queue_engagement(a,k,NULL,at_time,t);
 PERFORM farm_v2_rank.queue_engagement(t,'active',NULL,at_time,a);
 RETURN NEW;
END $function$;