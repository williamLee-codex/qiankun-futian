-- Dedicated Farm test-auth project only: jfedyxmfnhghwvszsycg.
DO $guard$ BEGIN
 IF to_regclass('public.farm_v2_sessions') IS NULL
    OR to_regclass('public.farm_v2_player_state') IS NOT NULL
    OR to_regclass('public.apps') IS NOT NULL
 THEN RAISE EXCEPTION 'Farm test-auth only baseline mismatch'; END IF;
END $guard$;
CREATE TABLE public.apps(
  id text PRIMARY KEY CHECK(id='qiankun-futian'),
  status text NOT NULL CHECK(status IN ('available','disabled')),
  launch_url text NOT NULL CHECK(launch_url LIKE 'https://farm-v2-integration-release-c6f3778-%.vercel.app/%')
);
ALTER TABLE public.apps ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.apps FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.apps TO service_role;
INSERT INTO public.apps(id,status,launch_url)
VALUES ('qiankun-futian','available','https://farm-v2-integration-release-c6f3778-ljuibhtzr.vercel.app/farm-v2/');
