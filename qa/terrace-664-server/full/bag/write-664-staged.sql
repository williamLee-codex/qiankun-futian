BEGIN;
DO $$
BEGIN
 IF NOT terrace_spirit_qa.isolated() OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
 OR current_setting('terrace_chest.qa',true) IS DISTINCT FROM 'disposable'
 THEN RAISE EXCEPTION 'TERRACE_664_STAGED_WRITE_QA_ONLY'; END IF;
END $$;
-- Trusted worker boundary. It derives the week from the same canonical clock.
-- Authority for player eligibility, targets, power, seats, counts and receipts stays below.
CREATE FUNCTION terrace_tap_qa.write_664_staged(
 p_team uuid,p_actor uuid,p_request uuid,p_layer int,p_slot int,p_control text,p_at timestamptz
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE c record;
BEGIN
 IF NOT terrace_spirit_qa.isolated() OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
 OR current_setting('terrace_chest.qa',true) IS DISTINCT FROM 'disposable'
 THEN RETURN jsonb_build_object('status','isolation_required'); END IF;
 IF p_team IS NULL OR p_actor IS NULL OR p_request IS NULL OR p_at IS NULL OR NOT isfinite(p_at)
 OR p_layer IS NULL OR p_layer NOT BETWEEN 1 AND 12 OR p_control IS NULL OR p_control NOT IN ('manual','auto')
 OR (p_control='auto' AND p_slot IS NOT NULL) OR (p_control='manual' AND p_slot IS NULL)
 THEN RETURN jsonb_build_object('status','invalid_input'); END IF;
 SELECT * INTO STRICT c FROM farm_v2_terrace.clock_at(p_at);
 -- Delegate gate/replay ordering, membership and seat checks to the existing writer.
 RETURN terrace_tap_qa.perform_authoritative_power(p_team,c.week_key,p_actor,p_request,p_layer,p_slot,p_control,p_at);
END $$;
REVOKE ALL ON FUNCTION terrace_tap_qa.write_664_staged(uuid,uuid,uuid,int,int,text,timestamptz) FROM PUBLIC,anon,authenticated;
COMMIT;
