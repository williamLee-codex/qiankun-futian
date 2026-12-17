-- Pure offline rule lookup only: fail closed at talisman category, no SKU or award writer.
SAVEPOINT terrace_dig_policy;
CREATE FUNCTION farm_v2_terrace_sealed_private.tap_tier(p_roll int) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SET search_path='' AS $$
SELECT CASE WHEN p_roll BETWEEN 0 AND 199 THEN 'F' WHEN p_roll BETWEEN 200 AND 279 THEN 'L'
 WHEN p_roll BETWEEN 280 AND 299 THEN 'X' END
$$;

-- Weights in basis points. Talisman SKU selection uses the existing fixed
-- per-grade SKU groups; uniform within a tier is provisional sampler policy.
CREATE FUNCTION farm_v2_terrace_sealed_private.dig_reward_category(p_tier text,p_roll int,p_amount int)
RETURNS TABLE(item text,qty int) LANGUAGE sql IMMUTABLE STRICT SET search_path='' AS $$
 WITH p(t,w,k,lo,hi) AS(VALUES
 ('F',5000,'vermilion_fruit',3,5),('F',2000,'bodhi_fruit',1,2),('F',3000,'talisman',1,1),
 ('L',2000,'vermilion_fruit',6,10),('L',2000,'bodhi_fruit',3,5),('L',1000,'creation_fruit',1,2),
 ('L',3500,'talisman',1,1),('L',1500,'spirit_sand',1,3),
 ('X',1000,'vermilion_fruit',12,20),('X',1500,'bodhi_fruit',6,10),('X',1500,'creation_fruit',3,5),
 ('X',4000,'talisman',1,1),('X',1000,'spirit_sand',4,6),('X',1000,'celestial_jade_marrow',2,3)
 ), ordered AS (
 SELECT *,sum(w) OVER (PARTITION BY t ORDER BY CASE k WHEN 'vermilion_fruit' THEN 1
 WHEN 'bodhi_fruit' THEN 2 WHEN 'creation_fruit' THEN 3 WHEN 'talisman' THEN 4
 WHEN 'spirit_sand' THEN 5 ELSE 6 END) AS upto FROM p
 )
 SELECT k,
 lo+floor((hi-lo+1)*p_amount::numeric/10000)::int
 FROM ordered WHERE t=p_tier AND p_roll>=upto-w AND p_roll<upto
 AND p_amount BETWEEN 0 AND 9999
$$;

REVOKE ALL ON FUNCTION farm_v2_terrace_sealed_private.tap_tier(int),farm_v2_terrace_sealed_private.dig_reward_category(text,int,int) FROM PUBLIC;
DO $$ DECLARE r name; BEGIN
 FOR r IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','farm_v2_runtime','farm_terrace_664_preview') LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION farm_v2_terrace_sealed_private.tap_tier(int),farm_v2_terrace_sealed_private.dig_reward_category(text,int,int) FROM %I',r);
 END LOOP;
END $$;
RELEASE SAVEPOINT terrace_dig_policy;
