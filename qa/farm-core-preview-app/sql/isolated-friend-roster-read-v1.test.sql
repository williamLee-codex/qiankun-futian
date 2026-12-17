CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN;
CREATE SCHEMA auth;
CREATE TABLE auth.users(id uuid PRIMARY KEY, active boolean NOT NULL);
CREATE FUNCTION public.farm_v2_identity_active(uuid) RETURNS boolean LANGUAGE sql AS $$SELECT coalesce((SELECT active FROM auth.users WHERE id=$1),false)$$;
CREATE FUNCTION public.farm_v2_effective_paid_crystals(uuid) RETURNS integer LANGUAGE sql AS $$SELECT 42$$;
SET farm_v2.isolated_friend_roster_install TO 'approved-preview-fixture-only';
\ir isolated-friend-roster-read-v1.sql
INSERT INTO auth.users SELECT lpad(to_hex(i),32,'0')::uuid,i<>53 FROM generate_series(1,54)i;
DO $$
DECLARE n int; owner uuid:=lpad('1',32,'0')::uuid;
BEGIN
 FOR n IN SELECT unnest(ARRAY[0,1,29,30,31,49,50,51]) LOOP
  DELETE FROM farm_v2_isolated_friend_roster.pairs;
  INSERT INTO farm_v2_isolated_friend_roster.pairs
    SELECT owner,lpad(to_hex(i),32,'0')::uuid,'active' FROM generate_series(2,1+n)i;
  INSERT INTO farm_v2_isolated_friend_roster.pairs VALUES
    (owner,lpad(to_hex(53),32,'0')::uuid,'active'),
    (owner,lpad(to_hex(54),32,'0')::uuid,'blocked');
  IF jsonb_array_length(public.farm_v2_read_friend_access(owner,NULL)->'friends') IS DISTINCT FROM n THEN RAISE EXCEPTION 'bad count %',n; END IF;
 END LOOP;
 IF public.farm_v2_read_friend_access(owner,lpad('2',32,'0')::uuid) IS DISTINCT FROM '{"allowed":true,"targetPaidCrystals":42}'::jsonb OR
    public.farm_v2_read_friend_access(lpad(to_hex(53),32,'0')::uuid,NULL) IS DISTINCT FROM '{"allowed":false}'::jsonb OR
    has_function_privilege('authenticated','public.farm_v2_read_friend_access(uuid,uuid)','EXECUTE') OR
    has_table_privilege('service_role','farm_v2_isolated_friend_roster.pairs','SELECT')
 THEN RAISE EXCEPTION 'projection or ACL failed'; END IF;
END $$;
SELECT 'FARM_PREVIEW_ROSTER_NATIVE_PG16_PASS';
