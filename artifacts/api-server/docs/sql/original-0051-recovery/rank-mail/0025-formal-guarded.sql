-- Only authorized Farm V2 rank/peak/merit mail. Default off. No messages,
-- no schedules enabled here, no real payout/claim, no data overwrite or deletion.
DO $farm_v2_rank_0025_formal$ DECLARE
 migration CONSTANT text := $exact_mail_0025$
-- Calendar contract only. No periods, settlement, schedule, rewards or mail is created.
CREATE FUNCTION farm_v2_rank.rank_cycle_bounds(p_kind text,p_at timestamptz)
RETURNS TABLE(cycle_key text,starts_at timestamptz,ends_at timestamptz)
LANGUAGE sql STABLE STRICT SET search_path=pg_catalog AS $cal$
 WITH b AS (
  SELECT date_trunc(CASE p_kind WHEN 'week' THEN 'week' ELSE 'quarter' END,
              (p_at AT TIME ZONE 'Asia/Taipei')-interval '5 hours') AS d
  WHERE p_kind IN ('week','season') AND isfinite(p_at)
 )
 SELECT CASE p_kind WHEN 'week' THEN to_char(d,'IYYY-"W"IW') ELSE to_char(d,'YYYY-"Q"Q') END,
   (d+interval '5 hours') AT TIME ZONE 'Asia/Taipei',
   (d+interval '5 hours'+CASE p_kind WHEN 'week' THEN interval '7 days' ELSE interval '3 months' END) AT TIME ZONE 'Asia/Taipei'
 FROM b
$cal$;
REVOKE ALL ON FUNCTION farm_v2_rank.rank_cycle_bounds(text,timestamptz) FROM PUBLIC;
DO $acl$
DECLARE r name;
BEGIN
 FOR r IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','farm_v2_runtime') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION farm_v2_rank.rank_cycle_bounds(text,timestamptz) FROM %I',r);
 END LOOP;
END $acl$;

-- Private plan only, not an attachment contract. Never impersonate Core admin/cycle mail.
-- Coin rewards use the approved half-up rounding; the exact pre-rounding amount stays auditable.
CREATE FUNCTION farm_v2_rank.rank_reward_recipe(p_kind text,p_board text,p_place integer)
RETURNS jsonb LANGUAGE sql STABLE STRICT SET search_path=pg_catalog AS $recipes$
 WITH recipes(kind,board,base_coins,items) AS (
  VALUES
  ('week','harvest',100,'{"spiritSand":3,"jade":1,"doubleHarvest":5}'::jsonb),
  ('week','income',100,'{"spiritSand":3,"jade":1,"instantHarvest":5}'::jsonb),
  ('week','spirit_plant',100,'{"spiritSand":8,"jade":1}'::jsonb),
  ('week','aura',100,'{"spiritSand":3,"jade":4}'::jsonb),
  ('week','social',150,'{"spiritSand":3,"jade":1,"farmProtection":10}'::jsonb),
  ('week','merit',100,'{"spiritSand":3,"jade":1}'::jsonb),
  ('week','collection',200,'{"spiritSand":6,"jade":3}'::jsonb),
  ('week','total',300,'{"spiritSand":3,"jade":1,"crystals":2,"chaosSeed":2,"randomMysticPotVoucher":1}'::jsonb),
  ('season','harvest',300,'{"spiritSand":6,"jade":6,"chaosSeed":6,"doubleHarvest":20}'::jsonb),
  ('season','income',300,'{"spiritSand":6,"jade":6,"chaosSeed":3,"instantHarvest":20}'::jsonb),
  ('season','spirit_plant',300,'{"spiritSand":15,"jade":6,"chaosSeed":3,"randomEarthPotVoucher":2}'::jsonb),
  ('season','aura',300,'{"spiritSand":6,"jade":15,"chaosSeed":3,"randomEarthPotVoucher":1}'::jsonb),
  ('season','social',500,'{"spiritSand":6,"jade":6,"chaosSeed":3,"farmProtection":30,"crystals":5}'::jsonb),
  ('season','practice',300,'{"spiritSand":10,"jade":10,"chaosSeed":3,"crystals":5}'::jsonb),
  ('season','collection',400,'{"spiritSand":6,"jade":6,"chaosSeed":3,"crystals":5,"randomHeavenPotVoucher":1}'::jsonb),
  ('season','merit',300,'{"spiritSand":10,"jade":10,"chaosSeed":3,"crystals":3}'::jsonb),
  ('season','total',800,'{"spiritSand":10,"jade":10,"chaosSeed":10,"crystals":10,"randomHeavenPotVoucher":2}'::jsonb)
 ), q AS (
 SELECT ((base_coins* CASE WHEN p_place=1 THEN 100 WHEN p_place=2 THEN 80 WHEN p_place=3 THEN 60
        WHEN p_place BETWEEN 4 AND 5 THEN 40 WHEN p_place BETWEEN 6 AND 10 THEN 25 ELSE 15 END)::numeric/100) AS coins,
        items,
        CASE WHEN kind='season' THEN
          CASE WHEN board='total' AND p_place=1 THEN '神'
               WHEN board='total' AND p_place BETWEEN 2 AND 3 THEN '仙'
               WHEN board='total' AND p_place BETWEEN 4 AND 10 THEN '珍'
               WHEN board='collection' AND p_place=1 THEN '仙'
               WHEN board='collection' AND p_place BETWEEN 2 AND 3 THEN '珍'
               WHEN board NOT IN ('total','collection') AND p_place=1 THEN '珍' END
        END AS rarity
 FROM recipes WHERE kind=p_kind AND board=p_board
      AND p_place BETWEEN 1 AND CASE kind WHEN 'week' THEN 10 ELSE 20 END
 )
 SELECT jsonb_build_object('periodKind',p_kind,'board',p_board,'place',p_place,'coinExact',coins,
   'coins',floor(coins+0.5)::integer,
   'coinStatus',CASE WHEN coins=trunc(coins) THEN 'exact_integer' ELSE 'approved_half_up' END,
   'items',coalesce((SELECT jsonb_object_agg(key,value::integer-(p_place-1)) FROM jsonb_each_text(items)
             WHERE value::integer>=p_place),'{}'::jsonb),
   'limitedDecoration',CASE WHEN rarity IS NOT NULL THEN jsonb_build_object('rarity',rarity,'board',p_board) END,
   'deliveryStatus','not_issued')
 FROM q
$recipes$;
REVOKE ALL ON FUNCTION farm_v2_rank.rank_reward_recipe(text,text,integer) FROM PUBLIC;
DO $acl$ DECLARE r name;
BEGIN
 FOR r IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','farm_v2_runtime') LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION farm_v2_rank.rank_reward_recipe(text,text,integer) FROM %I',r);
 END LOOP;
END $acl$;

