
export function route(source){
 const all=[...source.matchAll(/CREATE OR REPLACE FUNCTION farm_v2_terrace\.auto_hit_run_at\([\s\S]*?\nEND \$\$;/g)];
 if(all.length!==1)throw new Error('Expected one pinned auto-hit function');
 const anchor="  res:=farm_v2_terrace.hit_at(p_team,p_actor,gen_random_uuid(),(t->>'layer')::int,(t->>'slot')::int,p_at);";
 if(all[0][0].split(anchor).length!==2)throw new Error('Pinned auto-hit call changed');
 const changed=all[0][0].replace(anchor,`  IF (t->>'layer')::int=13 THEN
   res:=terrace_tap_qa.perform_buzhou(p_team,c.week_key,p_actor,gen_random_uuid(),p_at);
  ELSE
  ${anchor.trimStart()}
  END IF;`);
 return `BEGIN;
 DO $guard$ BEGIN
 IF current_setting('farm_v2.terrace_isolated',true) IS DISTINCT FROM 'synthetic-proof-only'
 OR current_setting('terrace_chest.qa',true) IS DISTINCT FROM 'disposable'
 OR NOT terrace_spirit_qa.isolated()
 OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
 THEN RAISE EXCEPTION 'TERRACE_BUZHOU_AUTO_QA_ONLY'; END IF;
 END $guard$;
 ${changed}
 COMMIT;`;
}
