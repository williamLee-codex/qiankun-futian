-- Unchanged archived catalog definitions; fixture use only, not a migration.
-- No production data, settings, role grants, or credentials.

-- SHA-256 7d1b90e87e35cbe7edec4184e26926f25e68967701419f4515c11d6d6cc50f1b
CREATE OR REPLACE FUNCTION farm_v2_rank.display_rating(p_species integer, p_grade_index integer)
 RETURNS smallint
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
 SELECT CASE
   WHEN p_species BETWEEN 1 AND 3 THEN (ARRAY[1,2,3,5,8,12]::smallint[])[p_grade_index]
   WHEN p_species BETWEEN 4 AND 5 THEN (ARRAY[2,4,6,10,16,24]::smallint[])[p_grade_index]
   WHEN p_species=6 THEN (ARRAY[3,6,9,15,24,36]::smallint[])[p_grade_index]
 END;
$function$;

-- SHA-256 adb6e858c4f0f759ee5c57879568e635c9144d77281206fc4f3a6165f81b2148
CREATE OR REPLACE FUNCTION farm_v2_rank.display_values(p_warehouse jsonb)
 RETURNS smallint[]
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
 WITH pots AS (
   SELECT v FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_warehouse->'workshop'->'pots')='array'
                                             THEN p_warehouse->'workshop'->'pots' ELSE '[]'::jsonb END) v
 ), ids AS (
   SELECT v->'id' AS pot_id FROM pots WHERE jsonb_typeof(v->'id')='string'
      AND v->>'id' ~ '[^[:space:]]' GROUP BY v->'id' HAVING count(*)=1
 ), displayed_pots AS (
   SELECT v,CASE WHEN jsonb_typeof(v->'species')='number' THEN (v->>'species')::numeric END AS species
   FROM pots JOIN ids ON ids.pot_id=v->'id' WHERE v->'displayed'='true'::jsonb
 ), candidate AS (
   SELECT species::integer AS species,
      farm_v2_rank.display_rating(species::integer,
        array_position(ARRAY['黃','玄','地','天','仙','神'],replace(v->>'grade','黄','黃'))) AS value
   FROM displayed_pots WHERE species IN (1,2,3,4,5,6)
 ), unique_species AS (
   SELECT c.species,max(c.value) AS value FROM candidate c WHERE c.value IS NOT NULL
   GROUP BY c.species HAVING count(*)=1
 )
 SELECT array_agg(coalesce(c.value,0::smallint) ORDER BY s)
 FROM generate_series(1,6) s LEFT JOIN unique_species c ON c.species=s;
$function$;

-- SHA-256 0c7e6774e0b5043ef1f18eb548e78d0c488dbb0921f01913761bbd7082ab0e80
CREATE OR REPLACE FUNCTION farm_v2_rank.display_aura_sum(p_warehouse jsonb)
 RETURNS integer
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
 SELECT sum(v)::integer FROM unnest(farm_v2_rank.display_values(p_warehouse)) v;
$function$;

-- SHA-256 6e3b7c5460d8b38779e95886f0da8e69279ec4610b6e082e3977a1d07743c550
CREATE OR REPLACE FUNCTION farm_v2_rank.require_fresh_snapshots()
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'rank operations require READ COMMITTED' USING ERRCODE='25001';
  END IF;
END $function$;

-- SHA-256 6bbd2af07f02938fddfe3917abdbcd36b0fbd6eebeaa9c08e47e41889a917761
CREATE OR REPLACE FUNCTION farm_v2_rank.maybe_award_peak(p_member uuid, p_achievement text)
 RETURNS bigint
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE ranked bigint;
BEGIN
  PERFORM farm_v2_rank.require_fresh_snapshots();
  PERFORM pg_advisory_xact_lock(1712211003,hashtext(p_achievement));
  SELECT a.place INTO ranked FROM farm_v2_rank.achievements a
    WHERE a.member_id=p_member AND a.achievement_key=p_achievement;
  IF FOUND THEN RETURN ranked; END IF;
  IF NOT EXISTS (
    SELECT FROM farm_v2_rank.achievement_facts f
    JOIN farm_v2_rank.participants p ON p.member_id=f.member_id
    WHERE f.member_id=p_member AND f.achievement_key=p_achievement
    AND (NOT p.is_test OR EXISTS (
      SELECT FROM farm_v2_rank.test_achievement_eligibility t
      WHERE t.member_id=p_member AND t.achievement_key=p_achievement
    ))
  ) THEN RETURN NULL; END IF;
  SELECT coalesce(max(a.place),0)+1 INTO ranked FROM farm_v2_rank.achievements a
    WHERE a.achievement_key=p_achievement;
  INSERT INTO farm_v2_rank.achievements(member_id,achievement_key,earned_at,place)
    VALUES (p_member,p_achievement,clock_timestamp(),ranked);
  RETURN ranked;
