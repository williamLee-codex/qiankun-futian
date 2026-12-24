-- Candidate only. User approval required before any production database change.
BEGIN;
SELECT pg_advisory_xact_lock(1712211002,17408);
DO $guard$ BEGIN
 IF md5(pg_get_functiondef('public.farm_v2_friend_capacity(uuid)'::regprocedure)) IS DISTINCT FROM '394b574661c81e2eaecf45e360b008ae'
 OR md5(pg_get_functiondef('public.farm_v2_assert_friend_capacity(uuid,uuid)'::regprocedure)) IS DISTINCT FROM '9e6116461c325b420ca23ab25b6a298f'
 THEN RAISE EXCEPTION 'FRIEND_CAPACITY_BASELINE_CHANGED'; END IF;
END $guard$;
CREATE OR REPLACE FUNCTION public.farm_v2_friend_capacity(p_user_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE w jsonb; p jsonb; s integer; g integer; bonus integer:=0; seen integer[]:='{}';
BEGIN
 IF p_user_id IS NULL OR NOT public.farm_v2_identity_active(p_user_id) THEN RAISE EXCEPTION 'FRIEND_NOT_ALLOWED'; END IF;
 SELECT warehouse_state INTO w FROM public.farm_v2_player_state WHERE user_id=p_user_id::text FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'FRIEND_CAPACITY_SOURCE_UNAVAILABLE'; END IF;
 FOR p IN SELECT value FROM jsonb_array_elements(coalesce(w#>'{workshop,pots}','[]'::jsonb)) LOOP
  IF p->'displayed'='true'::jsonb THEN
   s:=(p->>'species')::integer; g:=array_position(ARRAY['黃','玄','地','天','仙','神'],p->>'grade');
   IF s IS NULL OR s NOT BETWEEN 1 AND 6 OR g IS NULL OR s=ANY(seen) THEN RAISE EXCEPTION 'FRIEND_CAPACITY_SOURCE_UNAVAILABLE'; END IF;
   seen:=array_append(seen,s);
   IF s=3 THEN bonus:=(ARRAY[5,10,15,20,30,50])[g]; END IF;
  END IF;
 END LOOP;
 RETURN 30+bonus;
END;$function$
;
DO $verify$ BEGIN IF md5(pg_get_functiondef('public.farm_v2_friend_capacity(uuid)'::regprocedure)) IS DISTINCT FROM 'd33df0d51ae7cb19434c58f1853510ef' THEN RAISE EXCEPTION 'FRIEND_CAPACITY_ATTESTATION_MISMATCH'; END IF; END $verify$;
COMMIT;
