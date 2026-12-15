-- Candidate for the synthetic PostgreSQL proof, applied only after terrace-progression.sql.
-- Stores only scoped treasure-display history. Does not acquire a treasure, touch wallets,
-- round rewards, apply any effects to a balance, or register a public API.
BEGIN;
DO $guard$
BEGIN
 IF current_setting('farm_v2.terrace_isolated',true) IS DISTINCT FROM 'synthetic-proof-only'
 OR current_database()<>'postgres' OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
 OR to_regclass('farm_v2_terrace.members') IS NULL
 OR EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON c.relnamespace=n.oid
            WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','f','S'))
 OR EXISTS (SELECT 1 FROM pg_namespace WHERE nspname NOT IN ('public','pg_catalog','information_schema','farm_v2_terrace')
            AND nspname NOT LIKE 'pg\_%' ESCAPE '\')
 THEN RAISE EXCEPTION 'TERRACE_SYNTHETIC_DATABASE_REQUIRED'; END IF;
END $guard$;

CREATE TABLE farm_v2_terrace.treasure_ownership (
 actor_id uuid NOT NULL,
 piece text NOT NULL CHECK(piece IN ('01','02','03','04','05','06')),
 acquired_at timestamptz NOT NULL CHECK(isfinite(acquired_at)),
 PRIMARY KEY(actor_id,piece)
);
CREATE TABLE farm_v2_terrace.treasure_display_edits (
 edit_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 actor_id uuid NOT NULL,
 request_id uuid NOT NULL,
 slot smallint NOT NULL CHECK(slot BETWEEN 1 AND 3),
 piece text,
 effective_at timestamptz NOT NULL CHECK(isfinite(effective_at)),
 receipt jsonb NOT NULL,
 UNIQUE(actor_id,request_id),
 FOREIGN KEY(actor_id,piece) REFERENCES farm_v2_terrace.treasure_ownership
);
CREATE INDEX terrace_display_actor_at ON farm_v2_terrace.treasure_display_edits(actor_id,effective_at DESC,edit_id DESC);
ALTER TABLE farm_v2_terrace.treasure_ownership ENABLE ROW LEVEL SECURITY;
ALTER TABLE farm_v2_terrace.treasure_display_edits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON farm_v2_terrace.treasure_ownership, farm_v2_terrace.treasure_display_edits FROM PUBLIC,anon,authenticated;
REVOKE ALL ON SEQUENCE farm_v2_terrace.treasure_display_edits_edit_id_seq FROM PUBLIC,anon,authenticated;

-- The caller must resolve the authorized actor, not accept a client-selected player ID.
-- Read this at the authoritative receipt instant; future edits never change historical effects.
CREATE FUNCTION farm_v2_terrace.display_pieces_at(p_actor uuid,p_at timestamptz) RETURNS text[]
LANGUAGE sql STABLE STRICT SECURITY INVOKER SET search_path='' AS $$
 SELECT ARRAY(
   SELECT item.piece FROM generate_series(1,3) AS pos(slot)
   LEFT JOIN LATERAL (
    SELECT e.piece FROM farm_v2_terrace.treasure_display_edits e
    WHERE e.actor_id=p_actor AND e.effective_at<=p_at AND e.slot=pos.slot
    ORDER BY e.effective_at DESC,e.edit_id DESC LIMIT 1
   ) item ON true ORDER BY pos.slot
 );
$$;

CREATE FUNCTION farm_v2_terrace.treasure_snapshot_at(p_actor uuid,p_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
DECLARE
 open_window boolean;
 week_id date;
 active text[];
 present text[];
 first_choices text[];
 can_replace boolean[];
 labels jsonb;
 i int;
BEGIN
 IF p_actor IS NULL OR p_at IS NULL OR NOT isfinite(p_at) THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
 SELECT NOT opens,week_key INTO open_window,week_id FROM farm_v2_terrace.clock_at(p_at);
 active:=farm_v2_terrace.display_pieces_at(p_actor,p_at);
 SELECT coalesce(array_agg(piece ORDER BY piece),'{}'::text[]) INTO present FROM farm_v2_terrace.treasure_ownership
 WHERE actor_id=p_actor AND acquired_at<=p_at;
 SELECT coalesce(array_agg(o.piece ORDER BY o.piece),'{}'::text[]) INTO first_choices
 FROM farm_v2_terrace.treasure_ownership o CROSS JOIN LATERAL farm_v2_terrace.clock_at(o.acquired_at) purchase_clock
 WHERE o.actor_id=p_actor AND o.acquired_at<=p_at AND purchase_clock.week_key=week_id
 AND NOT EXISTS (SELECT 1 FROM farm_v2_terrace.treasure_display_edits e WHERE e.actor_id=p_actor AND e.piece=o.piece AND e.effective_at<=p_at);
 labels:='[]'::jsonb;
 FOR i IN 1..3 LOOP
  IF open_window THEN
   labels:=labels||jsonb_build_array(to_jsonb(ARRAY(SELECT x FROM unnest(present) x WHERE x=active[i] OR NOT array_remove(active,NULL) @> ARRAY[x])));
  ELSIF active[i] IS NULL THEN
   labels:=labels||jsonb_build_array(to_jsonb(first_choices));
  ELSE
   labels:=labels||jsonb_build_array('[]'::jsonb);
  END IF;
 END LOOP;
 can_replace:=array_fill(open_window,ARRAY[3]);
 RETURN jsonb_build_object('status','ok','display',active,'owned',present,'allow_remove',can_replace,'choices',labels,
  'effects',jsonb_build_object(
   'zhuguo_bonus_bps',CASE WHEN active @> ARRAY['01'] THEN 500 ELSE 0 END,
   'putiguo_bonus_bps',CASE WHEN active @> ARRAY['02'] THEN 500 ELSE 0 END,
   'zaohuaguo_bonus_bps',CASE WHEN active @> ARRAY['03'] THEN 500 ELSE 0 END,
   'mark_bonus_bps',CASE WHEN active @> ARRAY['04'] THEN 1000 ELSE 0 END,
   'double_damage_chance_bps',CASE WHEN active @> ARRAY['05'] THEN 1000 ELSE 0 END,
   'dao_wheel',active @> ARRAY['06']));
END $$;

CREATE FUNCTION farm_v2_terrace.set_treasure_at(p_actor uuid,p_request uuid,p_slot integer,p_piece text,p_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE
 open_window boolean; week_id date; purchase_week date;
 purchased timestamptz; current_display text[]; prior farm_v2_terrace.treasure_display_edits%ROWTYPE;
 answer jsonb; change_mode text:='window';
BEGIN
 IF p_actor IS NULL OR p_request IS NULL OR p_slot IS NULL OR p_slot NOT BETWEEN 1 AND 3
   OR p_at IS NULL OR NOT isfinite(p_at) OR (p_piece IS NOT NULL AND p_piece NOT IN ('01','02','03','04','05','06'))
   THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('farm_v2_terrace/display/'||p_actor::text,0));
 SELECT * INTO prior FROM farm_v2_terrace.treasure_display_edits WHERE actor_id=p_actor AND request_id=p_request;
 IF FOUND THEN
  IF prior.slot=p_slot AND prior.piece IS NOT DISTINCT FROM p_piece THEN RETURN prior.receipt; END IF;
  RETURN jsonb_build_object('status','request_conflict');
 END IF;
 IF EXISTS (SELECT 1 FROM farm_v2_terrace.treasure_display_edits WHERE actor_id=p_actor AND effective_at>p_at)
   THEN RETURN jsonb_build_object('status','stale_time'); END IF;
 current_display:=farm_v2_terrace.display_pieces_at(p_actor,p_at);
 IF current_display[p_slot] IS NOT DISTINCT FROM p_piece THEN RETURN jsonb_build_object('status','unchanged'); END IF;
 IF p_piece IS NOT NULL THEN
  SELECT acquired_at INTO purchased FROM farm_v2_terrace.treasure_ownership
   WHERE actor_id=p_actor AND piece=p_piece AND acquired_at<=p_at;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','not_owned'); END IF;
  IF current_display @> ARRAY[p_piece] THEN RETURN jsonb_build_object('status','already_displayed'); END IF;
 END IF;
 SELECT NOT opens,week_key INTO open_window,week_id FROM farm_v2_terrace.clock_at(p_at);
 IF NOT open_window THEN
  IF p_piece IS NULL OR current_display[p_slot] IS NOT NULL THEN RETURN jsonb_build_object('status','locked'); END IF;
  SELECT week_key INTO purchase_week FROM farm_v2_terrace.clock_at(purchased);
  IF purchase_week<>week_id OR EXISTS (SELECT 1 FROM farm_v2_terrace.treasure_display_edits WHERE actor_id=p_actor AND piece=p_piece)
    THEN RETURN jsonb_build_object('status','locked'); END IF;
  change_mode:='newly_acquired';
 END IF;
 current_display[p_slot]:=p_piece;
 answer:=jsonb_build_object('status','ok','mode',change_mode,'display',current_display,'effective_at',p_at);
 INSERT INTO farm_v2_terrace.treasure_display_edits(actor_id,request_id,slot,piece,effective_at,receipt)
 VALUES (p_actor,p_request,p_slot,p_piece,p_at,answer);
 RETURN answer;
END $$;
REVOKE ALL ON FUNCTION farm_v2_terrace.display_pieces_at(uuid,timestamptz),
 farm_v2_terrace.treasure_snapshot_at(uuid,timestamptz),
 farm_v2_terrace.set_treasure_at(uuid,uuid,integer,text,timestamptz) FROM PUBLIC,anon,authenticated;
COMMIT;
