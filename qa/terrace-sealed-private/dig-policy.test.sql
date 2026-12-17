DO $$ DECLARE got jsonb; BEGIN
 SELECT jsonb_object_agg(t,n) INTO got FROM (
 SELECT coalesce(farm_v2_terrace_sealed_private.tap_tier(x),'none') t,count(*) n FROM generate_series(0,9999) x GROUP BY 1
 ) q;
 IF got IS DISTINCT FROM '{"F":200,"L":80,"X":20,"none":9700}'::jsonb THEN RAISE EXCEPTION 'DIG_CHANCE:%',got; END IF;
 SELECT jsonb_object_agg(t||':'||item,jsonb_build_array(n,lo,hi)) INTO got FROM (
 SELECT t,a.item,count(*) n,min(a.qty) lo,max(b.qty) hi FROM unnest(ARRAY['F','L','X']) t CROSS JOIN generate_series(0,9999) x
 CROSS JOIN LATERAL farm_v2_terrace_sealed_private.dig_reward_category(t,x,0) a
 CROSS JOIN LATERAL farm_v2_terrace_sealed_private.dig_reward_category(t,x,9999) b
 GROUP BY t,a.item
 ) q;
 IF got IS DISTINCT FROM '{"F:vermilion_fruit":[5000,3,5],"F:bodhi_fruit":[2000,1,2],"F:talisman":[3000,1,1],"L:vermilion_fruit":[2000,6,10],"L:bodhi_fruit":[2000,3,5],"L:creation_fruit":[1000,1,2],"L:talisman":[3500,1,1],"L:spirit_sand":[1500,1,3],"X:vermilion_fruit":[1000,12,20],"X:bodhi_fruit":[1500,6,10],"X:creation_fruit":[1500,3,5],"X:talisman":[4000,1,1],"X:spirit_sand":[1000,4,6],"X:celestial_jade_marrow":[1000,2,3]}'::jsonb
 OR has_function_privilege('anon','farm_v2_terrace_sealed_private.tap_tier(int)','EXECUTE')
 OR EXISTS(SELECT FROM farm_v2_terrace_sealed_private.awards) THEN RAISE EXCEPTION 'DIG_POOL:%',got; END IF;
 RAISE NOTICE 'PASS exact 10k dig odds and 30k pool outcomes/boundaries; no writes or provisional SKU';
END $$;
ROLLBACK;
