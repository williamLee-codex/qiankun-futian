// The application login can execute the scoped transaction only; the owner
// fixtures and the peer verifier never count as a ready hosted runtime.
const runtimeRole="farm_v2_qa_friend_runtime";
const api="farm_v2_friend_candidate_journal_v1";
const allowed=[
 api+".invoke_capability(text,text,jsonb)",
 api+".register_child(text,uuid,bigint,uuid,uuid)",
 api+".asset_tx(text,uuid,bigint,uuid,uuid,jsonb)",
 api+".read_committed_child(text,uuid,bigint)",
];
const forbidden=[
 api+".bind_candidate_hold(text,jsonb,text)",
 api+".issue_bound_capability(bytea,uuid,uuid,uuid,text,bigint)",
 api+".mark_committed_child(text,uuid,bigint,uuid,uuid,text,bigint)",
 "public.farm_v2_friend_batch_bind_verified_hold_candidate_v1(jsonb,text,text,text)",
 "public.farm_v2_friend_batch_lock_pair_candidate_v1(uuid,text,text,uuid,uuid,uuid,text,text,bigint,uuid,uuid,bigint)",
];
const tables=[
 "farm_v2_player_state","farm_v2_land","farm_v2_mutation","farm_v2_authorization_attempt",
 "farm_v2_friend_batch_pair_v1","farm_v2_friend_batch_candidate_scope_v1","farm_v2_friend_batch_candidate_hold_v1",
 api+".capabilities",api+".batches",
];
export const exactFarmFriendRuntimeCatalog=`
 select current_user=session_user and current_user='${runtimeRole}'
 and pg_catalog.current_database()='farm_friend_trade_qa'
 and pg_catalog.current_setting('server_version_num')::int/10000=18
 and (select count(*) from pg_catalog.pg_settings where context='postmaster' and source='configuration file'
      and ((name='neon.project_id' and setting='sweet-rain-50764830') or
           (name='neon.branch_id' and setting='br-red-pond-bidf0s14')))=2
 and exists(select from pg_catalog.pg_roles where rolname=current_user and rolcanlogin
   and not (rolsuper or rolcreaterole or rolcreatedb or rolreplication or rolbypassrls)
   and not exists(select from pg_catalog.pg_auth_members where member=pg_roles.oid))
 and pg_catalog.pg_has_role(current_user,pg_catalog.to_regrole('neondb_owner'),'MEMBER') is false
 and not pg_catalog.pg_has_role(current_user,'pg_read_all_data','MEMBER')
 and not pg_catalog.pg_has_role(current_user,'pg_write_all_data','MEMBER')
 and not pg_catalog.pg_has_role(current_user,'pg_execute_server_program','MEMBER')
 and pg_catalog.has_schema_privilege(current_user,'${api}','USAGE') is true
 and not exists(select from pg_catalog.unnest(array[${allowed.map(x=>"'"+x+"'").join(",")}]) as f(sig)
   where pg_catalog.has_function_privilege(current_user,pg_catalog.to_regprocedure(f.sig),'EXECUTE') is distinct from true)
 and not exists(select from pg_catalog.unnest(array[${forbidden.map(x=>"'"+x+"'").join(",")}]) as f(sig)
   where pg_catalog.has_function_privilege(current_user,pg_catalog.to_regprocedure(f.sig),'EXECUTE') is distinct from false)
 and not exists(select from pg_catalog.unnest(array[${tables.map(x=>"'"+(x.includes(".")?x:"public."+x)+"'").join(",")}]) as t(name)
   where pg_catalog.has_table_privilege(current_user,pg_catalog.to_regclass(t.name),'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
      is distinct from false
   or pg_catalog.has_any_column_privilege(current_user,pg_catalog.to_regclass(t.name),'SELECT, INSERT, UPDATE') is distinct from false)
 as runtime_ready`;

export async function verifyScopedFarmFriendRuntime(pool) {
 try{
   if(pool?.options&&(pool.options.user!==runtimeRole||pool.options.database!=="farm_friend_trade_qa"))return false;
   const result=await pool.query(exactFarmFriendRuntimeCatalog);
   return result?.rows?.length===1&&result.rows[0].runtime_ready===true;
 }catch{return false;}
}

/** The release QA bridge adds two runtime wrappers and one verifier wrapper.
 * The former production release RPCs and operator tables remain execute-denied
 * to both QA app roles, and no QA runtime may act as verifier or operator. */
export async function verifyScopedFarmFriendReleaseRuntime(pool) {
 if(!await verifyScopedFarmFriendRuntime(pool))return false;
 try{
  const {rows}=await pool.query(`
  select
   (select count(*) from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace
     where n.nspname='farm_v2_friend_candidate_journal_v1' and p.proname in('register_release_child','release_asset_tx')
       and p.prosecdef and pg_catalog.has_function_privilege(current_user,p.oid,'EXECUTE') and not pg_catalog.has_function_privilege('farm_v2_qa_friend_verifier',p.oid,'EXECUTE'))=2
   and (select count(*) from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace
     where n.nspname='farm_v2_friend_candidate_journal_v1' and p.proname='record_release_hold'
       and p.prosecdef and not pg_catalog.has_function_privilege(current_user,p.oid,'EXECUTE')
       and pg_catalog.has_function_privilege('farm_v2_qa_friend_verifier',p.oid,'EXECUTE'))=1
   and not pg_catalog.has_schema_privilege(current_user,'farm_v2_friend_batch_release','USAGE')
   and not pg_catalog.has_schema_privilege('farm_v2_qa_friend_verifier','farm_v2_friend_batch_release','USAGE')
   and not exists(select from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace
     where n.nspname='farm_v2_friend_batch_release' and
       (pg_catalog.has_function_privilege(current_user,p.oid,'EXECUTE')
       or pg_catalog.has_function_privilege('farm_v2_qa_friend_verifier',p.oid,'EXECUTE')))
   and not exists(select from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace
     where (n.nspname='farm_v2_friend_batch_release' or (n.nspname='farm_v2_friend_candidate_journal_v1' and c.relname='release_commit_v1')) and c.relkind in('r','p') and
       (not c.relrowsecurity
       or pg_catalog.has_table_privilege(current_user,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
       or pg_catalog.has_any_column_privilege(current_user,c.oid,'SELECT,INSERT,UPDATE')
       or pg_catalog.has_table_privilege('farm_v2_qa_friend_verifier',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
       or pg_catalog.has_any_column_privilege('farm_v2_qa_friend_verifier',c.oid,'SELECT,INSERT,UPDATE'))) as ready`);
  return rows?.length===1&&rows[0].ready===true;
 }catch{return false;}
}
