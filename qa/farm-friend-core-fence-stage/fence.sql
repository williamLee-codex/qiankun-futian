-- Disposable Core proof only. No production migration or public route.
BEGIN;
DO $guard$
BEGIN
  IF current_database() <> 'farm_core_friend_fence_stage' OR session_user <> 'postgres'
    OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
    OR current_setting('farm_v2.friend_core_fence_stage_install', true) IS DISTINCT FROM 'isolated'
  THEN RAISE EXCEPTION 'FARM_CORE_FRIEND_FENCE_STAGING_ONLY'; END IF;
  IF to_regprocedure('public.farm_v2_begin_friend_operation(uuid,uuid,uuid,uuid,text,text)') IS NULL
    OR to_regprocedure('public.farm_v2_end_friend_operation(uuid,uuid,uuid,uuid)') IS NULL
    OR to_regprocedure('public.farm_v2_identity_active(uuid)') IS NULL
  THEN RAISE EXCEPTION 'FARM_CORE_FRIEND_FENCE_BASELINE_REQUIRED'; END IF;
END $guard$;

CREATE ROLE farm_core_friend_fence_stage_writer NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
CREATE SCHEMA farm_core_friend_fence_stage;
REVOKE ALL ON SCHEMA farm_core_friend_fence_stage FROM PUBLIC;
CREATE TABLE farm_core_friend_fence_stage.claims (
  operation_id uuid PRIMARY KEY REFERENCES public.farm_v2_friend_operations(id),
  parent_id uuid NOT NULL, day_start bigint NOT NULL,
  member_threshold int NOT NULL CHECK (member_threshold IN (30,50))
);
CREATE TABLE farm_core_friend_fence_stage.witnesses (
  operation_id uuid NOT NULL REFERENCES farm_core_friend_fence_stage.claims(operation_id),
  actor_id uuid NOT NULL, member_id uuid NOT NULL CHECK (actor_id<>member_id),
  PRIMARY KEY(operation_id,member_id)
);
CREATE INDEX stage_friend_witness_identity ON farm_core_friend_fence_stage.witnesses(member_id,operation_id);
CREATE INDEX stage_friend_witness_edge ON farm_core_friend_fence_stage.witnesses(actor_id,member_id,operation_id);
REVOKE ALL ON ALL TABLES IN SCHEMA farm_core_friend_fence_stage FROM PUBLIC, farm_core_friend_fence_stage_writer;
ALTER TABLE farm_core_friend_fence_stage.claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_core_friend_fence_stage.witnesses ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION farm_core_friend_fence_stage.lock_if_free(key text) RETURNS void
LANGUAGE plpgsql SET search_path='' AS $body$
BEGIN
  -- Refuse repeatable snapshots: a writer must see the witness installed by the
  -- transaction that just released this advisory lock. Multi-row writes never wait
  -- for our additional keys, and ordinary original actions keep their own checks.
  IF current_setting('transaction_isolation') <> 'read committed'
    OR NOT pg_try_advisory_xact_lock(hashtextextended(key,0))
  THEN RAISE EXCEPTION 'FARM_BATCH_MEMBERSHIP_BUSY' USING ERRCODE='55P03'; END IF;
END $body$;