END $function$;

-- SHA-256 752bfe67c7e95aa49f0402f42578a692b347feac04789cd659bd6f7fdd9ac5b1
CREATE OR REPLACE FUNCTION farm_v2_rank.record_achievement(p_member uuid, p_achievement text, p_source text)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE created boolean;
BEGIN
  PERFORM pg_advisory_xact_lock_shared(1712211002,17408);
  IF NOT (SELECT scoring_enabled FROM farm_v2_rank.control FOR SHARE) THEN
    RAISE EXCEPTION 'Farm V2 ranking writes paused' USING ERRCODE='55000';
  END IF;
  -- Lock before the fact insert to serialize the confirmation order for this track.
  PERFORM pg_advisory_xact_lock(1712211003,hashtext(p_achievement));
  INSERT INTO farm_v2_rank.achievement_facts(member_id,achievement_key,source_key)
  VALUES (p_member,p_achievement,p_source) ON CONFLICT DO NOTHING;
  created := FOUND;
  IF NOT created AND NOT EXISTS (
    SELECT FROM farm_v2_rank.achievement_facts f
    WHERE (f.member_id,f.achievement_key,f.source_key)=(p_member,p_achievement,p_source)
  ) THEN RAISE EXCEPTION 'conflicting permanent achievement receipt' USING ERRCODE='23505'; END IF;
  PERFORM farm_v2_rank.maybe_award_peak(p_member,p_achievement);
  RETURN created;
END $function$;

-- SHA-256 5ab1cc355a68d732cdb479e3d78421c2de5c92ac1d7dbfbfdfccc6387d436574
CREATE OR REPLACE FUNCTION farm_v2_rank.set_test_achievement_entry(p_member uuid, p_achievement text, p_allowed boolean)
 RETURNS bigint
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  PERFORM pg_advisory_xact_lock(1712211002,17408);
  IF NOT (SELECT scoring_enabled FROM farm_v2_rank.control FOR SHARE) THEN
    RAISE EXCEPTION 'Farm V2 achievement settings paused' USING ERRCODE='55000';
  END IF;
  IF p_allowed IS NULL OR NOT EXISTS (
    SELECT FROM farm_v2_rank.participants WHERE member_id=p_member AND is_test
  ) THEN RAISE EXCEPTION 'peak override requires a classified test member and explicit decision' USING ERRCODE='23514'; END IF;
  IF NOT EXISTS (SELECT FROM farm_v2_rank.achievement_defs WHERE achievement_key=p_achievement) THEN
    RAISE EXCEPTION 'unknown achievement' USING ERRCODE='22023';
  END IF;
  IF p_allowed THEN
    INSERT INTO farm_v2_rank.test_achievement_eligibility(member_id,achievement_key)
      VALUES (p_member,p_achievement) ON CONFLICT DO NOTHING;
    RETURN farm_v2_rank.maybe_award_peak(p_member,p_achievement);
  END IF;
  DELETE FROM farm_v2_rank.test_achievement_eligibility WHERE member_id=p_member AND achievement_key=p_achievement;
  RETURN NULL;
END $function$;

-- SHA-256 e087eaefbbf1aafff05cca1cf4ec4b445c3b6aab4b56cac0e0020f57413f3f01
CREATE OR REPLACE FUNCTION farm_v2_rank.peak_award_plan(p_achievement text, p_place bigint)
 RETURNS jsonb
 LANGUAGE sql
 STABLE STRICT
 SET search_path TO 'pg_catalog'
