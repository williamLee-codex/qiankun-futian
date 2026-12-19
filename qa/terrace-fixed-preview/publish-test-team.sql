-- Owner-only Preview initialization, one exact synthetic test team and actor.
-- Standalone transaction script, not migration or route. Never binds current
-- roster session or toggles an enabled flag. See publish-runbook.md.
DO $publish$
DECLARE
 a constant uuid:='27c600af-0d47-402f-bcb8-ad34679a2acc';
 seal constant text:='7286baf03867a36908ee74b409767446536d6252651f5e290dce8d965a7b402a';
 t uuid; team_input text:=current_setting('farm_v2.preview_publisher_team',true);
 b text:=current_setting('farm_v2.preview_publisher_build',true);
 aud text:=current_setting('farm_v2.preview_publisher_audience',true);
 c record; atime timestamptz; layout_count int; ids integer[]; owned jsonb; snapshot jsonb;
 counts constant smallint[]:=ARRAY[16,19,22,25,36,44,54,64,76,88,100,120];
 soil constant int[]:=ARRAY[12,14,15,16,22,24,28,32,34,37,38,41];
 roots constant int[]:=ARRAY[4,4,6,8,12,16,21,24,28,32,36,43];
 rocks constant int[]:=ARRAY[0,1,1,1,2,4,5,8,14,19,26,36];