CREATE FUNCTION farm_core_friend_fence_stage.begin_child(
  actor uuid, target uuid, operation uuid, target_operation uuid,
  child_request text, kind text, parent uuid, day_start bigint
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $body$
DECLARE
  minimum int;
  chosen uuid[];
  v_id uuid;
  core_day bigint;
  prior farm_core_friend_fence_stage.claims%ROWTYPE;
  result jsonb;
BEGIN
  IF current_database() <> 'farm_core_friend_fence_stage'
    OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
  THEN RAISE EXCEPTION 'FARM_CORE_FRIEND_FENCE_STAGING_ONLY'; END IF;
  IF actor IS NULL OR target IS NULL OR actor=target OR operation IS NULL OR target_operation IS NULL
    OR operation=target_operation OR parent IS NULL OR day_start IS NULL
    OR kind IS NULL OR kind NOT IN ('ASSIST','BORROW')
  THEN RAISE EXCEPTION 'INVALID_FRIEND_REQUEST'; END IF;
  core_day := (extract(epoch FROM (date_trunc('day',(statement_timestamp() AT TIME ZONE 'UTC')
                      + interval '3 hours')-interval '3 hours') AT TIME ZONE 'UTC')*1000)::bigint;
  IF core_day <> day_start THEN RAISE EXCEPTION 'BORROW_ALL_FARM_DAY_ROLLED'; END IF;
  IF child_request IS NULL OR child_request !~ (
    '^farm-'||lower(kind)||'-all:'||day_start::text||':[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
  ) THEN RAISE EXCEPTION 'INVALID_FRIEND_REQUEST'; END IF;
  IF current_setting('transaction_isolation') <> 'read committed'
  THEN RAISE EXCEPTION 'FARM_BATCH_MEMBERSHIP_BUSY' USING ERRCODE='55P03'; END IF;
  minimum := CASE WHEN kind='ASSIST' THEN 30 ELSE 50 END;

  SELECT * INTO prior FROM farm_core_friend_fence_stage.claims c WHERE c.operation_id=operation;
  IF FOUND THEN
    IF prior.parent_id<>parent OR prior.day_start<>day_start OR prior.member_threshold<>minimum
    THEN RAISE EXCEPTION 'FARM_AUTHORIZATION_CONFLICT'; END IF;
    SELECT array_agg(w.member_id ORDER BY w.member_id) INTO chosen
      FROM farm_core_friend_fence_stage.witnesses w WHERE w.operation_id=operation AND w.actor_id=actor;
  ELSE
    -- Exactly K witnesses, including the authorized target. Other removals
    -- can still commit while the active count remains at least K.
    SELECT array_agg(pick.member ORDER BY pick.member) INTO chosen FROM (
      SELECT sorted.member FROM (
        SELECT DISTINCT CASE WHEN rel.user_a_id=actor THEN rel.user_b_id ELSE rel.user_a_id END AS member
        FROM public.platform_friendships rel WHERE actor IN (rel.user_a_id,rel.user_b_id) AND rel.status='active'
      ) sorted WHERE public.farm_v2_identity_active(sorted.member)
      ORDER BY (sorted.member=target) DESC,sorted.member LIMIT minimum
    ) pick;
  END IF;
  IF COALESCE(cardinality(chosen),0)<>minimum THEN RAISE EXCEPTION 'FRIEND_BATCH_LOCKED'; END IF;
  IF NOT target=ANY(chosen) THEN RAISE EXCEPTION 'MUTUAL_FRIEND_REQUIRED'; END IF;
  -- Same two-phase order as 0131 BEGIN: canonical relationship keys, then
  -- ordered paid-identity keys. Both graph and identity writers use these keys.
  FOR v_id IN SELECT u FROM unnest(chosen) u ORDER BY least(actor,u), greatest(actor,u) LOOP
    PERFORM farm_core_friend_fence_stage.lock_if_free('farm-v2-friend:'||least(actor,v_id)::text||':'||greatest(actor,v_id)::text);
  END LOOP;
  FOR v_id IN SELECT u FROM unnest(chosen||actor) u ORDER BY u LOOP
    PERFORM farm_core_friend_fence_stage.lock_if_free('farm-v2-paid:'||v_id::text);
  END LOOP;
  -- Recheck the exact witnesses after obtaining locks; no count read alone
  -- or user-supplied count may stand in for active relationships and identities.
  IF NOT public.farm_v2_identity_active(actor) OR EXISTS (
    SELECT FROM unnest(chosen) m WHERE NOT public.farm_v2_identity_active(m)
      OR NOT EXISTS(SELECT FROM public.platform_friendships f WHERE f.user_a_id=least(actor,m)
           AND f.user_b_id=greatest(actor,m) AND f.status='active')
  ) THEN RAISE EXCEPTION 'FRIEND_BATCH_LOCKED'; END IF;

  IF EXISTS (SELECT FROM farm_core_friend_fence_stage.claims c JOIN public.farm_v2_friend_operations f
      ON f.id=c.operation_id WHERE f.actor_id=actor AND f.state='OPEN' AND f.id<>operation)
  THEN RAISE EXCEPTION 'FARM_BATCH_MEMBERSHIP_BUSY' USING ERRCODE='55P03'; END IF;
  result:=public.farm_v2_begin_friend_operation(actor,target,operation,target_operation,child_request,kind);
  INSERT INTO farm_core_friend_fence_stage.claims VALUES(operation,parent,day_start,minimum) ON CONFLICT DO NOTHING;
  IF NOT EXISTS(SELECT FROM farm_core_friend_fence_stage.claims c WHERE c.operation_id=operation
      AND c.parent_id=parent AND c.day_start=begin_child.day_start AND c.member_threshold=minimum)
  THEN RAISE EXCEPTION 'FARM_AUTHORIZATION_CONFLICT'; END IF;
  INSERT INTO farm_core_friend_fence_stage.witnesses SELECT operation,actor,u FROM unnest(chosen) u ON CONFLICT DO NOTHING;
  IF (SELECT count(*) FROM farm_core_friend_fence_stage.witnesses w WHERE w.operation_id=operation)<>minimum
  THEN RAISE EXCEPTION 'FARM_AUTHORIZATION_CONFLICT'; END IF;
  RETURN result || jsonb_build_object('membership', jsonb_build_object(
    'kind',kind,'parentId',parent,'dayStart',day_start,'required',minimum,'held',true));
END $body$;

CREATE FUNCTION farm_core_friend_fence_stage.check_edge() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $body$
BEGIN
  IF OLD.status='active' AND
      (TG_OP='DELETE' OR NEW.status IS DISTINCT FROM OLD.status OR
       NEW.user_a_id IS DISTINCT FROM OLD.user_a_id OR NEW.user_b_id IS DISTINCT FROM OLD.user_b_id) THEN
    PERFORM farm_core_friend_fence_stage.lock_if_free('farm-v2-friend:'||OLD.user_a_id::text||':'||OLD.user_b_id::text);
    IF EXISTS (SELECT FROM farm_core_friend_fence_stage.witnesses w JOIN public.farm_v2_friend_operations f
       ON f.id=w.operation_id AND f.state='OPEN'
       WHERE (w.actor_id=OLD.user_a_id AND w.member_id=OLD.user_b_id)
          OR (w.actor_id=OLD.user_b_id AND w.member_id=OLD.user_a_id))
    THEN RAISE EXCEPTION 'FARM_BATCH_MEMBERSHIP_BUSY' USING ERRCODE='55P03'; END IF;
  END IF;
  RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END $body$;

CREATE FUNCTION farm_core_friend_fence_stage.check_identity() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $body$
DECLARE member uuid;
BEGIN
  IF TG_TABLE_SCHEMA='auth' THEN
    member:=OLD.id;
    IF TG_OP='UPDATE' AND NEW.id=OLD.id AND NEW.deleted_at IS NULL
       AND (NEW.banned_until IS NULL OR NEW.banned_until<=statement_timestamp()) THEN RETURN NEW; END IF;
  ELSE
    member:=CASE WHEN TG_OP='INSERT' THEN NEW.auth_user_id ELSE OLD.auth_user_id END;
    IF TG_OP<>'DELETE' AND NEW.status='active' AND NEW.deleted_at IS NULL THEN RETURN NEW; END IF;
  END IF;
  PERFORM farm_core_friend_fence_stage.lock_if_free('farm-v2-paid:'||member::text);
  IF EXISTS (SELECT FROM farm_core_friend_fence_stage.witnesses w JOIN public.farm_v2_friend_operations f
       ON f.id=w.operation_id AND f.state='OPEN' WHERE w.member_id=member)
  THEN RAISE EXCEPTION 'FARM_BATCH_MEMBERSHIP_BUSY' USING ERRCODE='55P03'; END IF;
  RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END $body$;
CREATE TRIGGER aa_farm_friend_batch_stage_edge BEFORE UPDATE OR DELETE ON public.platform_friendships
  FOR EACH ROW EXECUTE FUNCTION farm_core_friend_fence_stage.check_edge();
CREATE TRIGGER aa_farm_friend_batch_stage_auth BEFORE UPDATE OF id,banned_until,deleted_at OR DELETE ON auth.users
  FOR EACH ROW EXECUTE FUNCTION farm_core_friend_fence_stage.check_identity();
CREATE TRIGGER aa_farm_friend_batch_stage_core BEFORE INSERT OR UPDATE OF status,deleted_at OR DELETE ON core.users
  FOR EACH ROW EXECUTE FUNCTION farm_core_friend_fence_stage.check_identity();

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA farm_core_friend_fence_stage FROM PUBLIC;
GRANT USAGE ON SCHEMA farm_core_friend_fence_stage TO farm_core_friend_fence_stage_writer;
GRANT EXECUTE ON FUNCTION farm_core_friend_fence_stage.begin_child(uuid,uuid,uuid,uuid,text,text,uuid,bigint)
  TO farm_core_friend_fence_stage_writer;
COMMIT;
