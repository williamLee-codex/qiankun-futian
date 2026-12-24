const fs=require('node:fs');
const {PGlite}=require('C:/Users/willi/farm-boards-pglite-36035a3/node_modules/@electric-sql/pglite');
const assert=require('node:assert/strict');
const fixture='C:/Users/willi/farm-merit-production-narrow-20261220/qa/';
const extras=__dirname+'/canonical-ledger-qa-baseline.sql';
(async()=>{
 const db=new PGlite(); const exec=async s=>db.exec(s); const one=async s=>(await db.query(s)).rows[0];
 const u='00000000-0000-4000-a000-000000000001';
 const req=i=>`10000000-0000-4000-a000-${String(i).padStart(12,'0')}`;
 const donate=(id,amount)=>one(`SELECT public.farm_v2_merit_donate('${u}','${id}',${amount},clock_timestamp()) AS r`).then(x=>x.r);
 const plant=async key=>{
  const permit=req(99);
  await exec(`INSERT INTO public.farm_v2_authorization_attempt VALUES('${permit}','${u}','${key}','POST:/farm/v2/workshop','OPEN');`);
  return (await one(`SELECT public.farm_v2_merit_workshop('${permit}','${u}','${key}','{"kind":"plantMountain","species":4}',true) r`)).r;
 };
 const read=async func=>{ await exec('BEGIN; SET LOCAL SESSION AUTHORIZATION farm_v2_runtime;');try{return (await one(`select ${func} r`)).r;}finally{await exec('ROLLBACK;')}};
 const state=()=>one(`select farm_v2_rank.merit_workshop_state('${u}',warehouse_state,statement_timestamp()) || public.farm_v2_merit_owned_realms('${u}') r FROM public.farm_v2_player_state WHERE user_id='${u}'`).then(x=>x.r);
 const quote=()=>read(`public.farm_v2_merit_canonical_quote('${u}',100)`);
 const wallet=()=>one(`select balance from farm_v2_bank.wallets where user_id='${u}'`).then(x=>x.balance);
 await exec(fs.readFileSync(fixture+'merit-mail-local-fixture.sql','utf8'));
 await exec(fs.readFileSync(fixture+'merit-realm-mail-cutover-20261224.sql','utf8'));
 await exec(fs.readFileSync(extras,'utf8'));
 await exec(`INSERT INTO auth.users(id) VALUES('${u}'); INSERT INTO core.users(auth_user_id,status) VALUES('${u}','active'); INSERT INTO public.core_wallets(owner_id) VALUES('${u}'); INSERT INTO farm_v2_rank.participants(member_id,is_test) VALUES('${u}',true); INSERT INTO farm_v2_bank.wallets(user_id,balance) VALUES('${u}',50000); INSERT INTO public.farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state) VALUES('${u}','{}','{"workshop":{"materials":{},"pots":[{"id":"p1","species":4,"grade":"神","displayed":true},{"id":"p2","species":4,"grade":"神","displayed":false},{"id":"p3","species":4,"grade":"神","displayed":false}]}}','{}','{}','{}');`);
 const paid100=await donate(req(1),100); const paid500=await donate(req(2),500);
 assert.equal(paid500.meritTotal,600);
 const planted=await plant('actual-plant-1'); assert.equal(planted.merit,'1000');
 assert.equal(planted.auraGain,24);
 assert.equal((await one(`select count(*)::int n from farm_v2_rank.merit_events`)).n,1);
 console.log('Before repair: independent receipt totals 600 and 1000; native cumulative incorrectly 1000.');
 await exec(fs.readFileSync('deploy/farm-v2-api/migrations/merit-canonical-receipts-v1-up.sql','utf8'));
 let s=await state(); assert.equal(s.merit,'1600'); assert.equal(s.monthCoins,'600'); assert.equal(s.permanentAura,'24'); assert.equal(s.realm,3);
 assert.deepEqual(s.history.map(x=>[x.species,x.coins,x.merit,x.permanentAura,x.total]),[[4,0,1000,24,'1600'],[null,500,500,0,'600'],[null,100,100,0,'100']]);

 const before=await wallet(); const next=await donate(req(3),1400); assert.equal(next.meritTotal,3000);assert.deepEqual(next.newRealms,[4]);assert.equal(await wallet(),before-1400);
 assert.deepEqual(await donate(req(3),1400),next); assert.equal(await wallet(),before-1400);
 const native=await plant('actual-plant-2'); assert.equal(native.merit,'4000'); assert.equal(native.auraGain,24);
 s=await state();assert.equal(s.merit,'4000');assert.equal(s.permanentAura,'48');assert.equal(s.mountains[3].planted,'2');assert.equal(s.monthCoins,'2000');assert.equal(s.history.length,5);
 assert.equal((await one('select merit::text from farm_v2_rank.merit_totals')).merit,'2000');
 assert.deepEqual(await donate(req(2),500),paid500); // immutable historical receipt unchanged
 assert.equal((await one('select count(*)::int from farm_v2_rank.merit_pending_realms')).count,4);
 const walletBeforeFailure=await wallet();
 await exec(`CREATE FUNCTION public.qa_fail_merit() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN IF NEW.level=5 THEN RAISE EXCEPTION 'QA injected failure'; END IF; RETURN NEW; END$$;CREATE TRIGGER qa_fail_merit BEFORE INSERT ON farm_v2_rank.merit_pending_realms FOR EACH ROW EXECUTE FUNCTION public.qa_fail_merit();`);
 await assert.rejects(()=>donate(req(4),6000),/QA injected failure/);assert.equal(await wallet(),walletBeforeFailure);assert.equal((await state()).merit,'4000');
 assert.equal((await one(`SELECT count(*)::int n FROM public.farm_v2_merit_donations WHERE request_id='${req(4)}'`)).n,0);
 await exec('SET SESSION AUTHORIZATION farm_v2_runtime;');
 const realPublic=(await one(`select public.farm_v2_merit_canonical_state('${u}') r`)).r; assert.equal(realPublic.merit,'4000');
 const q=(await one(`select public.farm_v2_merit_canonical_quote('${u}',100) r`)).r;assert.equal(q.gain,'100');assert.equal(q.currentMerit,'4000');assert.equal(q.coins,'2000');
 console.log('PASS canonical state/quote 1600, 600 monthly, +24; chronological history; legacy donation +1400 crosses only level4, replay exact; native plant adds +1000/+24, original receipts unchanged; injection rolls coin debit and donation back.');
 await db.close();
})().catch(e=>{console.error(e.message,e.code,e.where,e.detail,e.query?.slice(0,1000));process.exitCode=1;});