-- Read-only frozen plan. It must not reserve, issue, send, grant or mark delivered
-- until a dedicated Core ranking/achievement sender and entitlement mapping are explicitly approved.
CREATE FUNCTION farm_v2_rank.rank_reward_manifest(p_period bigint)
RETURNS TABLE(board text,place integer,recipient uuid,delivery_key text,plan jsonb)
LANGUAGE sql STABLE STRICT SET search_path=pg_catalog AS $rank_mail$
 SELECT r.board,r.place,r.member_id,
    'farm_v2.rank:'||p.kind||':'||p.cycle_key||':'||r.board||':'||r.place,
    jsonb_build_object(
      'source','farm_v2','mailKind','ranking_reward','retention','transaction','expiresAt',null,
      'periodKind',p.kind,'periodKey',p.cycle_key,'cycleFrom',extract(epoch FROM p.starts_at),
      'cycleUntil',extract(epoch FROM p.ends_at),'board',r.board,'finalPlace',r.place,
      'scoreUnits',r.score_units,'scoreDenominator',CASE r.board WHEN 'total' THEN 1440000 ELSE 1 END,
      'award',a.recipe,'deliveryState','awaiting_rank_mail_authority')
 FROM farm_v2_rank.results r
 JOIN farm_v2_rank.periods p ON p.id=r.period_id
 CROSS JOIN LATERAL (SELECT farm_v2_rank.rank_reward_recipe(p.kind,r.board,r.place) AS recipe) a
 WHERE p.id=p_period AND p.finalized_at IS NOT NULL AND r.member_id IS NOT NULL AND a.recipe IS NOT NULL
 ORDER BY r.board,r.place
$rank_mail$;
REVOKE ALL ON FUNCTION farm_v2_rank.rank_reward_manifest(bigint) FROM PUBLIC;
DO $acl$ DECLARE r name;
BEGIN
 FOR r IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','farm_v2_runtime') LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION farm_v2_rank.rank_reward_manifest(bigint) FROM %I',r);
 END LOOP;
END $acl$;

-- Only the private Farm V2 worker can configure or run this. No job schedule,
-- payout, sender, mail or switches are installed by this migration.
CREATE TABLE farm_v2_rank.rank_settlement_control(
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 enabled boolean NOT NULL DEFAULT false,
 week_launch timestamptz CHECK(week_launch IS NULL OR isfinite(week_launch)),
 season_launch timestamptz CHECK(season_launch IS NULL OR isfinite(season_launch)),
 CHECK(NOT enabled OR week_launch IS NOT NULL AND season_launch IS NOT NULL)
);
INSERT INTO farm_v2_rank.rank_settlement_control DEFAULT VALUES;
CREATE FUNCTION farm_v2_rank.set_rank_settlement_policy(p_on boolean,p_week timestamptz,p_season timestamptz)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog AS $policy$
DECLARE cp farm_v2_rank.rank_settlement_control;
BEGIN
 PERFORM farm_v2_rank.require_fresh_snapshots();
 PERFORM pg_advisory_xact_lock(1712211002,17408);
 SELECT * INTO STRICT cp FROM farm_v2_rank.rank_settlement_control FOR UPDATE;
 IF p_on IS NULL
 OR (p_week IS NOT NULL AND (SELECT starts_at FROM farm_v2_rank.rank_cycle_bounds('week',p_week)) IS DISTINCT FROM p_week)
 OR (p_season IS NOT NULL AND (SELECT starts_at FROM farm_v2_rank.rank_cycle_bounds('season',p_season)) IS DISTINCT FROM p_season)
 THEN RAISE EXCEPTION 'Farm V2 settlement cutover is not an approved Taiwan boundary' USING ERRCODE='22023'; END IF;
 IF (cp.week_launch IS NOT NULL AND p_week IS NOT NULL AND cp.week_launch<>p_week)
 OR (cp.season_launch IS NOT NULL AND p_season IS NOT NULL AND cp.season_launch<>p_season)
 THEN RAISE EXCEPTION 'Farm V2 settlement cutover is immutable' USING ERRCODE='55000'; END IF;
 UPDATE farm_v2_rank.rank_settlement_control SET enabled=p_on,week_launch=coalesce(cp.week_launch,p_week),season_launch=coalesce(cp.season_launch,p_season);
END $policy$;
CREATE FUNCTION farm_v2_rank.run_rank_settlement_tick(p_at timestamptz)
RETURNS TABLE(cycle_kind text,cycle_key text,outcome text)
LANGUAGE plpgsql SET search_path=pg_catalog AS $tick$
DECLARE gate farm_v2_rank.rank_settlement_control; cfg record; row_window record; src record;
        current_window record; cursor_at timestamptz; attempts integer;
BEGIN
 PERFORM farm_v2_rank.require_fresh_snapshots();
 IF p_at IS NULL OR NOT isfinite(p_at) OR p_at>clock_timestamp()
  THEN RAISE EXCEPTION 'Farm V2 settlement requires a valid current or past clock' USING ERRCODE='22023'; END IF;
 IF NOT pg_try_advisory_xact_lock(1712211002,17425) THEN RETURN; END IF;
 -- Serializes with existing record_score/finalize/gates using their own lifecycle lock.
 PERFORM pg_advisory_xact_lock(1712211002,17408);
 SELECT * INTO STRICT gate FROM farm_v2_rank.rank_settlement_control;
 IF NOT gate.enabled OR NOT (SELECT scoring_enabled FROM farm_v2_rank.control) THEN RETURN; END IF;
 FOR cfg IN SELECT * FROM (VALUES ('week'::text,gate.week_launch),('season'::text,gate.season_launch)) d(kind,start_date) LOOP
  SELECT * INTO STRICT current_window FROM farm_v2_rank.rank_cycle_bounds(cfg.kind,p_at);
  SELECT coalesce(max(p.ends_at),cfg.start_date) INTO cursor_at FROM farm_v2_rank.periods p WHERE p.kind=cfg.kind AND p.starts_at>=cfg.start_date;
  attempts:=0;
  WHILE cursor_at<=current_window.ends_at AND attempts<8 LOOP
   SELECT * INTO STRICT row_window FROM farm_v2_rank.rank_cycle_bounds(cfg.kind,cursor_at);
   IF row_window.starts_at<>cursor_at THEN
     RAISE EXCEPTION 'Farm V2 existing cycle is not canonical; no replacement attempted' USING ERRCODE='55000'; END IF;
   PERFORM farm_v2_rank.define_period(cfg.kind,row_window.cycle_key,row_window.starts_at,row_window.ends_at);
   cycle_kind:=cfg.kind; cycle_key:=row_window.cycle_key; outcome:='registered'; RETURN NEXT;
   cursor_at:=row_window.ends_at; attempts:=attempts+1;
  END LOOP;
 END LOOP;
 FOR src IN SELECT p.id,p.kind,p.cycle_key FROM farm_v2_rank.periods p
  WHERE p.finalized_at IS NULL AND p.ends_at<=p_at
    AND p.starts_at>=CASE p.kind WHEN 'week' THEN gate.week_launch ELSE gate.season_launch END
  ORDER BY p.ends_at,p.id LIMIT 16
 LOOP
  cycle_kind:=src.kind; cycle_key:=src.cycle_key;
  BEGIN
   outcome:=CASE WHEN farm_v2_rank.finalize(src.id) THEN 'finalized' ELSE 'already_finalized' END;
  EXCEPTION WHEN object_not_in_prerequisite_state THEN
   outcome:='pending_source';
  END;
  RETURN NEXT;
 END LOOP;