AS $function$
 WITH brackets(first_place,last_place,title,coins,sand,jade,crystals,rarity) AS (
  VALUES (1::bigint,1::bigint,'至尊',300,10,10,5,'神'),
         (2,3,'仙尊',200,6,6,3,'仙'),
         (4,10,'神尊',100,3,3,1,'珍'),
         (11,50,'仙君',50,1,1,0,NULL),
         (51,100,'真人',30,0,0,0,NULL),
         (101,NULL,'圓滿修士',10,0,0,0,NULL)
 ),
 names(achievement_key,rare_name,immortal_name,divine_name) AS (
  VALUES ('farm_complete','五穀玉盞','豐穰仙鼎','乾坤豐穰鼎'),
         ('divine_plants','百草靈盆','萬植仙壇','六靈造化樹'),
         ('aura_complete','凝華玉珠','九霄靈輪','混元聚靈珠'),
         ('all_beasts','靈獸玉印','四象仙尊','四靈鎮世碑'),
         ('all_formations','玄元陣石','三才仙盤','三元天道盤'),
         ('collection_complete','藏珍玉匣','琳琅仙閣','諸天萬寶殿'),
         ('heaven_complete','天道玉璽','諸天仙座','萬法歸元神座')
 )
 SELECT jsonb_build_object('achievement',d.achievement_key,'place',p_place,'title',b.title,
    'badge',jsonb_build_object('achievement',d.achievement_key,'label',d.label),
    'resources',jsonb_build_object('coins',b.coins,'spiritSand',b.sand,'jade',b.jade,'crystals',b.crystals),
    'decoration',CASE WHEN b.rarity IS NOT NULL THEN jsonb_build_object('rarity',b.rarity,'label',
      CASE b.rarity WHEN '珍' THEN n.rare_name WHEN '仙' THEN n.immortal_name WHEN '神' THEN n.divine_name END)
    END,
    'deliveryStatus','not_issued')
 FROM farm_v2_rank.achievement_defs d
 JOIN names n ON n.achievement_key=d.achievement_key
 JOIN brackets b ON p_place>=b.first_place AND (b.last_place IS NULL OR p_place<=b.last_place)
 WHERE d.achievement_key=p_achievement
$function$;

-- SHA-256 def9f62a49fd6b8d1bad72d84b0426d09ebf287cc1d534df39a6f2bd51e7be47
CREATE OR REPLACE FUNCTION farm_v2_rank.peak_qualified_sources(p_member uuid, p_verified_qualification bigint)
 RETURNS SETOF text
 LANGUAGE sql
 STABLE STRICT
 SET search_path TO 'pg_catalog'
