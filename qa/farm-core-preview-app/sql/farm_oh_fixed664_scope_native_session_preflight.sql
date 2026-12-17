CREATE OR REPLACE FUNCTION public.farm_oh_fixed664_session_scope(p_digest text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
SELECT coalesce(current_setting('role',true)='service_role' AND p_digest~'^[a-f0-9]{64}$'
 AND EXISTS (SELECT 1 FROM public.farm_v2_sessions s WHERE s.token_hash=p_digest AND s.user_id='27c600af-0d47-402f-bcb8-ad34679a2acc'::uuid AND s.app_id='qiankun-futian'),false)
$$;
REVOKE ALL ON FUNCTION public.farm_oh_fixed664_session_scope(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.farm_oh_fixed664_session_scope(text) TO service_role;