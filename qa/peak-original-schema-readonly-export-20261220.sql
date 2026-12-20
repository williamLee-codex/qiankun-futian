-- Read-only pg_get_functiondef export from existing imperial-compass-dev database (2026-12-20).
-- Source: PostgreSQL catalog only; NO player rows, keys or auth session records.
-- This is a forensic function definition reference, NOT a ready-to-run migration.
-- Preserve owner, function permissions and dependency schema at verified source state.
-- Do not apply to any database or turn on capture/rewards without isolated transaction verification.

-- farm_v2_note_peak_state(uuid,text,text)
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

-- farm_v2_rank.frozen_reward_bundle(text)
CREATE OR REPLACE FUNCTION farm_v2_rank.frozen_reward_bundle(p_delivery_key text)
 RETURNS TABLE(recipient uuid, mail_kind text, subject text, bundle jsonb)
 LANGUAGE plpgsql
 STABLE STRICT
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE fields text[]; period_id bigint; p_board text; p_place integer; m record; p uuid; l integer;
BEGIN
 IF p_delivery_key~'^farm_v2\.rank:(week|season):[A-Za-z0-9_-]{1,40}:(harvest|income|spirit_plant|aura|social|merit|collection|practice|total):([1-9]|1[0-9]|20)$' THEN
   fields:=string_to_array(p_delivery_key,':');p_board:=fields[4];p_place:=fields[5]::integer;
   SELECT v.id INTO period_id FROM farm_v2_rank.periods v WHERE v.kind=fields[2] AND v.cycle_key=fields[3];
   RETURN QUERY SELECT a.recipient,'ranking_reward'::text,
      format('%s・%s 第 %s 名',CASE a.board WHEN 'harvest' THEN '福田收成' WHEN 'income' THEN '福田收入'
        WHEN 'spirit_plant' THEN '靈植' WHEN 'aura' THEN '靈韻' WHEN 'social' THEN '仙緣活躍'
        WHEN 'merit' THEN '功德' WHEN 'collection' THEN '珍藏' WHEN 'practice' THEN '勤修' ELSE '天道總榜' END,
        CASE fields[2] WHEN 'week' THEN '週榜' ELSE '季榜' END,a.place),
      jsonb_build_object('source','rank','award',a.plan->'award','detail',a.plan)
   FROM farm_v2_rank.rank_reward_manifest(period_id) a
   WHERE a.delivery_key=p_delivery_key AND a.board=p_board AND a.place=p_place;
 ELSIF p_delivery_key~'^farm_v2\.peak:[a-z_]{3,32}:[a-f0-9]{8}-([a-f0-9]{4}-){3}[a-f0-9]{12}$' THEN
   fields:=string_to_array(p_delivery_key,':');p:=fields[3]::uuid;
   RETURN QUERY SELECT a.member_id,'achievement_reward'::text,'登峰成就・'||d.label,
      jsonb_build_object('source','peak','award',farm_v2_rank.peak_award_plan(a.achievement_key,a.place))
   FROM farm_v2_rank.achievements a JOIN farm_v2_rank.achievement_defs d USING(achievement_key)
   WHERE a.member_id=p AND a.achievement_key=fields[2];
 ELSIF p_delivery_key~'^farm-v2:merit-realm:[a-f0-9]{8}-([a-f0-9]{4}-){3}[a-f0-9]{12}:([1-9]|1[0-5])$' THEN
   fields:=string_to_array(p_delivery_key,':');p:=fields[3]::uuid;l:=fields[4]::integer;
   RETURN QUERY SELECT r.member_id,'achievement_reward'::text,'功德境界・'||t.name,
     jsonb_build_object('source','merit','award',jsonb_build_object('realm',t.level,'name',t.name,'glow',t.glow,
         'badge',jsonb_build_object('realm',t.level,'label',t.name),'previewDecoration',t.limited_preview,
         'resources',jsonb_build_object('coins',t.coins,'spiritSand',t.sand,'jade',t.jade,'crystals',t.crystals)))
   FROM farm_v2_rank.merit_pending_realms r JOIN farm_v2_rank.merit_realms t ON t.level=r.level
   JOIN farm_v2_rank.participants a ON a.member_id=r.member_id
   WHERE r.member_id=p AND r.level=l AND r.delivery_key=p_delivery_key;
 END IF;
END $function$;

-- farm_v2_rank.maybe_award_peak(uuid,text)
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

-- farm_v2_rank.peak_award_plan(text,bigint)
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

-- farm_v2_rank.peak_qualified_sources(uuid,bigint)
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

