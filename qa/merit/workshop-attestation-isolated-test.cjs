const fs=require('node:fs'); const {createHash}=require('node:crypto'); const {AsyncLocalStorage}=require('node:async_hooks'); const assert=require('node:assert/strict');
const {PGlite}=require('C:/Users/willi/farm-boards-pglite-36035a3/node_modules/@electric-sql/pglite');
const candidate=process.argv[2]; if(!candidate)throw Error('Provide the attested copied Farm API index.mjs path');
const bundle=fs.readFileSync(candidate,'utf8'); const get=(begin,end)=>{const a=bundle.indexOf(begin),b=bundle.indexOf(end,a);assert(a>=0&&b>a);return bundle.slice(a,b)};
const authority=new AsyncLocalStorage(); const {canonicalMountainWorkshop,canonicalMountainWorkshopReady,sourceHash,attest,signature}=new Function('createHash','farmAuthorityContext',get('var signature = "public.farm_v2_merit_workshop','// src/lib/farm-v2-mountain-read-projection.ts')+';return {canonicalMountainWorkshop,canonicalMountainWorkshopReady,sourceHash,attest,signature}') (createHash,authority);
const projectMountainReadOnly=new Function(get('var meritBySpecies = [500,','// src/routes/farm-v2-mountain-read.ts')+';return projectMountainReadOnly')();
const oldPin='0707298f6a54c88f2649478993a4c4e88e9114253a46fdd1626d92837edbca42';
const newPin='b3973dd32e000d26edf4a0b88530ee2cebf190206d5edeff8767d937ad41ebad';
const read=p=>fs.readFileSync(p,'utf8').replace(/\r\n/g,'\n'); const digest=x=>createHash('sha256').update(x).digest('hex');
const fixture='C:/Users/willi/farm-merit-production-narrow-20261220/qa/'; const user='00000000-0000-4000-a000-000000000001',permit='10000000-0000-4000-a000-000000000099';
async function setup(repaired){
 const db=new PGlite();const exec=async s=>db.exec(s), one=async q=>(await db.query(q)).rows[0];
 await exec(read(fixture+'merit-mail-local-fixture.sql'));await exec(read(fixture+'merit-realm-mail-cutover-20261224.sql'));await exec(read('qa/merit/canonical-ledger-qa-baseline.sql'));await exec(read('qa/merit/mountain-snapshot-qa-baseline.sql'));
 await exec(`REVOKE ALL ON FUNCTION ${signature} FROM PUBLIC,anon,authenticated,service_role;GRANT EXECUTE ON FUNCTION ${signature} TO farm_v2_runtime;`);
 const orig=(await one(`select pg_get_functiondef('${signature}'::regprocedure) def`)).def;assert.equal(digest(orig),oldPin);
 await exec(`INSERT INTO auth.users(id) VALUES('${user}'); INSERT INTO core.users(auth_user_id,status) VALUES('${user}','active'); INSERT INTO public.core_wallets(owner_id) VALUES('${user}'); INSERT INTO farm_v2_rank.participants(member_id,is_test) VALUES('${user}',true); INSERT INTO farm_v2_bank.wallets(user_id,balance) VALUES('${user}',50000); INSERT INTO public.farm_v2_player_state(user_id,access_state,warehouse_state,mission_state,pet_state,farmer_state) VALUES('${user}','{}','{"workshop":{"materials":{},"pots":[{"id":"p1","species":4,"grade":"神","displayed":true,"acquiredAt":1800000000000},{"id":"p2","species":4,"grade":"神","displayed":false,"acquiredAt":1800000000000}]}}','{}','{}','{}'); INSERT INTO public.farm_v2_authorization_attempt VALUES('${permit}','${user}','native-plant-attest','POST:/farm/v2/workshop','OPEN');`);
 await exec(`select public.farm_v2_merit_donate('${user}','10000000-0000-4000-a000-000000000001',100,clock_timestamp()); select public.farm_v2_merit_donate('${user}','10000000-0000-4000-a000-000000000002',500,clock_timestamp());`);
 if(repaired){await exec(read('deploy/farm-v2-api/migrations/merit-canonical-receipts-v1-up.sql'));assert.equal(digest((await one(`select pg_get_functiondef('${signature}'::regprocedure) def`)).def),newPin)}
 await exec('SET SESSION AUTHORIZATION farm_v2_runtime;');
 const connect=async()=>({query:(q,args)=>db.query(q,args),release(){}});
 return {db,connect,one};
}
(async()=>{
 assert.equal(sourceHash,newPin);
 const old=await setup(false);const oldRows=(await old.db.query(attest,[signature])).rows;assert.equal(oldRows[0].ready,true);assert.equal(digest(oldRows[0].definition),oldPin);
 assert.equal(await canonicalMountainWorkshopReady(old.connect)(),false);
 const denied=await authority.run({userId:user,operationId:permit},()=>canonicalMountainWorkshop(old.connect)(user,'native-plant-attest',{kind:'plantMountain',species:4}));assert.equal(denied,null);
 await old.db.close();
 const modern=await setup(true);const rows=(await modern.db.query(attest,[signature])).rows;assert.equal(rows[0].ready,true);assert.equal(digest(rows[0].definition),newPin);
 assert.equal(await canonicalMountainWorkshopReady(modern.connect)(),true);
 const forged=async()=>({query:async q=>{if(q===attest)return {rows:[{...rows[0],definition:rows[0].definition+'\n-- tampered'}]};if(q.startsWith('BEGIN')||q==='ROLLBACK')return {rows:[]};throw Error('forged source attempted mutation')},release(){}});
 assert.equal(await canonicalMountainWorkshopReady(forged)(),false);
 assert.equal(await authority.run({userId:user,operationId:permit},()=>canonicalMountainWorkshop(forged)(user,'native-plant-attest',{kind:'plantMountain',species:4})),null);
 const noAcl=async()=>({query:async q=>{assert.equal(q,attest);return {rows:[{...rows[0],ready:false}]}},release(){}});assert.equal(await canonicalMountainWorkshopReady(noAcl)(),false);
 const planted=await authority.run({userId:user,operationId:permit},()=>canonicalMountainWorkshop(modern.connect)(user,'native-plant-attest',{kind:'plantMountain',species:4}));assert.equal(planted.status,'committed');assert.equal(planted.meritGain,1000);assert.equal(planted.permanentAuraGain,24);
 const raw=(await modern.one(`select public.farm_v2_mountain_canonical_snapshot('${user}') r`)).r;const mountain=projectMountainReadOnly(raw.snapshot);assert.equal(mountain.status,'ok');assert.equal(mountain.merit,'1600');assert.equal(mountain.permanentAura,'24');assert.equal(mountain.history.length,3);assert.equal(mountain.history[0].total,'1600');
 const merit=(await modern.one(`select public.farm_v2_merit_canonical_state('${user}') r`)).r;assert.equal(merit.merit,'1600');assert.equal(merit.history.length,3);assert.equal(merit.monthCoins,'600');
 // Mount the exact route implementation and dependency block loaded by api/index.mjs.
 const mount=new Function(get('// src/routes/farm-v2-merit.ts','// src/lib/farm-v2-random-pot.ts')+';return mountFarmV2Merit')();
 const mountStart='mountFarmV2Merit(router2, {';
 const mountEnd='  enabled: () => process.env.FARM_V2_MERIT_ENABLED';
 const realDeps=new Function('pool', 'return ({'+get(mountStart,mountEnd).slice(mountStart.length)+'})')({query:(q,args)=>modern.db.query(q,args)});
 let handler;
 mount({all:(path,h)=>{assert.equal(path,'/farm/v2/merit');handler=h}}, {...realDeps,enabled:()=>true,now:()=>Date.now()});
 const request=async(method,body,authorized=true)=>{
   let result;let code=200;let cache;
   const res={locals:{authenticatedUserId:user,authenticatedAppId:authorized?'qiankun-futian':'other'},setHeader:(k,v)=>{if(k==='Cache-Control')cache=v},status(n){code=n;return this},json(x){result=x}};
   await handler({method,body},res);assert.equal(cache,'private, no-store');return {code,result};
 };
 for(const [method,body] of [['GET',undefined],['POST',{kind:'meritState'}]]){
   const actual=await request(method,body);assert.equal(actual.code,200);assert.equal(actual.result.merit,'1600');assert.equal(actual.result.history.length,3);assert.equal(actual.result.monthCoins,'600');
 }
 const quote=await request('POST',{kind:'quoteMeritDonation',amount:100});assert.equal(quote.code,200);assert.equal(quote.result.currentMerit,'1600');assert.equal(quote.result.gain,'100');
 assert.equal((await request('GET',undefined,false)).code,403);
 assert.equal((await request('POST',{kind:'quoteMeritDonation',amount:-1})).code,409);
 console.log('PASS actual loaded serverless route GET/POST state 1600; quote 1600+100; wrong app and invalid amount rejected.');
 console.log('PASS actual bundled readiness+transaction with live-shaped PostgreSQL function definitions and runtime-only ACL: old pin rejected; exact new pin accepted; tampered definition refused before mutation; failed ACL refused. Real isolated native plant, raw Mountain projection and canonical Merit state BOTH 1600 (not 2200), three receipts.');
 await modern.db.close();
})().catch(e=>{console.error(e.message,e.code,e.where,e.detail,e.query?.slice(0,500));process.exitCode=1;});