END $tick$;
REVOKE ALL ON farm_v2_rank.rank_settlement_control FROM PUBLIC;
REVOKE ALL ON FUNCTION farm_v2_rank.set_rank_settlement_policy(boolean,timestamptz,timestamptz),
 farm_v2_rank.run_rank_settlement_tick(timestamptz) FROM PUBLIC;
DO $acl$ DECLARE r name;
BEGIN
 FOR r IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','farm_v2_runtime') LOOP
  EXECUTE format('REVOKE ALL ON farm_v2_rank.rank_settlement_control FROM %I',r);
  EXECUTE format('REVOKE ALL ON FUNCTION farm_v2_rank.set_rank_settlement_policy(boolean,timestamptz,timestamptz), farm_v2_rank.run_rank_settlement_tick(timestamptz) FROM %I',r);
 END LOOP;
END $acl$;

-- Private frozen Farm V2 intents. Never accept externally supplied mail or assets.
CREATE TABLE farm_v2_rank.reward_mail_control(
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),send_enabled boolean NOT NULL DEFAULT false,
 claim_enabled boolean NOT NULL DEFAULT false,CHECK(NOT send_enabled OR claim_enabled)
);
INSERT INTO farm_v2_rank.reward_mail_control DEFAULT VALUES;
CREATE TABLE farm_v2_rank.reward_mail_intents(
 delivery_key text PRIMARY KEY CHECK(char_length(delivery_key)<=180),
 recipient uuid NOT NULL REFERENCES farm_v2_rank.participants(member_id),
 mail_kind text NOT NULL CHECK(mail_kind IN ('ranking_reward','achievement_reward')),
 subject text NOT NULL CHECK(char_length(subject) BETWEEN 1 AND 160),
 body text NOT NULL CHECK(char_length(body) BETWEEN 1 AND 8000),
 bundle jsonb NOT NULL CHECK(jsonb_typeof(bundle)='object' AND bundle<>'{}'::jsonb),
 available_at timestamptz NOT NULL CHECK(isfinite(available_at))
);
CREATE TRIGGER keep_farm_rank_mail_intent BEFORE UPDATE OR DELETE ON farm_v2_rank.reward_mail_intents
 FOR EACH ROW EXECUTE FUNCTION farm_v2_rank.keep_history();
CREATE TRIGGER keep_farm_rank_mail_intent_truncate BEFORE TRUNCATE ON farm_v2_rank.reward_mail_intents
 FOR EACH STATEMENT EXECUTE FUNCTION farm_v2_rank.keep_history();
ALTER TABLE farm_v2_rank.reward_mail_control ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_rank.reward_mail_intents ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION farm_v2_rank.set_reward_mail_policy(p_send boolean,p_claim boolean) RETURNS void
LANGUAGE sql VOLATILE SET search_path=pg_catalog AS $policy$
 UPDATE farm_v2_rank.reward_mail_control SET send_enabled=p_send,claim_enabled=p_claim
$policy$;

-- Read by the central enqueue validator; neither role nor 'farm_v2' text alone
-- authorizes a new type. Match the operator-frozen intent and exact bundle.
CREATE FUNCTION farm_v2_rank.authorize_reward_mail(
 p_user uuid,p_key text,p_kind text,p_subject text,p_body text,p_attachments jsonb,
 p_retention text,p_available_at timestamptz,p_expires_at timestamptz
) RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $author$
 SELECT EXISTS(
  SELECT FROM farm_v2_rank.reward_mail_intents i,farm_v2_rank.reward_mail_control c
  WHERE c.send_enabled AND c.claim_enabled AND i.recipient=p_user AND i.delivery_key=p_key
    AND i.mail_kind=p_kind AND i.subject=p_subject AND i.body=p_body AND i.available_at=p_available_at
    AND p_attachments='[{"assetKey":"farm_v2.rank_reward_bundle_v1","quantity":1}]'::jsonb
    AND p_retention='transaction' AND p_expires_at IS NULL
 )
$author$;

CREATE FUNCTION farm_v2_rank.frozen_reward_bundle(p_delivery_key text)
RETURNS TABLE(recipient uuid,mail_kind text,subject text,bundle jsonb)
LANGUAGE plpgsql STABLE STRICT SET search_path=pg_catalog AS $bundle$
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
END $bundle$;

