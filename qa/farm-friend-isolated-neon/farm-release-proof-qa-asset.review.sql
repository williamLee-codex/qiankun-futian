-- Isolated release proof only. Exact old asset_tx economic body; held gate is the new native release witness.
DO $install$
BEGIN
 IF NOT coalesce(public.farm_v2_friend_batch_candidate_native_target_v1(),false)
 OR current_setting('farm_v2.friend_release_qa_install',true) IS DISTINCT FROM 'reviewed-candidate'
 OR NOT EXISTS (SELECT FROM pg_roles WHERE rolname='farm_v2_qa_friend_runtime'
    AND NOT (rolcanlogin OR rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication))
 THEN RAISE EXCEPTION 'FARM_FRIEND_QA_ASSET_INSTALL_DENIED'; END IF;
 -- The existing deferred check reads the receipt at COMMIT and must run with
 -- the same table authority as the guarded writer, not the restricted login.
 IF NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=to_regprocedure('public.farm_v2_friend_batch_validate_candidate_commit_v1()') AND p.prosecdef) THEN RAISE EXCEPTION 'FARM_FRIEND_QA_EXISTING_COMMIT_GUARD_REQUIRED'; END IF;
 -- The old commit marker FK names the phg1 hold. Do not populate that old
 -- table. Reuse the exact deferred trigger function on the same-shaped
 -- private QA marker anchored to the genuine new signed hold.
 CREATE TABLE farm_v2_friend_candidate_journal_v1.release_commit_v1(
   operation_id uuid PRIMARY KEY REFERENCES farm_v2_friend_batch_release.verified_holds(operation),
   actor_id uuid NOT NULL,target_id uuid NOT NULL,child_key text NOT NULL,kind text NOT NULL,
   day_start bigint NOT NULL,expires_ms bigint NOT NULL,UNIQUE(actor_id,child_key)
 );
 ALTER TABLE farm_v2_friend_candidate_journal_v1.release_commit_v1 ENABLE ROW LEVEL SECURITY;
 REVOKE ALL ON farm_v2_friend_candidate_journal_v1.release_commit_v1 FROM PUBLIC,farm_v2_qa_friend_runtime,farm_v2_qa_friend_verifier;
 CREATE CONSTRAINT TRIGGER farm_v2_friend_release_qa_commit_guard
 AFTER INSERT ON farm_v2_friend_candidate_journal_v1.release_commit_v1 DEFERRABLE INITIALLY DEFERRED
 FOR EACH ROW EXECUTE FUNCTION public.farm_v2_friend_batch_validate_candidate_commit_v1();
 EXECUTE $ddl$
 CREATE FUNCTION farm_v2_friend_candidate_journal_v1.release_asset_tx(
   p_cap text,p_target uuid,p_day bigint,p_left uuid,p_right uuid,p_digest text,p_patch jsonb
 ) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $asset$
 DECLARE v farm_v2_friend_candidate_journal_v1.capabilities%ROWTYPE;
         s public.farm_v2_friend_batch_candidate_scope_v1%ROWTYPE;
         p public.farm_v2_friend_batch_pair_v1%ROWTYPE;
         h farm_v2_friend_batch_release.verified_holds%ROWTYPE;
         r pg_roles%ROWTYPE; a record; lk record; x jsonb; lands jsonb; out jsonb;
         debit integer; amount integer; owner_amount integer; remaining integer;
         land_keys integer[]:=ARRAY[]::integer[]; k text; ms bigint; until_ms bigint;
         prev jsonb; aw jsonb; ow jsonb; n integer; next_interaction jsonb; counter text; cooldown text; expected jsonb; deadline bigint;
 BEGIN
   IF NOT coalesce(farm_v2_friend_candidate_journal_v1.target_is_owner_fixture(),false)
     OR session_user<>'farm_v2_qa_friend_runtime' OR session_user=current_user
     OR current_setting('transaction_isolation')<>'read committed'
     OR p_cap IS NULL OR p_cap !~ '^[A-Za-z0-9_-]{43}$' OR p_target IS NULL OR p_left=p_right
     OR p_left IS NULL OR p_right IS NULL OR p_digest IS NULL OR p_digest !~ '^[a-f0-9]{64}$'
     OR p_day IS DISTINCT FROM public.farm_v2_friend_batch_candidate_day_v1(clock_timestamp())
   THEN RETURN NULL; END IF;
   SELECT * INTO STRICT r FROM pg_roles WHERE rolname=session_user;
   IF NOT r.rolcanlogin OR r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication
      OR EXISTS(SELECT FROM pg_auth_members m WHERE m.member=r.oid) THEN RETURN NULL; END IF;
   SELECT * INTO v FROM farm_v2_friend_candidate_journal_v1.capabilities c
   WHERE c.digest=sha256(convert_to(p_cap,'UTF8')) AND c.login_oid=r.oid AND NOT c.revoked FOR SHARE;
   IF NOT FOUND OR p_target=v.actor OR v.kind NOT IN ('ASSIST','BORROW') THEN RETURN NULL; END IF;
   SELECT * INTO s FROM public.farm_v2_friend_batch_candidate_scope_v1 WHERE marker=v.marker AND enabled FOR SHARE;
   IF NOT FOUND OR v.scope_digest IS DISTINCT FROM farm_v2_friend_candidate_journal_v1.scope_fingerprint(s) THEN RETURN NULL; END IF;
   PERFORM 1 FROM public.farm_v2_friend_batch_candidate_member_v1
    WHERE (marker,actor_id,target_id)=(v.marker,v.actor,p_target) AND enabled FOR SHARE;
   IF NOT FOUND THEN RETURN NULL; END IF;
   SELECT * INTO p FROM public.farm_v2_friend_batch_pair_v1
    WHERE (operation_id,target_operation_id,actor_id,target_id,parent_id,kind,day_start)=
          (p_left,p_right,v.actor,p_target,v.request_id,v.kind,p_day) FOR UPDATE;
   IF NOT FOUND THEN RETURN NULL; END IF;
   SELECT * INTO h FROM farm_v2_friend_batch_release.verified_holds WHERE operation=p_left FOR SHARE;
   IF NOT FOUND OR (h.target_operation,h.actor,h.target,h.parent,h.child_request,h.kind,h.day_start,h.held_digest)
       IS DISTINCT FROM (p_right,v.actor,p_target,v.request_id,p.request_id,v.kind,p_day,p_digest)
   OR NOT EXISTS(SELECT FROM farm_v2_friend_batch_release.pairs q WHERE
       (q.actor,q.target,q.parent,q.child_request,q.kind,q.day_start,q.operation,q.target_operation)
       =(v.actor,p_target,v.request_id,p.request_id,v.kind,p_day,p_left,p_right))
   OR NOT farm_v2_friend_batch_release.native_hold(p_left,p_right,v.actor,p_target,p.request_id,v.kind,p_day,p_digest)
   THEN RETURN NULL; END IF;
   until_ms:=least(s.valid_until_ms,v.expires_at_ms,h.expires_at_ms);
   ms:=floor(extract(epoch FROM clock_timestamp())*1000)::bigint;
   IF ms<v.issued_at_ms OR ms<h.verified_at_ms OR ms>=until_ms OR s.valid_until_ms-ms>1800000 THEN RETURN NULL; END IF;
   n:=0;
   FOR a IN SELECT id,user_id FROM public.farm_v2_authorization_attempt
      WHERE id IN(p_left,p_right) AND state='OPEN' AND core_settled_at IS NULL AND settled_at IS NULL
       AND action='FRIEND:'||v.kind AND request_id=p.request_id ORDER BY user_id FOR UPDATE LOOP
     IF a.user_id<>(CASE WHEN a.id=p_left THEN v.actor::text ELSE p_target::text END) THEN RETURN NULL; END IF;
     n:=n+1;
   END LOOP;
   IF n<>2 THEN RETURN NULL; END IF;
   PERFORM 1 FROM public.farm_v2_player_state WHERE user_id IN(v.actor::text,p_target::text) ORDER BY user_id FOR UPDATE;
   GET DIAGNOSTICS n=ROW_COUNT;
   IF n<>2 OR EXISTS(SELECT FROM public.farm_v2_mutation WHERE user_id IN(v.actor::text,p_target::text)
    AND transaction_state IN ('PENDING','WALLET_PENDING','WALLET_APPLIED','COMPENSATING')
    AND (user_id,request_id)<>(v.actor::text,p.request_id)
    AND (wallet_transaction ? 'assetPlan' OR (action LIKE 'WORKSHOP%' AND user_id=p_target::text)))
   THEN RETURN NULL; END IF;

   IF p_patch IS NULL THEN
     INSERT INTO public.farm_v2_mutation(user_id,request_id,action)
       VALUES(v.actor::text,p.request_id,'FRIEND:'||v.kind||':'||p_target::text||':AUTO') ON CONFLICT DO NOTHING;
     IF NOT FOUND THEN RETURN NULL; END IF;
     INSERT INTO farm_v2_friend_candidate_journal_v1.release_commit_v1
       VALUES(p_left,v.actor,p_target,p.request_id,v.kind,p_day,until_ms);
     SELECT coalesce(jsonb_agg(to_jsonb(g) ORDER BY g.land_id),'[]'::jsonb) INTO lands
       FROM (SELECT * FROM public.farm_v2_land WHERE user_id=p_target::text AND land_id BETWEEN 1 AND 5 ORDER BY land_id FOR UPDATE) g;
     RETURN jsonb_build_object('lands',lands,'farmers',(
       SELECT coalesce(jsonb_object_agg(f.user_id,jsonb_build_object('enabledByLand',f.farmer_state->'enabledByLand')),'{}'::jsonb)
       FROM public.farm_v2_player_state f JOIN public.farm_v2_friend_batch_candidate_member_v1 m
       ON f.user_id=m.target_id::text WHERE m.marker=v.marker AND m.actor_id=v.actor AND m.enabled
     ),'actor',(SELECT jsonb_build_object('warehouse',warehouse_state,'pets',pet_state)
       FROM public.farm_v2_player_state WHERE user_id=v.actor::text),
       'target',(SELECT jsonb_build_object('warehouse',warehouse_state,'pets',pet_state,'farmer',farmer_state,'entered',first_farm_entered_at)
       FROM public.farm_v2_player_state WHERE user_id=p_target::text));
   END IF;

   IF NOT EXISTS(SELECT FROM public.farm_v2_mutation m JOIN farm_v2_friend_candidate_journal_v1.release_commit_v1 c
      ON c.operation_id=p_left AND c.actor_id=v.actor AND c.child_key=p.request_id
     WHERE m.user_id=v.actor::text AND m.request_id=p.request_id AND m.transaction_state='PENDING' AND m.response IS NULL
       AND m.action='FRIEND:'||v.kind||':'||p_target::text||':AUTO'
       AND m.xmin::text=(pg_current_xact_id()::text::numeric % 4294967296)::text
       AND c.xmin::text=(pg_current_xact_id()::text::numeric % 4294967296)::text)
   THEN RETURN NULL; END IF;
   IF jsonb_typeof(p_patch) IS DISTINCT FROM 'object' OR p_patch-'lands'-'interaction'<>'{}'::jsonb
      OR jsonb_typeof(p_patch->'lands') IS DISTINCT FROM 'array'
      OR jsonb_typeof(p_patch->'interaction') IS DISTINCT FROM 'object'
      OR jsonb_array_length(p_patch->'lands')>(CASE WHEN v.kind='ASSIST' THEN 5 ELSE 2 END)
      OR length(p_patch::text)>131072
   THEN RAISE EXCEPTION 'FARM_FRIEND_QA_ASSET_PLAN_INVALID'; END IF;
   SELECT warehouse_state INTO aw FROM public.farm_v2_player_state WHERE user_id=v.actor::text;
   SELECT warehouse_state INTO ow FROM public.farm_v2_player_state WHERE user_id=p_target::text;
   FOR x IN SELECT value FROM jsonb_array_elements(p_patch->'lands') ORDER BY value->>'id' LOOP
     IF jsonb_typeof(x) IS DISTINCT FROM 'object' OR x-'id'-'version'-'remaining'-'credit'-'ownerCredit'<>'{}'::jsonb
       OR coalesce(x->>'id','')!~'^[1-5]$' OR coalesce(x->>'version','')!~'^[0-9]{1,16}$'
       OR coalesce(x->>'remaining','')!~'^[0-9]{1,8}$' OR coalesce(x->>'credit','')!~'^[0-9]{1,8}$'
       OR coalesce(x->>'ownerCredit','')!~'^[0-9]{1,8}$'
     THEN RAISE EXCEPTION 'FARM_FRIEND_QA_ASSET_PLAN_INVALID'; END IF;
     k:=x->>'id'; n:=k::int; remaining:=(x->>'remaining')::int;
     amount:=(x->>'credit')::int; owner_amount:=(x->>'ownerCredit')::int;
     SELECT land_id,planted_quantity INTO lk FROM public.farm_v2_land
      WHERE user_id=p_target::text AND land_id=n AND access_active AND lifecycle IN ('GROWING','MATURE')
       AND version=(x->>'version')::bigint AND matures_at<=clock_timestamp()-
       CASE WHEN v.kind='BORROW' THEN interval '1 hour' ELSE interval '0' END FOR UPDATE;
     IF NOT FOUND OR n=ANY(land_keys) OR amount<1 OR remaining>=lk.planted_quantity
       OR (v.kind='BORROW' AND (n=1 OR owner_amount<>0 OR amount::bigint>2::bigint*lk.planted_quantity))
       OR (v.kind='ASSIST' AND (remaining<>0 OR owner_amount<lk.planted_quantity))
     THEN RAISE EXCEPTION 'FARM_FRIEND_QA_ASSET_PLAN_INVALID'; END IF;
     debit:=lk.planted_quantity-remaining;
     UPDATE public.farm_v2_land SET planted_quantity=planted_quantity-debit,version=version+1,
       lifecycle=CASE WHEN v.kind='ASSIST' THEN 'EMPTY' ELSE lifecycle END,
       planted_at=CASE WHEN v.kind='ASSIST' THEN NULL ELSE planted_at END,
       matures_at=CASE WHEN v.kind='ASSIST' THEN NULL ELSE matures_at END
     WHERE user_id=p_target::text AND land_id=n;
     prev:=coalesce(aw->'crops','{}'::jsonb);
     aw:=jsonb_set(aw,'{crops}',prev || jsonb_build_object(k,coalesce((prev->>k)::int,0)+amount));
     IF v.kind='ASSIST' THEN
       prev:=coalesce(ow->'crops','{}'::jsonb);
       ow:=jsonb_set(ow,'{crops}',prev || jsonb_build_object(k,coalesce((prev->>k)::int,0)+owner_amount));
     END IF;
     land_keys:=array_append(land_keys,n);
   END LOOP;
   IF cardinality(land_keys)>0 THEN
     prev:=coalesce(aw->'workshop'->'friendInteractions',jsonb_build_object(
       'dayStart',p_day,'borrowSuccessCount',0,'assistSuccessCount',0,
       'borrowCooldownUntilByFriend','{}'::jsonb,'assistCooldownUntilByFriend','{}'::jsonb));
     IF prev->'dayStart' IS DISTINCT FROM to_jsonb(p_day) THEN
       prev:=prev || jsonb_build_object('dayStart',p_day,'borrowSuccessCount',0,'assistSuccessCount',0);
     END IF;
     next_interaction:=p_patch->'interaction';
     counter:=CASE WHEN v.kind='ASSIST' THEN 'assistSuccessCount' ELSE 'borrowSuccessCount' END;
     cooldown:=CASE WHEN v.kind='ASSIST' THEN 'assistCooldownUntilByFriend' ELSE 'borrowCooldownUntilByFriend' END;
     IF coalesce(next_interaction->cooldown->>p_target::text,'') !~ '^[0-9]{13}$'
       OR coalesce((prev->cooldown->>p_target::text)::bigint,0)>ms
     THEN RAISE EXCEPTION 'FARM_FRIEND_QA_ASSET_PLAN_INVALID'; END IF;
     deadline:=(next_interaction->cooldown->>p_target::text)::bigint;
     -- The native engine computes the 24-hour cooldown using its snapshot time.
     -- A durable permit lasts at most 120 seconds, independent of caller time.
     IF deadline-86400000 NOT BETWEEN v.issued_at_ms AND ms+1000 THEN
       RAISE EXCEPTION 'FARM_FRIEND_QA_ASSET_PLAN_INVALID'; END IF;
     expected:=prev || jsonb_build_object(counter,coalesce((prev->>counter)::int,0)+1,
       cooldown,coalesce(prev->cooldown,'{}'::jsonb) || jsonb_build_object(p_target::text,deadline));
     IF next_interaction IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FARM_FRIEND_QA_ASSET_PLAN_INVALID'; END IF;
     aw:=jsonb_set(aw,'{workshop}',coalesce(aw->'workshop','{}'::jsonb) ||
       jsonb_build_object('friendInteractions',next_interaction));
     UPDATE public.farm_v2_player_state SET warehouse_state=aw,updated_at=clock_timestamp() WHERE user_id=v.actor::text;
     IF v.kind='ASSIST' THEN
       UPDATE public.farm_v2_player_state SET warehouse_state=ow,updated_at=clock_timestamp() WHERE user_id=p_target::text;
     END IF;
   END IF;
   out:=jsonb_build_object('oneClick',true,'successful',cardinality(land_keys)>0,'landIds',to_jsonb(land_keys));
   UPDATE public.farm_v2_mutation SET response=out,transaction_state='COMPLETED',updated_at=clock_timestamp()
     WHERE user_id=v.actor::text AND request_id=p.request_id;
   UPDATE public.farm_v2_authorization_attempt SET state='SETTLED',settled_at=clock_timestamp() WHERE id IN(p_left,p_right);
   RETURN out;
 END $asset$;
 REVOKE ALL ON FUNCTION farm_v2_friend_candidate_journal_v1.release_asset_tx(text,uuid,bigint,uuid,uuid,text,jsonb) FROM PUBLIC;
 GRANT EXECUTE ON FUNCTION farm_v2_friend_candidate_journal_v1.release_asset_tx(text,uuid,bigint,uuid,uuid,text,jsonb) TO farm_v2_qa_friend_runtime;
 $ddl$;
END $install$;