AS $function$
 WITH p AS (
  SELECT warehouse_state w, pet_state pet
  FROM public.farm_v2_player_state WHERE user_id=p_member::text AND p_verified_qualification BETWEEN 0 AND 2147483647
 ), pots AS (
  SELECT o.v
  FROM p CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(w#>'{workshop,pots}')='array' THEN w#>'{workshop,pots}' ELSE '[]'::jsonb END) o(v)
 ), unique_pots AS (
  SELECT v->>'id' AS id FROM pots WHERE jsonb_typeof(v->'id')='string' AND v->>'id' ~ '[^[:space:]]'
   GROUP BY v->>'id' HAVING count(*)=1
 ), divine AS (
  SELECT s.i AS species FROM pots JOIN unique_pots ON pots.v->>'id'=unique_pots.id
  JOIN generate_series(1,6) s(i) ON v->'species'=to_jsonb(s.i) WHERE v->>'grade'='神'
  UNION
  SELECT species::integer FROM farm_v2_rank.merit_events WHERE member_id=p_member AND species BETWEEN 1 AND 6 AND command->>'kind'='plantMountain'
 ), formation AS (
  SELECT DISTINCT o.v->>'id' AS id
  FROM p CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(w#>'{workshop,formations}')='array' THEN w#>'{workshop,formations}' ELSE '[]'::jsonb END) o(v)
  WHERE jsonb_typeof(v->'id')='string' AND v->'expiresAt'='null'::jsonb AND v->>'id' IN ('FORMATION_XUANLING_188','FORMATION_JIUXIAO_288','FORMATION_PREMIUM_V2')
 ), decor AS (
  SELECT o.v,w#>'{workshop,decorGallery}' AS gallery
  FROM p CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(w#>'{workshop,decor}')='array' THEN w#>'{workshop,decor}' ELSE '[]'::jsonb END) o(v)
 ), decor_ids AS (
  SELECT v->>'id' AS id FROM decor WHERE jsonb_typeof(v->'id')='string' AND v->>'id' ~ '[^[:space:]]'
   GROUP BY v->>'id' HAVING count(*)=1
 ), catalog_entries AS (
  SELECT v->>'catalogId' AS id FROM decor JOIN decor_ids ON decor_ids.id=decor.v->>'id'
  WHERE jsonb_typeof(v->'catalogId')='string' AND v->>'catalogId'~'^DF00[1-9]$|^DF01[0-8]$'
    AND jsonb_typeof(gallery)='object'
    AND v->'acquiredAt'=gallery->(v->>'catalogId')
    AND CASE WHEN jsonb_typeof(v->'acquiredAt')='number' THEN (v->>'acquiredAt')::numeric>0 ELSE false END
  GROUP BY v->>'catalogId' HAVING count(*)=1
 )
 SELECT k FROM p CROSS JOIN LATERAL (VALUES
  ('farm_complete', (SELECT count(*)=6 FROM public.farm_v2_land WHERE user_id=p_member::text AND land_id BETWEEN 1 AND 6 AND access_active)),
  ('divine_plants', (SELECT count(*)=6 FROM divine)),
  ('aura_complete', (farm_v2_rank.display_aura_sum(p.w)+coalesce((SELECT permanent_aura FROM farm_v2_rank.merit_totals WHERE member_id=p_member),0))>=120),
  ('all_beasts', (jsonb_typeof(p.pet->'owned')='array' AND (p.pet->'owned')?&ARRAY['尋星犬','辟邪狻猊'] AND p_verified_qualification>=799)),
  ('all_formations',(SELECT count(*)=3 FROM formation)),
  ('collection_complete',(SELECT count(*)=18 FROM catalog_entries))
 ) as fact(k,ok) WHERE ok ORDER BY k
$function$;

-- SHA-256 5881ea45b318444e17d1a508441ba853c2a50938a3a2d533c3f60c294d34128d
CREATE OR REPLACE FUNCTION farm_v2_rank.set_peak_capture(p_enable boolean, p_at timestamp with time zone)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE prev timestamptz;
BEGIN
 PERFORM farm_v2_rank.require_fresh_snapshots();
 PERFORM pg_advisory_xact_lock(1712211002,17408);
 SELECT go_live_at INTO STRICT prev FROM farm_v2_rank.peak_capture_control FOR UPDATE;
 IF prev IS NOT NULL AND p_at IS NOT NULL AND p_at<>prev
 THEN RAISE EXCEPTION 'Farm V2 peak cutover cannot be revised' USING ERRCODE='55000'; END IF;
 UPDATE farm_v2_rank.peak_capture_control SET capture_enabled=p_enable,go_live_at=coalesce(prev,p_at);
END $function$;

-- SHA-256 2867bc16641e92362c74ca75832f4d630b5cc015818411449e813ffe47c88f26
CREATE OR REPLACE FUNCTION public.farm_v2_note_peak_state(p_permit uuid, p_user text, p_req text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE member uuid; cert bigint; tag text; now_at timestamptz;
BEGIN
 PERFORM farm_v2_rank.require_fresh_snapshots();
 PERFORM pg_advisory_xact_lock_shared(1712211002,17408);
 now_at:=clock_timestamp();
 IF NOT EXISTS(SELECT FROM farm_v2_rank.peak_capture_control g WHERE g.capture_enabled AND g.go_live_at<=now_at)
  OR NOT EXISTS(SELECT FROM farm_v2_rank.control WHERE scoring_enabled) THEN RETURN 'paused'; END IF;
 IF p_permit IS NULL OR p_user IS NULL OR p_user!~'^[a-f0-9]{8}-([a-f0-9]{4}-){3}[a-f0-9]{12}$'
 OR p_req IS NULL OR p_req!~'^[A-Za-z0-9._:-]{1,120}$'
 THEN RAISE EXCEPTION 'Farm V2 peak requires valid workshop authority' USING ERRCODE='42501'; END IF;
 member:=p_user::uuid;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm-v2-peak-v1:'||p_user,0));
 SELECT op.qualification INTO cert
 FROM public.farm_v2_authorization_attempt a JOIN public.farm_v2_paid_operations op ON a.id=op.id
 WHERE a.id=p_permit AND a.user_id=p_user AND a.request_id=p_req AND a.state='OPEN' AND (a.action IN ('POST:/farm/v2/workshop','POST:/farm/v2/internal/effective-paid/reconcile') OR a.action ~ '^POST:/farm/v2/lands/[1-6]/unlock$')
   AND op.user_id=member AND op.request_id=p_req AND op.action=a.action AND op.state='OPEN'
   AND op.qualification BETWEEN 0 AND 2147483647
 FOR SHARE OF a,op;
 IF NOT FOUND THEN RAISE EXCEPTION 'Farm V2 peak requires both open official Farm permits' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT FROM farm_v2_rank.participants WHERE member_id=member) THEN RETURN 'unclassified'; END IF;
 IF NOT EXISTS(SELECT FROM public.farm_v2_player_state WHERE user_id=p_user) THEN RETURN 'unavailable'; END IF;
 FOR tag IN SELECT k FROM farm_v2_rank.peak_qualified_sources(member,cert) t(k) ORDER BY k LOOP
  IF NOT EXISTS(SELECT FROM farm_v2_rank.achievement_facts f WHERE f.member_id=member AND f.achievement_key=tag)
   THEN PERFORM farm_v2_rank.record_achievement(member,tag,'peak-source-v1:'||p_user||':'||tag);
  END IF;
 END LOOP;
 tag:='heaven_complete';
 IF (SELECT count(*) FROM farm_v2_rank.achievement_facts f WHERE f.member_id=member
     AND f.achievement_key IN ('farm_complete','divine_plants','aura_complete','all_beasts','all_formations','collection_complete'))=6
    AND NOT EXISTS(SELECT FROM farm_v2_rank.achievement_facts f WHERE f.member_id=member AND f.achievement_key=tag)
 THEN PERFORM farm_v2_rank.record_achievement(member,tag,'peak-source-v1:'||p_user||':'||tag); END IF;
 RETURN 'verified';
END $function$;

-- SHA-256 a976708b04b7ada3af498b51b75533c45c140a09f5ad2352a456c25a3a861871
CREATE OR REPLACE FUNCTION farm_v2_rank.set_peak_source_opt_in(p_member uuid, p_achievement text, p_allowed boolean, p_permit uuid, p_req text)
 RETURNS bigint
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE disposition text;
BEGIN
 PERFORM farm_v2_rank.require_fresh_snapshots();
 PERFORM pg_advisory_xact_lock(1712211002,17408);
 IF p_allowed IS NULL OR NOT EXISTS(SELECT FROM farm_v2_rank.participants WHERE member_id=p_member AND is_test)
 OR NOT EXISTS(SELECT FROM farm_v2_rank.achievement_defs WHERE achievement_key=p_achievement)
 THEN RAISE EXCEPTION 'Farm V2 peak opt-in requires an explicit test member and achievement' USING ERRCODE='22023'; END IF;
 IF p_allowed THEN
  disposition:=public.farm_v2_note_peak_state(p_permit,p_member::text,p_req);
  IF disposition<>'verified' THEN RAISE EXCEPTION 'Farm V2 peak capture paused or unavailable' USING ERRCODE='55000'; END IF;
 END IF;
 RETURN farm_v2_rank.set_test_achievement_entry(p_member,p_achievement,p_allowed);
END $function$;