CREATE FUNCTION farm_v2_rank.queue_frozen_reward_mail(p_delivery_key text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $queue$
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
END $queue$;

REVOKE ALL ON farm_v2_rank.reward_mail_control,farm_v2_rank.reward_mail_intents FROM PUBLIC;
REVOKE ALL ON FUNCTION farm_v2_rank.set_reward_mail_policy(boolean,boolean),
 farm_v2_rank.authorize_reward_mail(uuid,text,text,text,text,jsonb,text,timestamptz,timestamptz),
 farm_v2_rank.frozen_reward_bundle(text),farm_v2_rank.queue_frozen_reward_mail(text) FROM PUBLIC;
DO $acl$ DECLARE r name;
BEGIN
 FOR r IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','farm_v2_runtime') LOOP
   EXECUTE format('REVOKE ALL ON farm_v2_rank.reward_mail_control,farm_v2_rank.reward_mail_intents FROM %I',r);
   EXECUTE format('REVOKE ALL ON FUNCTION farm_v2_rank.set_reward_mail_policy(boolean,boolean), farm_v2_rank.authorize_reward_mail(uuid,text,text,text,text,jsonb,text,timestamptz,timestamptz), farm_v2_rank.frozen_reward_bundle(text),farm_v2_rank.queue_frozen_reward_mail(text) FROM %I',r);
 END LOOP;
END $acl$;

-- Private single-attachment grants. All child grants are in the existing Core
-- attachment savepoint: a late refusal rolls back every piece of the bundle.
CREATE TABLE farm_v2_rank.reward_mail_grants(
 attachment_id uuid PRIMARY KEY REFERENCES core.mail_attachments(id) ON DELETE RESTRICT,
 delivery_key text NOT NULL UNIQUE REFERENCES farm_v2_rank.reward_mail_intents(delivery_key) ON DELETE RESTRICT,
 recipient uuid NOT NULL REFERENCES farm_v2_rank.participants(member_id),
 bundle jsonb NOT NULL CHECK(jsonb_typeof(bundle)='object'),
 granted_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE farm_v2_rank.reward_mail_rights(
 delivery_key text NOT NULL REFERENCES farm_v2_rank.reward_mail_grants(delivery_key) ON DELETE RESTRICT,
 recipient uuid NOT NULL REFERENCES farm_v2_rank.participants(member_id),
 asset_key text NOT NULL CHECK(asset_key IN ('badge','limitedDecoration','randomMysticPotVoucher','randomEarthPotVoucher','randomHeavenPotVoucher')),
 quantity integer NOT NULL CHECK(quantity BETWEEN 1 AND 2),
 detail jsonb NOT NULL CHECK(jsonb_typeof(detail)='object'),
 PRIMARY KEY(delivery_key,asset_key)
);
ALTER TABLE farm_v2_rank.reward_mail_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_rank.reward_mail_rights ENABLE ROW LEVEL SECURITY;
DO $guards$
DECLARE tab text;
BEGIN
 FOR tab IN SELECT unnest(ARRAY['reward_mail_grants','reward_mail_rights']) LOOP
  EXECUTE format('CREATE TRIGGER immutable_rank_claim BEFORE UPDATE OR DELETE ON farm_v2_rank.%I FOR EACH ROW EXECUTE FUNCTION farm_v2_rank.keep_history()',tab);
  EXECUTE format('CREATE TRIGGER immutable_rank_claim_truncate BEFORE TRUNCATE ON farm_v2_rank.%I FOR EACH STATEMENT EXECUTE FUNCTION farm_v2_rank.keep_history()',tab);
 END LOOP;
END $guards$;

CREATE FUNCTION farm_v2_rewards.rank_inbox_grant(p_actor uuid,p_attachment uuid,p_asset_key text,p_quantity integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $claim$
DECLARE intent farm_v2_rank.reward_mail_intents; material text; stock text; req text; decor_name text;
        w jsonb; work jsonb; items jsonb; mat jsonb; seeds jsonb; deco jsonb; prev jsonb;
        one record; max_units integer; qty integer; existing bigint; coins integer; result jsonb;
BEGIN
 IF p_actor IS NULL OR auth.uid() IS DISTINCT FROM p_actor
 OR p_asset_key IS DISTINCT FROM 'farm_v2.rank_reward_bundle_v1' OR p_quantity IS DISTINCT FROM 1
 OR NOT EXISTS(SELECT FROM farm_v2_rank.reward_mail_control WHERE claim_enabled)
 THEN RAISE EXCEPTION 'FARM_RANK_MAIL_UNAUTHORIZED' USING ERRCODE='42501'; END IF;
 SELECT q.* INTO intent FROM core.mail_attachments a
 JOIN core.mail_messages m ON m.notification_id=a.message_id
 JOIN core.users u ON u.id=m.recipient_core_id
 JOIN platform.notifications n ON n.id=a.message_id AND n.user_id=u.id
 JOIN farm_v2_rank.reward_mail_intents q ON q.delivery_key=m.source_key AND q.recipient=u.auth_user_id AND q.mail_kind=m.kind
 WHERE a.id=p_attachment AND a.claimed_at IS NULL AND a.asset_key=p_asset_key AND a.quantity=p_quantity
   AND m.source='farm_v2' AND m.kind IN ('ranking_reward','achievement_reward') AND m.retention='transaction'
   AND n.deleted_at IS NULL AND n.available_at<=clock_timestamp() AND n.expires_at IS NULL
   AND n.title=q.subject AND n.message=q.body AND u.status='active' AND q.recipient=p_actor
 FOR UPDATE OF a;
 IF NOT FOUND THEN RAISE EXCEPTION 'FARM_RANK_MAIL_NOT_OWNED' USING ERRCODE='42501'; END IF;
 IF public.farm_v2_resolve_verified_wallet_owner(p_actor::text) IS DISTINCT FROM p_actor
 THEN RAISE EXCEPTION 'FARM_RANK_MAIL_UNVERIFIED_ACTOR' USING ERRCODE='42501'; END IF;
 SELECT warehouse_state INTO w FROM public.farm_v2_player_state WHERE user_id=p_actor::text FOR UPDATE;
 IF NOT FOUND OR jsonb_typeof(w) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'FARM_RANK_MAIL_WAREHOUSE_UNAVAILABLE'; END IF;
 IF EXISTS(SELECT FROM public.farm_v2_mutation g WHERE g.user_id=p_actor::text AND
   g.transaction_state IN ('PENDING','WALLET_PENDING','WALLET_APPLIED','COMPENSATING') AND g.wallet_transaction->'assetPlan' IS NOT NULL)
 THEN RAISE EXCEPTION 'WORKSHOP_RECOVERY_REQUIRED'; END IF;
 req:='rank-mail-v1:'||p_attachment::text;
 IF EXISTS(SELECT FROM farm_v2_rank.reward_mail_grants g WHERE g.delivery_key=intent.delivery_key)
 THEN RAISE EXCEPTION 'FARM_RANK_MAIL_RECEIPT_ALREADY_EXISTS'; END IF;
 INSERT INTO farm_v2_rank.reward_mail_grants(attachment_id,delivery_key,recipient,bundle)
 VALUES(p_attachment,intent.delivery_key,p_actor,intent.bundle);
 items:=CASE intent.bundle->>'source' WHEN 'rank' THEN
   (intent.bundle#>'{award,items}')||jsonb_build_object('coins',intent.bundle#>'{award,coins}')
   ELSE intent.bundle#>'{award,resources}' END;
 work:=coalesce(nullif(w->'workshop','null'::jsonb),'{}'::jsonb);
 IF jsonb_typeof(items) IS DISTINCT FROM 'object' OR jsonb_typeof(work) IS DISTINCT FROM 'object'
 THEN RAISE EXCEPTION 'FARM_RANK_MAIL_INVALID_BUNDLE'; END IF;
 mat:=coalesce(nullif(work->'materials','null'::jsonb),'{}'::jsonb);
 IF jsonb_typeof(mat) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'FARM_RANK_MAIL_MATERIAL_STORE_INVALID'; END IF;
 seeds:=coalesce(nullif(w->'seeds','null'::jsonb),'{}'::jsonb);
 IF jsonb_typeof(seeds) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'FARM_RANK_MAIL_SEED_STORE_INVALID'; END IF;
 FOR one IN SELECT key,value FROM jsonb_each(items) ORDER BY key LOOP
   max_units:=CASE one.key WHEN 'coins' THEN 5000 WHEN 'crystals' THEN 20 WHEN 'spiritSand' THEN 240 WHEN 'jade' THEN 240
     WHEN 'chaosSeed' THEN 10 WHEN 'doubleHarvest' THEN 20 WHEN 'instantHarvest' THEN 20 WHEN 'farmProtection' THEN 30
     WHEN 'randomMysticPotVoucher' THEN 2 WHEN 'randomEarthPotVoucher' THEN 2 WHEN 'randomHeavenPotVoucher' THEN 2 END;
   IF max_units IS NULL OR jsonb_typeof(one.value) <> 'number' OR one.value::text!~'^[0-9]{1,5}$'
      OR one.value::text::integer>max_units THEN RAISE EXCEPTION 'FARM_RANK_MAIL_UNAPPROVED_REWARD'; END IF;
   qty:=one.value::text::integer; IF qty=0 THEN CONTINUE; END IF;
   IF one.key='coins' THEN
     -- Production and Preview both have FARM_V2_LOCAL_COINS_ENABLED=1.
     -- No Core coin or other app balance is touched.
     INSERT INTO farm_v2_bank.wallets(user_id) VALUES(p_actor) ON CONFLICT(user_id) DO NOTHING;
     SELECT balance INTO STRICT coins FROM farm_v2_bank.wallets WHERE user_id=p_actor FOR UPDATE;
     IF coins>2147483647-qty THEN RAISE EXCEPTION 'FARM_RANK_MAIL_COIN_OVERFLOW'; END IF;
     INSERT INTO farm_v2_bank.ledger(user_id,request_key,amount,direction,reason,reference)
      VALUES(p_actor,'op:'||req,qty,'credit','farm_v2_rank_mail_reward',intent.delivery_key);
     UPDATE farm_v2_bank.wallets SET balance=coins+qty,updated_at=clock_timestamp() WHERE user_id=p_actor;
   ELSIF one.key='crystals' THEN
     result:=public.core_wallet_apply_transaction(p_actor,qty,'crystal','credit',req||':crystal',
      'farm_v2_rank_mail_reward',p_attachment::text,'farm_v2_rank_mail',NULL);
     IF result->>'result_status' IS DISTINCT FROM 'created' OR result#>>'{transaction,free_crystal_amount}' IS DISTINCT FROM qty::text
       OR result#>>'{transaction,paid_crystal_amount}' IS DISTINCT FROM '0'
      THEN RAISE EXCEPTION 'FARM_RANK_MAIL_FREE_CRYSTAL_REFUSED'; END IF;
   ELSIF one.key IN ('spiritSand','jade','chaosSeed') THEN
     material:=CASE one.key WHEN 'spiritSand' THEN '蘊靈砂' WHEN 'jade' THEN '九霄玉髓' ELSE '6' END;
     prev:=CASE WHEN one.key='chaosSeed' THEN seeds->material ELSE mat->material END;
     IF prev IS NOT NULL AND (jsonb_typeof(prev)<>'number' OR prev::text!~'^[0-9]{1,10}$')
     THEN RAISE EXCEPTION 'FARM_RANK_MAIL_INVENTORY_NUMERIC'; END IF;
     existing:=coalesce(prev::text::bigint,0);
     IF existing>2147483647-qty THEN RAISE EXCEPTION 'FARM_RANK_MAIL_INVENTORY_OVERFLOW'; END IF;
     IF one.key='chaosSeed' THEN seeds:=jsonb_set(seeds,ARRAY[material],to_jsonb(existing+qty));
     ELSE mat:=jsonb_set(mat,ARRAY[material],to_jsonb(existing+qty)); END IF;
   ELSIF one.key IN ('doubleHarvest','instantHarvest','farmProtection') THEN
     stock:=CASE one.key WHEN 'doubleHarvest' THEN 'double_harvest' WHEN 'instantHarvest' THEN 'instant_harvest' ELSE 'farm_protection_1h' END;
     INSERT INTO public.farm_v2_consumable_balances(user_id,item_id,quantity) VALUES(p_actor::text,stock,0)
       ON CONFLICT(user_id,item_id) DO NOTHING;
     SELECT quantity INTO STRICT existing FROM public.farm_v2_consumable_balances WHERE user_id=p_actor::text AND item_id=stock FOR UPDATE;
     IF existing>2147483647-qty THEN RAISE EXCEPTION 'FARM_RANK_MAIL_CONSUMABLE_OVERFLOW'; END IF;
     INSERT INTO public.farm_v2_consumable_ledger(user_id,item_id,quantity,source_type,source_key)
       VALUES(p_actor::text,stock,qty,'farm_rank_mail_v1',p_attachment::text);
     UPDATE public.farm_v2_consumable_balances SET quantity=(existing+qty)::integer,updated_at=clock_timestamp()
       WHERE user_id=p_actor::text AND item_id=stock;
   ELSE
     INSERT INTO farm_v2_rank.reward_mail_rights(delivery_key,recipient,asset_key,quantity,detail)
     VALUES(intent.delivery_key,p_actor,one.key,qty,jsonb_build_object('source',intent.bundle->>'source'));
   END IF;
 END LOOP;
 IF intent.bundle#>'{award,badge}' IS NOT NULL THEN
   INSERT INTO farm_v2_rank.reward_mail_rights(delivery_key,recipient,asset_key,quantity,detail)
   VALUES(intent.delivery_key,p_actor,'badge',1,intent.bundle#>'{award,badge}');
 END IF;
 decor_name:=coalesce(intent.bundle#>>'{award,decoration,label}',intent.bundle#>>'{award,previewDecoration}',
   CASE WHEN intent.bundle#>>'{award,limitedDecoration,rarity}' IS NOT NULL THEN
      concat(intent.bundle#>>'{detail,periodKey}','・',intent.subject,'・',intent.bundle#>>'{award,limitedDecoration,rarity}','品限定陳設') END);
 IF decor_name IS NOT NULL THEN
  deco:=coalesce(nullif(work->'limitedDecor','null'::jsonb),'[]'::jsonb);
  IF jsonb_typeof(deco) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'FARM_RANK_MAIL_DECOR_STORE_INVALID'; END IF;
  INSERT INTO farm_v2_rank.reward_mail_rights(delivery_key,recipient,asset_key,quantity,detail)
  VALUES(intent.delivery_key,p_actor,'limitedDecoration',1,jsonb_build_object('name',decor_name,'source',intent.bundle->>'source'));
  work:=jsonb_set(work,'{limitedDecor}',deco||jsonb_build_array(jsonb_build_object(
    'id','rank-mail:'||p_attachment::text,'name',decor_name,'acquiredAt',floor(extract(epoch FROM clock_timestamp())*1000),
    'source',intent.bundle->>'source')));
 END IF;
 work:=jsonb_set(work,'{materials}',mat);
 w:=jsonb_set(jsonb_set(w,'{seeds}',seeds),'{workshop}',work);
 UPDATE public.farm_v2_player_state SET warehouse_state=w,updated_at=greatest(updated_at,clock_timestamp())
  WHERE user_id=p_actor::text;
END $claim$;

REVOKE ALL ON farm_v2_rank.reward_mail_grants,farm_v2_rank.reward_mail_rights FROM PUBLIC;
REVOKE ALL ON FUNCTION farm_v2_rewards.rank_inbox_grant(uuid,uuid,text,integer) FROM PUBLIC;
DO $acl$ DECLARE r name;
BEGIN
 FOR r IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','farm_v2_runtime') LOOP
 EXECUTE format('REVOKE ALL ON farm_v2_rank.reward_mail_grants,farm_v2_rank.reward_mail_rights FROM %I',r);
 EXECUTE format('REVOKE ALL ON FUNCTION farm_v2_rewards.rank_inbox_grant(uuid,uuid,text,integer) FROM %I',r);
 END LOOP;
END $acl$;

-- Approved Farm V2-only new asset; no routing or authentication changes.
INSERT INTO core.mail_asset_catalog(asset_key,provider,allowed_source,max_quantity,name,icon_path)
 VALUES ('farm_v2.rank_reward_bundle_v1','farm_v2','farm_v2',1,'乾坤福田獎勵','/farm-v2/images/farm/qiankun-bag.webp');
CREATE OR REPLACE FUNCTION core.inbox_enqueue(p_recipient uuid, p_source text, p_source_key text, p_kind text, p_subject text, p_body text, p_attachments jsonb, p_retention text DEFAULT 'normal'::text, p_available_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_expires_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE recipient uuid; existing_record core.mail_messages%ROWTYPE; n uuid; item jsonb; a core.mail_asset_catalog%ROWTYPE;
 normalized jsonb; fingerprint jsonb; effective_at timestamptz:=coalesce(p_available_at,statement_timestamp());
BEGIN
 IF p_recipient IS NULL OR p_source IS NULL OR p_source NOT IN ('farm_v2','admin')
 OR p_source_key IS NULL OR char_length(p_source_key)>180 OR btrim(p_source_key)='' OR p_source_key<>btrim(p_source_key)
 OR p_kind IS NULL OR p_kind NOT IN ('system_notice','cycle_reward','event_reward','ranking_reward','achievement_reward','official_gift','compensation','personal_notice')
 OR (p_source='farm_v2' AND p_kind<>'cycle_reward' AND (
  p_kind NOT IN ('ranking_reward','achievement_reward')
  OR NOT farm_v2_rank.authorize_reward_mail(p_recipient,p_source_key,p_kind,p_subject,p_body,p_attachments,p_retention,p_available_at,p_expires_at)))
 OR p_subject IS NULL OR btrim(p_subject)='' OR char_length(p_subject)>160
 OR p_body IS NULL OR btrim(p_body)='' OR char_length(p_body)>8000
 OR p_retention IS NULL OR p_retention NOT IN ('normal','transaction')
 OR (p_available_at IS NOT NULL AND NOT isfinite(p_available_at))
 OR (p_expires_at IS NOT NULL AND (NOT isfinite(p_expires_at) OR p_expires_at<=effective_at))
 OR jsonb_typeof(p_attachments) IS DISTINCT FROM 'array'
 THEN RAISE EXCEPTION 'INBOX_INVALID_MESSAGE' USING ERRCODE='22023'; END IF;
 IF jsonb_array_length(p_attachments)>10 THEN RAISE EXCEPTION 'INBOX_ATTACHMENT_LIMIT' USING ERRCODE='22023'; END IF;
 SELECT u.id INTO recipient FROM core.users u WHERE u.auth_user_id=p_recipient AND u.status='active';
 IF recipient IS NULL THEN RAISE EXCEPTION 'INBOX_UNKNOWN_RECIPIENT' USING ERRCODE='22023'; END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(p_attachments) LOOP
  IF jsonb_typeof(item) IS DISTINCT FROM 'object' OR NOT (item ?& ARRAY['assetKey','quantity'])
  OR (SELECT count(*) FROM jsonb_object_keys(item))<>2
  OR jsonb_typeof(item->'assetKey') IS DISTINCT FROM 'string'
  OR jsonb_typeof(item->'quantity') IS DISTINCT FROM 'number'
  OR (item->>'quantity') !~ '^[1-9][0-9]{0,8}$'
  THEN RAISE EXCEPTION 'INBOX_INVALID_ATTACHMENT' USING ERRCODE='22023'; END IF;
  SELECT * INTO a FROM core.mail_asset_catalog x WHERE x.asset_key=item->>'assetKey' AND x.allowed_source=p_source;
  IF NOT FOUND OR (item->>'quantity')::integer>a.max_quantity
   OR (item->>'assetKey'='farm_v2.rank_reward_bundle_v1' AND (p_source IS DISTINCT FROM 'farm_v2' OR p_kind NOT IN ('ranking_reward','achievement_reward'))) THEN RAISE EXCEPTION 'INBOX_ATTACHMENT_NOT_AUTHORIZED' USING ERRCODE='22023'; END IF;
 END LOOP;
 SELECT coalesce(jsonb_agg(x ORDER BY x->>'assetKey'),'[]'::jsonb) INTO normalized FROM jsonb_array_elements(p_attachments) x;
 IF (SELECT count(DISTINCT (x->>'assetKey')) FROM jsonb_array_elements(normalized) x)<>jsonb_array_length(normalized)
 THEN RAISE EXCEPTION 'INBOX_DUPLICATE_ATTACHMENT_KEY' USING ERRCODE='22023'; END IF;
 fingerprint:=jsonb_build_object('sha256',encode(sha256(convert_to(jsonb_build_object('kind',p_kind,'subject',btrim(p_subject),'body',p_body,'attachments',normalized,
    'retention',p_retention,'available',extract(epoch FROM p_available_at),'expires',extract(epoch FROM p_expires_at))::text,'UTF8')),'hex'));
 -- All senders, including background retries, share the same narrow event lock.
 PERFORM pg_advisory_xact_lock(hashtextextended('core.inbox.enqueue:'||recipient::text||':'||p_source||':'||p_source_key,0));
 SELECT * INTO existing_record FROM core.mail_messages m WHERE m.recipient_core_id=recipient AND m.source=p_source AND m.source_key=p_source_key;
 IF FOUND THEN
  IF existing_record.signature IS DISTINCT FROM fingerprint THEN RAISE EXCEPTION 'INBOX_EVENT_PAYLOAD_MISMATCH' USING ERRCODE='22023'; END IF;
  RETURN existing_record.notification_id;
 END IF;
 INSERT INTO platform.notifications(user_id,notification_type,source_domain,title,message,status,available_at,expires_at)
 VALUES(recipient,'inbox.'||p_kind,'core_inbox',btrim(p_subject),p_body,'available',effective_at,p_expires_at)
 RETURNING id INTO n;
 INSERT INTO core.mail_messages(notification_id,recipient_core_id,source,source_key,kind,retention,signature)
 VALUES(n,recipient,p_source,p_source_key,p_kind,p_retention,fingerprint);
 INSERT INTO core.mail_attachments(message_id,asset_key,quantity)
 SELECT n,x->>'assetKey',(x->>'quantity')::integer FROM jsonb_array_elements(normalized) x;
 RETURN n;
END $function$;

CREATE OR REPLACE FUNCTION public.inbox_action(p_action text, p_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE actor uuid; auth_actor uuid:=auth.uid(); at_time timestamptz:=statement_timestamp(); pending bigint;
 f record; a record; ok int:=0; failures int:=0; status text:='ok';
BEGIN
 SELECT u.id INTO actor FROM core.users u WHERE u.auth_user_id=auth_actor AND u.status='active';
 IF actor IS NULL THEN RETURN jsonb_build_object('status','unavailable'); END IF;
 IF p_action IS NULL OR p_action NOT IN ('read','read_all','claim','claim_all','delete')
 OR (p_action IN ('read','claim','delete')) IS DISTINCT FROM (p_id IS NOT NULL)
 THEN RETURN jsonb_build_object('status','invalid'); END IF;
 -- This narrow per-owner ordering prevents a client bulk/single/delete race.
 PERFORM pg_advisory_xact_lock(hashtextextended('core.inbox.member:'||actor::text,0));
 IF p_id IS NOT NULL THEN
  SELECT * INTO f FROM core.inbox_feed(actor,at_time) e WHERE e.id=p_id;
  IF NOT FOUND THEN status:='not_found'; END IF;
 END IF;
 IF status='ok' AND p_action IN('read','read_all') THEN
  UPDATE platform.notifications n SET read_at=at_time,status='read'
  FROM core.inbox_feed(actor,at_time) t
  WHERE n.id=t.id AND n.read_at IS NULL AND (p_id IS NULL OR n.id=p_id);
  status:='read';
 ELSIF status='ok' AND p_action='delete' THEN
  IF f.has_open THEN status:='attachment_unclaimed';
  ELSIF f.read_at IS NULL THEN status:='read_required';
  ELSE
   UPDATE platform.notifications SET deleted_at=at_time WHERE id=p_id AND user_id=actor;
   status:='deleted';
  END IF;
 ELSIF status='ok' AND p_action IN('claim','claim_all') THEN
  FOR a IN SELECT at.id,at.asset_key,at.quantity,at.message_id,c.provider
    FROM core.inbox_feed(actor,at_time) e JOIN core.mail_attachments at ON at.message_id=e.id
    JOIN core.mail_asset_catalog c ON c.asset_key=at.asset_key
   WHERE at.claimed_at IS NULL AND (p_id IS NULL OR at.message_id=p_id)
   ORDER BY e.shown_at,at.message_id,at.asset_key FOR UPDATE OF at LOOP
   BEGIN
    -- An adapter must commit or abort in this transaction (never via network calls).
    -- Apply the grant BEFORE marking claimed so a periodic cap still counts this attachment.
    IF a.provider='farm_v2' AND a.asset_key='farm_v2.rank_reward_bundle_v1'
       AND to_regprocedure('farm_v2_rewards.rank_inbox_grant(uuid,uuid,text,integer)') IS NOT NULL THEN
      EXECUTE 'SELECT farm_v2_rewards.rank_inbox_grant($1,$2,$3,$4)' USING auth_actor,a.id,a.asset_key,a.quantity;
    ELSIF a.provider='farm_v2' AND to_regprocedure('farm_v2_rewards.inbox_grant(uuid,uuid,text,integer)') IS NOT NULL THEN
      EXECUTE 'SELECT farm_v2_rewards.inbox_grant($1,$2,$3,$4)' USING auth_actor,a.id,a.asset_key,a.quantity;
    ELSE RAISE EXCEPTION 'INBOX_GRANT_ADAPTER_UNAVAILABLE';
    END IF;
    UPDATE core.mail_attachments SET claimed_at=clock_timestamp() WHERE id=a.id AND claimed_at IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'INBOX_CLAIM_ORDER_VIOLATION'; END IF;
    UPDATE platform.notifications SET read_at=at_time,status='read' WHERE id=a.message_id AND user_id=actor AND read_at IS NULL;
    ok:=ok+1;
   EXCEPTION WHEN OTHERS THEN
    -- PL/pgSQL rolls back every statement in the failed attachment's savepoint.
    INSERT INTO core.mail_claim_failures(attachment_id,failure_state) VALUES(a.id,SQLSTATE);
    failures:=failures+1;
   END;
  END LOOP;
  status:=CASE WHEN failures>0 THEN 'partial_failure' WHEN ok>0 THEN 'claimed' ELSE 'claim_not_required' END;
 END IF;
 SELECT count(*) INTO pending FROM core.inbox_feed(actor,clock_timestamp()) e WHERE e.read_at IS NULL OR e.has_open;
 RETURN jsonb_build_object('status',status,'pendingCount',pending,'claimed',ok,'failed',failures);
END $function$;

-- Farm API scheduler calls this only with its standing Vercel cron authority.
-- Normal gameplay, login, other apps and admin letters never reach this path.
CREATE FUNCTION public.farm_v2_rank_mail_maintenance()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $worker$
DECLARE plan record; status record; n_created int:=0;n_finished int:=0;n_waiting int:=0;n_sent int:=0;n_failed int:=0;
BEGIN
 IF NOT EXISTS(SELECT FROM farm_v2_rank.rank_settlement_control WHERE enabled)
    AND NOT EXISTS(SELECT FROM farm_v2_rank.reward_mail_control WHERE send_enabled AND claim_enabled)
 THEN RETURN jsonb_build_object('status','paused'); END IF;
 IF NOT pg_try_advisory_xact_lock(1712211002,17525) THEN RETURN jsonb_build_object('status','busy'); END IF;
 FOR status IN SELECT * FROM farm_v2_rank.run_rank_settlement_tick(clock_timestamp()) LOOP
   n_created:=n_created+CASE status.outcome WHEN 'registered' THEN 1 ELSE 0 END;
   n_finished:=n_finished+CASE status.outcome WHEN 'finalized' THEN 1 ELSE 0 END;
   n_waiting:=n_waiting+CASE status.outcome WHEN 'pending_source' THEN 1 ELSE 0 END;
 END LOOP;
 IF EXISTS(SELECT FROM farm_v2_rank.reward_mail_control WHERE send_enabled AND claim_enabled)
 AND EXISTS(SELECT FROM farm_v2_rank.control WHERE reward_enabled) THEN
  FOR plan IN
   WITH eligible AS (
    SELECT 'farm_v2.rank:'||p.kind||':'||p.cycle_key||':'||s.board||':'||s.place AS k,p.finalized_at AS t
    FROM farm_v2_rank.results s JOIN farm_v2_rank.periods p ON p.id=s.period_id
    WHERE p.finalized_at IS NOT NULL AND s.member_id IS NOT NULL
    UNION ALL
    SELECT 'farm_v2.peak:'||a.achievement_key||':'||a.member_id AS k,a.earned_at AS t FROM farm_v2_rank.achievements a
    UNION ALL
    SELECT m.delivery_key,m.earned_at FROM farm_v2_rank.merit_pending_realms m
   )
   SELECT q.k FROM eligible q
   WHERE NOT EXISTS(SELECT FROM farm_v2_rank.reward_mail_intents p WHERE p.delivery_key=q.k)
   ORDER BY q.t,q.k LIMIT 50
  LOOP
   BEGIN
    IF farm_v2_rank.queue_frozen_reward_mail(plan.k) IS NOT NULL THEN n_sent:=n_sent+1; ELSE n_failed:=n_failed+1; END IF;
   EXCEPTION WHEN OTHERS THEN
    -- The intent and real notification are in one savepoint. Retry can safely
    -- repair a bad recipient without writing a second mailbox entry.
    n_failed:=n_failed+1;
   END;
  END LOOP;
 END IF;
 RETURN jsonb_build_object('status','ready','registered',n_created,'finalized',n_finished,'pending',n_waiting,'queued',n_sent,'failed',n_failed);
END $worker$;
REVOKE ALL ON FUNCTION public.farm_v2_rank_mail_maintenance() FROM PUBLIC;
DO $acl$ DECLARE r name;
BEGIN
 FOR r IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','farm_v2_runtime') LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION public.farm_v2_rank_mail_maintenance() FROM %I',r);
 END LOOP;
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='farm_v2_runtime') THEN
  GRANT EXECUTE ON FUNCTION public.farm_v2_rank_mail_maintenance() TO farm_v2_runtime;
 END IF;
END $acl$;
$exact_mail_0025$;
BEGIN
 IF current_database()<>'postgres' OR current_setting('transaction_read_only')<>'off'
 OR (SELECT oid FROM pg_database WHERE datname=current_database()) IS DISTINCT FROM '5'::oid
 OR current_user IN ('farm_v2_runtime','anon','authenticated','service_role')
 OR NOT has_database_privilege(current_database(),'CREATE')
 OR NOT has_function_privilege(current_user,'pg_catalog.pg_control_system()','EXECUTE')
 OR to_regclass('public.farm_v2_player_state') IS NULL OR to_regclass('public.farm_v2_land') IS NULL
 OR to_regclass('public.farm_v2_consumable_balances') IS NULL OR to_regclass('public.farm_v2_consumable_ledger') IS NULL
 OR to_regclass('farm_v2_bank.wallets') IS NULL OR to_regclass('farm_v2_bank.ledger') IS NULL
 OR to_regprocedure('public.farm_v2_resolve_verified_wallet_owner(text)') IS NULL
 OR to_regprocedure('public.core_wallet_apply_transaction(uuid,integer,text,text,text,text,text,text,uuid)') IS NULL
 OR (SELECT md5(string_agg(format('%s:%s:%s',a.attnum,a.attname,format_type(a.atttypid,a.atttypmod)),',' ORDER BY a.attnum))
 FROM pg_attribute a WHERE a.attrelid=to_regclass('public.farm_v2_mutation') AND a.attnum>0 AND NOT a.attisdropped)
 IS DISTINCT FROM 'c5cd82bd10e4017e33b9ca0f20edbc9d'
 THEN RAISE EXCEPTION 'Farm V2 mail 0025: wrong formal target, role or wallet layout'; END IF;
 IF (pg_catalog.pg_control_system()).system_identifier::text IS DISTINCT FROM '7656985631720456337'
 THEN RAISE EXCEPTION 'Farm V2 mail 0025: wrong formal cluster'; END IF;
 IF NOT pg_try_advisory_xact_lock(1712211002,17425)
 THEN RAISE EXCEPTION 'Farm V2 mail 0025: migration already in progress'; END IF;
 PERFORM set_config('lock_timeout','2500ms',true);
 IF md5(pg_get_functiondef(to_regprocedure('core.inbox_enqueue(uuid,text,text,text,text,text,jsonb,text,timestamptz,timestamptz)'))) IS DISTINCT FROM 'fc19757c92310f53b544e7f32d0aa9ff'
 OR md5(pg_get_functiondef(to_regprocedure('public.inbox_action(text,uuid)'))) IS DISTINCT FROM 'f176c538cd7d71763a7a6a7fde805319'
 OR to_regprocedure('public.farm_v2_rank_mail_preview_qa_v1()') IS NOT NULL
 OR to_regprocedure('public.farm_v2_rank_mail_maintenance()') IS NOT NULL
 OR to_regclass('farm_v2_rank.reward_mail_intents') IS NOT NULL
 OR EXISTS(SELECT FROM core.mail_asset_catalog WHERE asset_key='farm_v2.rank_reward_bundle_v1')
 OR EXISTS(SELECT FROM pg_namespace WHERE nspname~'^f90mail_qa_')
 OR (SELECT count(*) FROM pg_class WHERE relnamespace='farm_v2_rank'::regnamespace AND relkind='r')<>37
 OR (SELECT count(*) FROM pg_proc WHERE pronamespace='farm_v2_rank'::regnamespace)<>70
 OR NOT EXISTS(SELECT FROM farm_v2_rank.control WHERE NOT scoring_enabled AND NOT reward_enabled)
 OR NOT EXISTS(SELECT FROM farm_v2_rank.peak_capture_control WHERE NOT capture_enabled AND go_live_at IS NULL)
 THEN RAISE EXCEPTION 'Farm V2 mail 0025: known closed baseline and exact original Core required'; END IF;
 EXECUTE migration;
 IF (SELECT count(*) FROM pg_class WHERE relnamespace='farm_v2_rank'::regnamespace AND relkind='r')<>42
 OR (SELECT count(*) FROM pg_proc WHERE pronamespace='farm_v2_rank'::regnamespace)<>79
 OR NOT EXISTS(SELECT FROM farm_v2_rank.rank_settlement_control WHERE NOT enabled AND week_launch IS NULL AND season_launch IS NULL)
 OR NOT EXISTS(SELECT FROM farm_v2_rank.reward_mail_control WHERE NOT send_enabled AND NOT claim_enabled)
 OR NOT EXISTS(SELECT FROM farm_v2_rank.control WHERE NOT scoring_enabled AND NOT reward_enabled)
 OR EXISTS(SELECT FROM farm_v2_rank.reward_mail_intents)
 OR EXISTS(SELECT FROM farm_v2_rank.reward_mail_grants)
 OR EXISTS(SELECT FROM farm_v2_rank.reward_mail_rights)
 OR NOT EXISTS(SELECT FROM core.mail_asset_catalog WHERE asset_key='farm_v2.rank_reward_bundle_v1' AND provider='farm_v2' AND allowed_source='farm_v2' AND max_quantity=1)
 OR NOT has_function_privilege('farm_v2_runtime','public.farm_v2_rank_mail_maintenance()','EXECUTE')
 OR EXISTS(SELECT FROM pg_roles r WHERE r.rolname IN ('anon','authenticated','service_role') AND has_function_privilege(r.oid,'public.farm_v2_rank_mail_maintenance()','EXECUTE'))
 OR EXISTS(SELECT FROM pg_roles r WHERE r.rolname IN ('anon','authenticated','service_role','farm_v2_runtime')
   AND has_function_privilege(r.oid,'farm_v2_rewards.rank_inbox_grant(uuid,uuid,text,integer)','EXECUTE'))
 THEN RAISE EXCEPTION 'Farm V2 mail 0025: final closed checks failed; all rolled back'; END IF;
 RAISE NOTICE 'FARM V2 MAIL 0025: isolated Farm-only handlers installed closed; no actual mail or rewards';
END $farm_v2_rank_0025_formal$;