-- farm_v2_rank.queue_frozen_reward_mail(text)
CREATE OR REPLACE FUNCTION farm_v2_rank.queue_frozen_reward_mail(p_delivery_key text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE f record; intent farm_v2_rank.reward_mail_intents;
 txt text; body_items jsonb; score text;
BEGIN
 PERFORM farm_v2_rank.require_fresh_snapshots();
 PERFORM pg_advisory_xact_lock_shared(1712211002,17408);
 IF NOT EXISTS(SELECT FROM farm_v2_rank.control WHERE reward_enabled)
 OR NOT EXISTS(SELECT FROM farm_v2_rank.reward_mail_control WHERE send_enabled AND claim_enabled)
 THEN RETURN NULL; END IF;
 SELECT * INTO f FROM farm_v2_rank.frozen_reward_bundle(p_delivery_key);
 IF NOT FOUND THEN RETURN NULL; END IF;
 body_items:=CASE f.bundle->>'source' WHEN 'rank' THEN coalesce(f.bundle#>'{award,items}','{}'::jsonb)
  ||jsonb_build_object('coins',f.bundle#>'{award,coins}') ELSE f.bundle#>'{award,resources}' END;
 SELECT string_agg(format('%s × %s',
  CASE key WHEN 'coins' THEN '金幣' WHEN 'spiritSand' THEN '蘊靈砂' WHEN 'jade' THEN '九霄玉髓'
    WHEN 'crystals' THEN '水晶' WHEN 'chaosSeed' THEN '混沌種子' WHEN 'doubleHarvest' THEN '收成雙倍符'
    WHEN 'instantHarvest' THEN '靈田瞬收符' WHEN 'farmProtection' THEN '護田符'
    WHEN 'randomMysticPotVoucher' THEN '隨機玄級盆栽符' WHEN 'randomEarthPotVoucher' THEN '隨機地級盆栽符'
    WHEN 'randomHeavenPotVoucher' THEN '隨機天級盆栽符' END,value), '、' ORDER BY key)
 INTO txt FROM jsonb_each_text(body_items) WHERE value~'^[1-9][0-9]*$';
 IF f.bundle->>'source'='rank' THEN
  score:=(f.bundle#>>'{detail,scoreUnits}')::numeric::text;
  IF f.bundle#>>'{detail,scoreDenominator}'='1440000' THEN
   score:=trim_scale((f.bundle#>>'{detail,scoreUnits}')::numeric/1440000)::text;
  END IF;
  txt:=format('週期：%s，最終成績：%s。%s',f.bundle#>>'{detail,periodKey}',score,coalesce(txt,''));
  IF f.bundle#>>'{award,limitedDecoration,rarity}' IS NOT NULL THEN
    txt:=txt||'、'||(f.bundle#>>'{award,limitedDecoration,rarity}')||'品限定陳設 × 1';
  END IF;
 ELSE
   txt:=coalesce(txt,'')||'、勳章 × 1';
   IF f.bundle#>>'{award,decoration,label}' IS NOT NULL OR f.bundle#>>'{award,previewDecoration}' IS NOT NULL THEN
    txt:=txt||'、'||coalesce(f.bundle#>>'{award,decoration,label}',f.bundle#>>'{award,previewDecoration}')||' × 1';
   END IF;
 END IF;
 txt:=txt||'。請一次領取整份福田 V2 獎勵，未領取不會到期。';
 INSERT INTO farm_v2_rank.reward_mail_intents(delivery_key,recipient,mail_kind,subject,body,bundle,available_at)
 VALUES(p_delivery_key,f.recipient,f.mail_kind,f.subject,txt,f.bundle,statement_timestamp())
 ON CONFLICT(delivery_key) DO NOTHING;
 SELECT * INTO STRICT intent FROM farm_v2_rank.reward_mail_intents WHERE delivery_key=p_delivery_key;
 IF (intent.recipient,intent.mail_kind,intent.subject,intent.body,intent.bundle)
   IS DISTINCT FROM (f.recipient,f.mail_kind,f.subject,txt,f.bundle)
 THEN RAISE EXCEPTION 'Farm V2 frozen reward mail changed' USING ERRCODE='23505'; END IF;
 RETURN core.inbox_enqueue(intent.recipient,'farm_v2',intent.delivery_key,intent.mail_kind,intent.subject,intent.body,
  '[{"assetKey":"farm_v2.rank_reward_bundle_v1","quantity":1}]'::jsonb,'transaction',intent.available_at,NULL);
END $function$;

-- farm_v2_rank.record_achievement(uuid,text,text)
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

-- farm_v2_rank.require_fresh_snapshots()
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

-- farm_v2_rank.reserve_achievement_reward(uuid,text,jsonb)
CREATE OR REPLACE FUNCTION farm_v2_rank.reserve_achievement_reward(p_member uuid, p_achievement text, p_payload jsonb)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE prior farm_v2_rank.achievement_reward_outbox; key text;
BEGIN
  PERFORM pg_advisory_xact_lock_shared(1712211002,17408);
  IF NOT (SELECT reward_enabled FROM farm_v2_rank.control FOR SHARE) THEN
    RAISE EXCEPTION 'Farm V2 ranking reward reservation paused' USING ERRCODE='55000';
  END IF;
  IF NOT EXISTS (SELECT FROM farm_v2_rank.achievements a WHERE a.member_id=p_member AND a.achievement_key=p_achievement) THEN
    RAISE EXCEPTION 'reward requires a permanent rank' USING ERRCODE='55000';
  END IF;
  key := 'farm_v2.peak:' || p_achievement || ':' || p_member;
  INSERT INTO farm_v2_rank.achievement_reward_outbox(recipient,achievement_key,delivery_key,payload)
  VALUES (p_member,p_achievement,key,p_payload)
  ON CONFLICT (recipient,achievement_key) DO NOTHING RETURNING * INTO prior;
  IF NOT FOUND THEN
    SELECT * INTO STRICT prior FROM farm_v2_rank.achievement_reward_outbox
      WHERE recipient=p_member AND achievement_key=p_achievement;
    IF prior.payload IS DISTINCT FROM p_payload THEN
      RAISE EXCEPTION 'achievement reward already has a different payload' USING ERRCODE='23505';
    END IF;
  END IF;
  RETURN prior.delivery_key;
END $function$;

-- farm_v2_rank.set_peak_capture(boolean,timestamp with time zone)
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
