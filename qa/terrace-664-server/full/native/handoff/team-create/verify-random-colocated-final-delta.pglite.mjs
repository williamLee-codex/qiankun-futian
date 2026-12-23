import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import {pathToFileURL} from 'node:url';import {execFileSync} from 'node:child_process';
const {PGlite}=await import(pathToFileURL(process.env.LOCAL_PGLITE_MODULE).href);const db=new PGlite();
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');const [actor,captain,member,team,op,attempt]=[1,2,3,4,5,6].map(id),week='2026-12-21',term='2026-12-21 00:00:00Z';
const read=f=>readFileSync('docs/sql/candidates/'+f,'utf8');
const helper=readFileSync(new URL('./verify-random-dual-db-seat-diff.pglite.mjs',import.meta.url),'utf8').match(/await db\.exec\(`([\s\S]+?)\x60\)/)[1];
const fixture=helper.replace(/\$\{(\w+)\}/g,(_,k)=>({actor,captain,member,team,op,week,term}[k])).replace('request_id text,lane smallint);',"request_id text,lane smallint,seat_no smallint,admission_kind text CHECK(admission_kind IN ('direct_join','ordinary_create')),UNIQUE(actor_id,request_id));").replace('VALUES(true,true);','VALUES(true,false);');
const core=execFileSync('git',['show','b50fc0d4:qa/farm-batch-candidate/terrace-random-native-friend-receipt.review.sql'],{cwd:process.env.CORE_SOURCE,encoding:'utf8'});
const one=async(sql,values=[]) => (await db.query(sql,values)).rows[0]?.result;
const call=async(actorId=actor,attemptId=attempt,request='same-db-1')=>{await db.exec('set session authorization farm_v2_runtime');try{return await one("select farm_v2_terrace.match_native_colocated_team_v1($1,$2,$3,$4) result",[actorId,attemptId,request,week]);}finally{await db.exec('set session authorization postgres');}};
const snap=async()=> (await db.query(`select (select count(*)::int from farm_v2_terrace.team_seats_v1 where occupant_id='${actor}') seats,(select count(*)::int from public.platform_friendships) friends,(select count(*)::int from farm_terrace_random_friend.receipt) core_receipts,(select count(*)::int from farm_v2_terrace.random_recovery_v1) farm_receipts`)).rows[0];
try{
 await db.exec(fixture.replace(/ CREATE TABLE farm_v2_terrace.random_opt_in[^;]+;/g,'').replace(/ INSERT INTO farm_v2_terrace.random_opt_in[^;]+;/g,''));
 // Capacity is deliberately a fixture, NOT the canonical Core capacity proof.
 // The already verified Core and Farm provider bodies run unchanged. Only the
 // new co-located all-or-nothing adapter, exact permit and lost retry is tested.
 await db.exec(`CREATE TABLE public.platform_friendships(user_a_id uuid,user_b_id uuid,status text,blocked_by_user_id uuid,created_at timestamptz,updated_at timestamptz,PRIMARY KEY(user_a_id,user_b_id));
 CREATE TABLE public.farm_v2_authorization_attempt(id uuid,user_id text,request_id text,action text,state text);
 CREATE TABLE public.farm_v2_paid_operations(id uuid,user_id uuid,request_id text,action text,state text);
 CREATE TABLE public.capacity_fixture(full_ boolean); INSERT INTO public.capacity_fixture VALUES(true);
 CREATE FUNCTION public.farm_v2_friend_capacity(uuid) RETURNS integer LANGUAGE sql AS 'SELECT 30';
 CREATE FUNCTION public.farm_v2_assert_friend_capacity(uuid,uuid) RETURNS void LANGUAGE plpgsql AS $$BEGIN IF (SELECT full_ FROM public.capacity_fixture) THEN RAISE EXCEPTION 'FRIEND_CAPACITY_FULL'; END IF; END$$;`);
 await db.exec(read('0013_farm_v2_terrace_native_random_opt_in.candidate.sql'));await db.query('insert into farm_v2_terrace.random_opt_in_v1 values('+[week,team,captain,term].map((_,i)=>'$'+(i+1)).join(',')+',true,1)',[week,team,captain,term]);await db.exec(read('0015_farm_v2_terrace_random_recovery.candidate.sql'));await db.exec(read('0014_farm_v2_terrace_native_random_roster.candidate.sql'));
 await db.exec("SET farm_v2.terrace_random_admission_install='reviewed-candidate';SET farm_v2.terrace_random_confirmed_admit_install='reviewed-candidate';SET farm_v2.terrace_random_friend_install='reviewed-candidate'");
 await db.exec(read('farm-terrace-random-dual-db-admission.candidate.sql'));await db.exec(read('farm-terrace-native-random-confirmed-admit.candidate.sql'));await db.exec(core);
 await db.exec("SELECT set_config('farm_v2.terrace_core_assert_source_sha256',encode(sha256(convert_to(pg_get_functiondef('public.farm_v2_assert_friend_capacity(uuid,uuid)'::regprocedure),'UTF8')),'hex'),false);SELECT set_config('farm_v2.terrace_core_capacity_source_sha256',encode(sha256(convert_to(pg_get_functiondef('public.farm_v2_friend_capacity(uuid)'::regprocedure),'UTF8')),'hex'),false)");
 await db.exec(read('terrace-native-colocated-random-release.candidate.sql'));
 await db.exec('grant usage on schema farm_v2_terrace to farm_v2_runtime');
 await db.query("INSERT INTO public.farm_v2_authorization_attempt VALUES($1,$2,'same-db-1','POST:/farm/v2/terrace/team/match','OPEN')",[attempt,actor]);
 assert.equal((await call()).status,'identity_required');
 await db.query("INSERT INTO public.farm_v2_paid_operations VALUES($1,$2,'same-db-1','POST:/farm/v2/terrace/team/match','OPEN')",[attempt,actor]);assert.equal((await call()).status,'closed');
 await db.exec('update farm_v2_terrace.random_colocated_gate_v1 set enabled=true;update farm_v2_terrace.random_opt_in_gate_v1 set enabled=true;update farm_v2_terrace.random_dual_db_admission_gate_v1 set enabled=true;update farm_terrace_random_friend.gate set enabled=true');
 await db.exec('set session authorization farm_v2_runtime');const panel=await one('select farm_v2_terrace.read_native_random_status_v1($1) result',[captain]);await db.exec('set session authorization postgres');assert.equal(panel.status,'ok');assert.equal(panel.captains.length,1);assert.equal(panel.captains[0].teamId,team);assert.equal(panel.captains[0].revision,1);assert.equal((await call()).status,'friend_capacity_full');assert.deepEqual(await snap(),{seats:0,friends:0,core_receipts:0,farm_receipts:0});
 await db.exec("update public.capacity_fixture set full_=false;create function public.fail_colocated_admit() returns trigger language plpgsql AS $$begin if NEW.state='completed' then raise exception 'FORCED_AFTER_SEAT'; end if; return NEW; end$$;create trigger fail_colocated_admit before update on farm_v2_terrace.random_recovery_v1 for each row execute function public.fail_colocated_admit()");
 await assert.rejects(call(),/FORCED_AFTER_SEAT/);assert.deepEqual(await snap(),{seats:0,friends:0,core_receipts:0,farm_receipts:0});
 await db.exec('drop trigger fail_colocated_admit on farm_v2_terrace.random_recovery_v1');const joined=await call();assert.deepEqual(joined,{status:'joined',teamId:team,week,seat:3});assert.deepEqual(await snap(),{seats:1,friends:1,core_receipts:1,farm_receipts:1});
 await db.exec('update farm_v2_terrace.random_colocated_gate_v1 set enabled=false');assert.deepEqual(await call(),joined);assert.deepEqual(await snap(),{seats:1,friends:1,core_receipts:1,farm_receipts:1});
 console.log('TERRACE_RANDOM_COLOCATED_DELTA_PASS');
}catch(e){console.error(e);process.exitCode=1;}finally{await db.close();}
