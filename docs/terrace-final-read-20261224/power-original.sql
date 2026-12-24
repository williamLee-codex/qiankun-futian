CREATE OR REPLACE FUNCTION farm_v2_terrace.compute_native_base_power_v1(access_state jsonb, pet_state jsonb, qualification bigint, friends integer, wave double precision)
 RETURNS integer
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE lands jsonb; unlocked jsonb; pets jsonb; v jsonb; lv numeric; ts numeric;
 seen smallint[]:='{}'; owned text[]:='{}'; pet text; extra numeric:=0;
BEGIN
 IF qualification IS NULL OR qualification NOT BETWEEN 0 AND 2147483647
 OR friends IS NULL OR friends NOT BETWEEN 0 AND 80 OR wave IS NULL OR wave NOT BETWEEN 0 AND 1
 OR jsonb_typeof(access_state) IS DISTINCT FROM 'object' OR jsonb_typeof(pet_state) IS DISTINCT FROM 'object'
 THEN RAISE EXCEPTION 'TERRACE_BASE_POWER_FACTS_UNVERIFIED'; END IF;
 lands:=access_state->'historicallyUnlocked'; unlocked:=access_state->'firstUnlockedAt'; pets:=pet_state->'owned';
 IF jsonb_typeof(lands) IS DISTINCT FROM 'array' OR jsonb_typeof(unlocked) IS DISTINCT FROM 'object'
 OR jsonb_typeof(pets) IS DISTINCT FROM 'array' OR jsonb_array_length(lands) NOT BETWEEN 1 AND 6
 OR jsonb_array_length(pets)>4 THEN RAISE EXCEPTION 'TERRACE_BASE_POWER_FACTS_UNVERIFIED'; END IF;
 FOR v IN SELECT value FROM jsonb_array_elements(lands) LOOP
  IF jsonb_typeof(v) IS DISTINCT FROM 'number' THEN RAISE EXCEPTION 'TERRACE_BASE_POWER_FACTS_UNVERIFIED'; END IF;
  lv:=(v#>>'{}')::numeric;
  IF lv NOT BETWEEN 1 AND 6 OR trunc(lv)<>lv OR lv::smallint=ANY(seen)
  THEN RAISE EXCEPTION 'TERRACE_BASE_POWER_FACTS_UNVERIFIED'; END IF;
  seen:=array_append(seen,lv::smallint);
  v:=unlocked->(lv::smallint::text);
  IF jsonb_typeof(v) IS DISTINCT FROM 'number' THEN RAISE EXCEPTION 'TERRACE_BASE_POWER_FACTS_UNVERIFIED'; END IF;
  ts:=(v#>>'{}')::numeric;
  IF trunc(ts)<>ts OR ts>9007199254740991 OR ts<(CASE WHEN lv=1 THEN 0 ELSE 1 END)
  THEN RAISE EXCEPTION 'TERRACE_BASE_POWER_FACTS_UNVERIFIED'; END IF;
  extra:=extra+(ARRAY[1,2,3,5,8,12])[lv::smallint];
 END LOOP;
 IF NOT (1=ANY(seen)) OR (SELECT count(*) FROM jsonb_object_keys(unlocked))<>cardinality(seen)
 THEN RAISE EXCEPTION 'TERRACE_BASE_POWER_FACTS_UNVERIFIED'; END IF;
 FOR v IN SELECT value FROM jsonb_array_elements(pets) LOOP
  pet:=v#>>'{}';
  IF jsonb_typeof(v) IS DISTINCT FROM 'string' OR pet NOT IN ('尋星犬','辟邪狻猊','噬時諦聽','乾坤麒麟') OR pet=ANY(owned)
  THEN RAISE EXCEPTION 'TERRACE_BASE_POWER_FACTS_UNVERIFIED'; END IF;
  owned:=array_append(owned,pet);
 END LOOP;
 extra:=least(106,extra+ CASE WHEN '尋星犬'=ANY(owned) THEN 1 ELSE 0 END
  +CASE WHEN '辟邪狻猊'=ANY(owned) THEN 3 ELSE 0 END
  +CASE WHEN qualification>=450 THEN 6 ELSE 0 END+CASE WHEN qualification>=799 THEN 10 ELSE 0 END
  +CASE WHEN qualification>=999 THEN 15 ELSE 0 END+friends*0.5);
 RETURN 30+floor(extra::double precision*(0.8::double precision+(1.2::double precision-0.8::double precision)*wave)+0.5)::integer;
END $function$