BEGIN
 IF current_database()<>'neondb' OR (SELECT count(*) FROM pg_catalog.pg_settings
   WHERE context='postmaster' AND source='configuration file' AND
    ((name='neon.project_id' AND setting='cool-heart-51218275') OR
     (name='neon.branch_id' AND setting='br-billowing-star-bi0jjh9p')))<>2
 OR current_user IN ('anon','authenticated','farm_terrace_664_preview','farm_v2_runtime')
 OR current_setting('farm_v2.preview_terrain_console',true) IS DISTINCT FROM
    'cool-heart-51218275/br-billowing-star-bi0jjh9p/neondb'
 THEN RAISE EXCEPTION 'PREVIEW_PUBLISH_TARGET_UNVERIFIED'; END IF;
 IF team_input IS NULL OR team_input !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
 OR b IS NULL OR b !~ '^[a-f0-9]{40}$' OR b='37973daf6ea43e505b72725ee5b2613dad0ce805' OR aud IS NULL
 THEN RAISE EXCEPTION 'PREVIEW_PUBLISH_INPUT_INVALID'; END IF;
 t:=team_input::uuid;

 -- Owner independently registers exact new preview actor/audience/build while
 -- gate stays disabled. This operator SQL never touches that binding row.
 PERFORM FROM farm_v2_terrace_template_preview.gateway_binding_v1
 WHERE singleton AND NOT enabled AND actor_id=a AND build_sha=b AND audience=aud FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'PREVIEW_PUBLISH_BINDING_UNVERIFIED'; END IF;
 PERFORM FROM farm_v2_terrace_template_preview.manifest_approval
 WHERE manifest_sha256=seal AND build_sha=b AND published_at IS NOT NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'PREVIEW_PUBLISH_SEAL_UNVERIFIED'; END IF;
 PERFORM FROM farm_v2_terrace_template_preview.manifest_tile WHERE manifest_sha256=seal ORDER BY layer,slot FOR SHARE;
 SELECT count(*) INTO layout_count FROM farm_v2_terrace_template_preview.manifest_tile WHERE manifest_sha256=seal;
 IF layout_count<>664 OR EXISTS(
 SELECT FROM generate_series(1,12) x LEFT JOIN farm_v2_terrace_template_preview.manifest_tile m
  ON m.layer=x AND m.manifest_sha256=seal GROUP BY x HAVING
  count(m.slot)<>counts[x] OR min(m.slot)<>0 OR max(m.slot)<>counts[x]-1
  OR count(*) FILTER(WHERE m.material='soil')<>soil[x]
  OR count(*) FILTER(WHERE m.material='root')<>roots[x]
  OR count(*) FILTER(WHERE m.material='rock')<>rocks[x]
  OR NOT bool_or(m.water_edge)
 ) OR (SELECT encode(sha256(convert_to(string_agg(
    layer||':'||slot||':'||material||':'||grid_row||':'||grid_col||':'||CASE WHEN water_edge THEN '1' ELSE '0' END,
    E'\n' ORDER BY layer,slot),'UTF8')),'hex')
  FROM farm_v2_terrace_template_preview.manifest_tile WHERE manifest_sha256=seal)
  IS DISTINCT FROM '9fd0db6ed248f6f29e5727215c5dbdd21f86ca3acfc2b8f5f093213ffe054274'
 THEN RAISE EXCEPTION 'PREVIEW_PUBLISH_MANIFEST_DRIFT'; END IF;

 -- A real first Farm launch owns initialization; don't fabricate account,
 -- wallet, base game data, items, entitlement or the six lands.
 PERFORM FROM public.farm_v2_player_state WHERE user_id=a::text AND first_farm_entered_at IS NOT NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'PREVIEW_PUBLISH_FARM_LAUNCH_REQUIRED'; END IF;
 SELECT array_agg(land_id ORDER BY land_id) INTO ids FROM
  (SELECT land_id FROM public.farm_v2_land WHERE user_id=a::text ORDER BY land_id FOR SHARE) f;
 IF ids IS DISTINCT FROM ARRAY[1,2,3,4,5,6] THEN RAISE EXCEPTION 'PREVIEW_PUBLISH_FARM_LAUNCH_REQUIRED'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm-v2-preview-publish-v1:'||a::text,0));
 atime:=clock_timestamp();
 SELECT * INTO c FROM farm_v2_terrace.live_clock_v1(atime);
 IF c.weekly_closed THEN RAISE EXCEPTION 'PREVIEW_PUBLISH_WEEKLY_CLOSED'; END IF;
 IF EXISTS(SELECT FROM farm_v2_terrace.team_weeks_v1 WHERE team_id=t)
 OR EXISTS(SELECT FROM farm_v2_terrace.team_seats_v1 WHERE occupant_id=a)
 OR EXISTS(SELECT FROM farm_v2_terrace.grid_read_model_v1 WHERE actor_id=a OR team_id=t)
 THEN RAISE EXCEPTION 'PREVIEW_PUBLISH_WOULD_OVERWRITE'; END IF;
 INSERT INTO farm_v2_terrace.weeks_v1(week) VALUES(c.week) ON CONFLICT DO NOTHING;
 INSERT INTO farm_v2_terrace.team_weeks_v1 VALUES(c.week,t);
 INSERT INTO farm_v2_terrace.team_seats_v1(week,team_id,seat_no,occupant_id,occupant_team_lane,seated_at,role,role_ordinal,is_selected)
 VALUES(c.week,t,1,a,1,atime,'captain',1,true);
 INSERT INTO farm_v2_terrace.live_layers_v1(week,team_id,layer_no) SELECT c.week,t,i FROM generate_series(1,12) i;
 INSERT INTO farm_v2_terrace.live_tiles_v1
 SELECT c.week,t,layer,counts[layer],slot,material,CASE material WHEN 'soil' THEN 120 WHEN 'root' THEN 250 ELSE 400 END
 FROM farm_v2_terrace_template_preview.manifest_tile WHERE manifest_sha256=seal;
 INSERT INTO farm_v2_terrace.live_tile_geometry_v1
 SELECT c.week,t,layer,slot,grid_row,grid_col,water_edge
 FROM farm_v2_terrace_template_preview.manifest_tile WHERE manifest_sha256=seal;
 SELECT jsonb_agg(jsonb_build_object('slot',m.slot,'row',m.grid_row,'col',m.grid_col,'material',m.material,
  'barrier',l.barrier,'cleared',false) ORDER BY m.slot) INTO owned
 FROM farm_v2_terrace_template_preview.manifest_tile m JOIN farm_v2_terrace.live_tiles_v1 l
  ON (l.layer_no,l.slot)=(m.layer,m.slot)
 WHERE m.manifest_sha256=seal AND l.week=c.week AND l.team_id=t AND m.layer=1;
 -- Fresh test team, no events/effects/currency. Approved captain allocation:
 -- three mark taps + three assistance; no seat-day debit has happened.
 snapshot:=jsonb_build_object('slots',owned,'quota',jsonb_build_object('stamp_remaining',3,'assist_remaining',3,'remaining',6),
  'marks',0,'breaks',0,'harmony',0,'gonggong',jsonb_build_object('barrier',0,'marks',0),
  'effects','[]'::jsonb,'bag','{}'::jsonb,'seats','[]'::jsonb,'events','[]'::jsonb);
 INSERT INTO farm_v2_terrace.grid_read_model_v1(actor_id,team_id,week,layer,is_selected,actor_is_current_member,snapshot)
 VALUES(a,t,c.week,1,true,true,snapshot);
 RAISE NOTICE 'PREVIEW_TEST_TEAM_PREPARED week=% terrain=% count=664',c.week,seal;
END $publish$;
