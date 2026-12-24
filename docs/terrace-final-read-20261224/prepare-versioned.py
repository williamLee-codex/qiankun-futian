from pathlib import Path
import re

root=Path.home()/'terrace-final-read-20261224'
def load(n):return (root/n).read_text(encoding='utf-8')
def put(n,s):(root/n).write_text(s,encoding='utf-8')
# Do not replace functions already being called by the active deployment. The
# new runtime alone uses these strictly read-only wrappers; the old alias and
# old pin remain usable during migration/candidate verification and rollback.
board=load('boards-candidate.sql').replace('read_grid_boards_native_only_v1(', 'read_grid_boards_status_v2(',1).rstrip().rstrip(';')+';'
board+='''\nREVOKE ALL ON FUNCTION farm_v2_terrace.read_grid_boards_status_v2(uuid) FROM PUBLIC,anon,authenticated,service_role;\nGRANT EXECUTE ON FUNCTION farm_v2_terrace.read_grid_boards_status_v2(uuid) TO farm_v2_runtime;\n'''
put('boards-versioned.sql',board)

helper=load('grid-candidate.sql').split('CREATE OR REPLACE FUNCTION farm_v2_terrace.read_native_grid_base_at_v1',1)[0]
wrapper='''CREATE OR REPLACE FUNCTION farm_v2_terrace.read_grid_display_v2(p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $display$
DECLARE snap jsonb; team_ uuid; week_ date; t timestamptz:=statement_timestamp(); seats_ jsonb; team_name_ text;
BEGIN
 IF session_user<>'farm_v2_runtime' OR p_actor IS NULL OR public.farm_v2_identity_active(p_actor) IS NOT TRUE THEN RETURN NULL; END IF;
 -- The active transaction and original grid remain the sole authority.
 snap:=farm_v2_terrace.read_grid_v1(p_actor);
 IF snap->>'status' IS DISTINCT FROM 'ok' OR snap->>'snapshot_kind' IS DISTINCT FROM 'native_basic' THEN RETURN snap; END IF;
 team_:=(snap->>'teamId')::uuid; week_:=(snap->>'week')::date;
 IF NOT EXISTS(SELECT FROM farm_v2_terrace.team_seats_v1 s WHERE (s.week,s.team_id,s.occupant_id)=(week_,team_,p_actor) AND s.seated_at<=t) THEN RETURN NULL; END IF;
 IF NOT EXISTS(SELECT FROM farm_v2_terrace.live_clock_v1(t) c WHERE c.week=week_ AND NOT c.weekly_closed) THEN RETURN NULL; END IF;
 SELECT i.display_name INTO team_name_ FROM farm_v2_terrace.weekly_team_identity_v1 i
 WHERE (i.week,i.team_id)=(week_,team_) AND length(btrim(i.display_name)) BETWEEN 1 AND 120
 AND i.display_name !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' AND i.display_name !~ '[[:cntrl:]]' AND position('@' in i.display_name)=0;
 SELECT coalesce(jsonb_agg(existing.value || jsonb_build_object(
   'display_name',CASE WHEN fp.display_name IS NOT NULL AND length(btrim(fp.display_name)) BETWEEN 1 AND 120
    AND fp.display_name !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' AND fp.display_name !~ '[[:cntrl:]]'
    AND position('@' in fp.display_name)=0 AND public.farm_v2_identity_active(s.occupant_id) IS TRUE THEN btrim(fp.display_name) ELSE NULL END,
   'power_preview',farm_v2_terrace.read_native_seat_power_preview_v1(s.occupant_id,t)) ORDER BY existing.ordinality),'[]'::jsonb)
 INTO seats_ FROM jsonb_array_elements(snap->'seats') WITH ORDINALITY existing(value,ordinality)
 JOIN farm_v2_terrace.team_seats_v1 s ON (s.week,s.team_id,s.seat_no)=(week_,team_,(existing.value->>'seat')::smallint)
 AND s.occupant_id IS NOT NULL AND s.seated_at<=t AND s.role::text=existing.value->>'role'
 LEFT JOIN public.platform_friend_profiles fp ON fp.owner_id=s.occupant_id;
 -- A malformed/mismatching roster must fail closed, not display another team.
 IF jsonb_array_length(seats_)<>jsonb_array_length(snap->'seats') THEN RETURN NULL; END IF;
 RETURN snap || jsonb_build_object('team_name',team_name_,'seats',seats_);
END $display$;
REVOKE ALL ON FUNCTION farm_v2_terrace.read_grid_display_v2(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION farm_v2_terrace.read_grid_display_v2(uuid) TO farm_v2_runtime;
'''
put('grid-versioned.sql',helper+wrapper)

s=load('serverless-candidate.mjs')
start=s.index('// src/routes/farm-v2-native-terrace-boards.ts');end=s.index('// src/routes/farm-v2-terrace-chest.ts',start)
part=s[start:end]; assert part.count('farm_v2_terrace.read_grid_boards_native_only_v1(')==2
part=part.replace('farm_v2_terrace.read_grid_boards_native_only_v1(', 'farm_v2_terrace.read_grid_boards_status_v2(')
put('board-route-versioned.mjs',part);s=s[:start]+part+s[end:]
start=s.index('// src/routes/farm-v2-terrace-grid.ts');end=s.index('// src/routes/farm-v2-terrace-manual-tap.ts',start)
part=s[start:end]; assert part.count('farm_v2_terrace.read_grid_v1(')==2
part=part.replace('farm_v2_terrace.read_grid_v1(', 'farm_v2_terrace.read_grid_display_v2(')
put('grid-route-versioned.mjs',part);s=s[:start]+part+s[end:]
put('serverless-versioned.mjs',s)
put('rollback-versioned.sql','''-- After restoring the previous Farm alias, the old functions already remain intact.\nDROP FUNCTION IF EXISTS farm_v2_terrace.read_grid_display_v2(uuid);\nDROP FUNCTION IF EXISTS farm_v2_terrace.read_grid_boards_status_v2(uuid);\nDROP FUNCTION IF EXISTS farm_v2_terrace.read_native_seat_power_preview_v1(uuid,timestamptz);\n''')
