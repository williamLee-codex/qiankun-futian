CREATE OR REPLACE FUNCTION public.farm_v2_assert_friend_capacity(p_a uuid, p_b uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE u uuid; cap integer; n integer;
BEGIN
 IF NOT public.farm_v2_identity_active(p_a) OR NOT public.farm_v2_identity_active(p_b) THEN RAISE EXCEPTION 'FRIEND_NOT_ALLOWED'; END IF;
 FOR u IN SELECT x FROM unnest(ARRAY[p_a,p_b]) x ORDER BY x LOOP
  cap:=public.farm_v2_friend_capacity(u);
  SELECT count(*) INTO n FROM public.platform_friendships WHERE status='active' AND u IN(user_a_id,user_b_id);
  IF n>=cap THEN RAISE EXCEPTION 'FRIEND_CAPACITY_FULL'; END IF;
 END LOOP;
END;$function$
;