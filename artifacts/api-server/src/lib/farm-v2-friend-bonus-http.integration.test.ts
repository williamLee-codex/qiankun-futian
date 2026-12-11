import {execFileSync} from "node:child_process";
import {once} from "node:events";
import {randomUUID} from "node:crypto";
import {it,expect,vi} from "vitest";

const psql=process.env.FARM_V2_FRIEND_QA_PSQL;
it.skipIf(!psql)("real Farm HTTP uses verified Core friend counts, snapshots sow and credits each harvest once",async()=>{
 const realFetch=globalThis.fetch;
 const verifySpirit=process.env.FARM_V2_SPIRIT_QA==="1";
 const user=randomUUID(),other=randomUUID(),peers=Array.from({length:12},()=>randomUUID());
 const admin=(command:string)=>execFileSync(psql!,["-X","-A","-t","-v","ON_ERROR_STOP=1","-h","127.0.0.1","-p","57444","-U","postgres","-d","farm_v2_chaos_qa","-c",command],{encoding:"utf8"}).trim();
 expect(admin("select current_database()||'|'||host(inet_server_addr())")).toBe("farm_v2_chaos_qa|127.0.0.1");
 const uuids=[user,other,...peers].map(id=>`('${id}')`).join(",");
 admin(`insert into auth.users(id) values${uuids};
 update auth.users set banned_until=now()+interval '24 hours' where id='${peers[10]}';`);
 const link=(peer:string,blocked=false)=>admin(`insert into public.platform_friendships(user_a_id,user_b_id,status,blocked_by_user_id)
 values(least('${user}'::uuid,'${peer}'::uuid),greatest('${user}'::uuid,'${peer}'::uuid),
 '${blocked?"blocked":"active"}',${blocked?`'${user}'`:"NULL"});`);
 for(const peer of [...peers.slice(0,4),peers[10]])link(peer);
 link(peers[11],true);
 for(const [k,v] of Object.entries({
  DATABASE_URL:"postgres://farm_v2_runtime@127.0.0.1:57444/farm_v2_chaos_qa",VERCEL_ENV:"",
  FARM_V2_ENTRY_ENABLED:"1",PLATFORM_BASE_URL:"https://platform.test",FARM_V2_BRIDGE_SHARED_SECRET:"local-test-only",
  REPLIT_APP_SHARED_SECRET:"local-test-only",FARM_V2_TALISMAN_ENABLED:"0",FARM_V2_ADDITIVE_HARVEST_ENABLED:"1",
  FARM_V2_PLANTER_GROWTH_ENABLED:"1",FARM_V2_FRIEND_BONUS_ENABLED:"1",
  FARM_V2_ADDITIVE_HARVEST_FROM_MS:String(Date.now()-60_000),
  FARM_V2_SPIRIT_YIELD_ENABLED:verifySpirit?"1":"0",
 }))vi.stubEnv(k,v);
 const {pool}=await import("@workspace/db");
 const {ensureFarmV2PlayerInitialized}=await import("./farm-v2-init");
 for(const id of [user,other]){
  await ensureFarmV2PlayerInitialized({userId:id});
  admin(`update farm_v2_player_state set warehouse_state=jsonb_set(warehouse_state,'{seeds}','{"1":80,"2":30,"3":40,"4":40,"5":40,"6":40}'),
   first_farm_entered_at=now()-interval '10 days',effective_paid_crystals=1000,
   access_state='{"historicallyUnlocked":[1,2,3,4,5,6],"accessActive":[1,2,3,4,5,6],"firstUnlockedAt":{"6":1700000000000},"firstChaosSeedGranted":true}'
   where user_id='${id}';
   update farm_v2_land set access_active=true,lifecycle='EMPTY' where user_id='${id}';`);
 }
 const token=(who:number)=>"fvs1."+(who===1?"C":"D").repeat(43);
 vi.stubGlobal("fetch",async(input:URL|string,init?:RequestInit)=>{
  const url=new URL(String(input));
  if(url.hostname!=="platform.test")throw new Error("Unexpected external call in isolated fixture");
  const data=JSON.parse(String(init?.body));
  if(url.pathname.endsWith("/identity")){
   const userId=data.launchToken===token(1)?user:data.launchToken===token(2)?other:null;
   return userId?Response.json({userId,appId:"qiankun-futian",expiresAt:new Date(Date.now()+600_000).toISOString()}):
    Response.json({error:"FARM_SESSION_NOT_ACTIVE"},{status:401});
  }
  if(url.pathname.endsWith("/authorization")) return Response.json(data.phase==="end"?{settled:true}:
   {operationId:data.operationId,effectivePaidCrystals:1000});
  throw new Error("Unexpected Core path "+url.pathname);
 });
 const {default:app}=await import("../app");
 const server=app.listen(0,"127.0.0.1");await once(server,"listening");
 try {
  const a=server.address();if(!a||typeof a==="string")throw new Error("missing test server");
  const send=async(path:string,key:string,body?:Record<string,unknown>,actor=1)=>{
   const x=await realFetch(`http://127.0.0.1:${a.port}/api/farm/v2/${path}`,{
    method:body?"POST":"GET",headers:{authorization:"Bearer "+token(actor),"x-request-id":key,"content-type":"application/json"},
    ...(body?{body:JSON.stringify(body)}:{})});
   const data=await x.json() as {fieldBonusSources:{friendship:{growthPercent:number;activeFriendCount:number;harvestPercent:number;applied:boolean}};land:{maturesAt:number;plantedAt:number};warehouse:{seeds:Record<number,number>;harvestSettlementV1:{batchByLand:Record<number,{friendshipPercent:number}>}};sown:number[];harvestCarry:unknown};
   expect(x.status,JSON.stringify(data)).toBe(200);
   return data;
  };
  const current=async(actor=1)=>(await send("bonuses?activeFriendCount=99999","read-count",undefined,actor)).fieldBonusSources.friendship;
  expect(await current()).toEqual({activeFriendCount:4,applied:true,growthPercent:0,harvestPercent:0});
  link(peers[4]);
  expect((await current()).growthPercent).toBe(1);
  const [sow,replay]=await Promise.all([send("lands/1/sow","sow-stable",{friendshipPercent:501}),
   send("lands/1/sow","sow-stable",{})]);
  expect(sow.land.maturesAt-sow.land.plantedAt).toBe(Math.ceil(14_400_000*100/101));
  expect(replay.land).toEqual(sow.land);
  expect(sow.warehouse.seeds[1]).toBe(60);
  expect(sow.warehouse.harvestSettlementV1.batchByLand[1].friendshipPercent).toBe(1);
  for(const peer of peers.slice(5,10))link(peer);
  expect(await current()).toEqual({activeFriendCount:10,applied:true,growthPercent:2,harvestPercent:2});
  expect((await current(2)).growthPercent).toBe(0);
  const quick=await send("quick-actions","quick-verified",{action:"sow",friendshipPercent:1000});
  expect(quick.sown).toEqual([2,3,4,5,6]);
  expect(admin(`select warehouse_state#>>'{harvestSettlementV1,batchByLand,6,friendshipPercent}' from farm_v2_player_state where user_id='${user}'`)).toBe("2");
  admin(`update farm_v2_land set matures_at=planted_at+interval '1 millisecond',lifecycle='MATURE' where land_id=1 and user_id='${user}'`);
  if(verifySpirit)admin(`update farm_v2_player_state set pet_state='${JSON.stringify({
   owned:["尋星犬"],activePetId:"尋星犬",activeUntil:Date.now()+600_000,
  })}' where user_id='${user}'`);
  const [harvest,again]=await Promise.all([send("lands/1/harvest","harvest-stable",{}),send("lands/1/harvest","harvest-stable",{})]);
  expect(harvest.harvestCarry).toEqual({landId:1,cropHundredths:verifySpirit?2220:2020,carryIn:0,carryOut:20,creditedQuantity:verifySpirit?22:20});
  expect(again.harvestCarry).toEqual(harvest.harvestCarry);
  expect(admin(`select warehouse_state#>>'{crops,1}' from farm_v2_player_state where user_id='${user}'`)).toBe(verifySpirit?"22":"20");
  expect(admin(`select warehouse_state#>>'{crops,1}' from farm_v2_player_state where user_id='${other}'`)).toBe("0");
  if(verifySpirit){
   admin(`update farm_v2_player_state set pet_state='${JSON.stringify({
    owned:["乾坤麒麟"],activePetId:"乾坤麒麟",activeUntil:Date.now()+600_000,
   })}' where user_id='${user}'; update farm_v2_land
    set matures_at=planted_at+interval '1 millisecond',lifecycle='MATURE' where land_id IN(2,6) and user_id='${user}'`);
   const two=await send("lands/2/harvest","spirit-field-2",{});
   const six=await send("lands/6/harvest","spirit-field-6",{});
   expect(two.harvestCarry).toMatchObject({cropHundredths:1170,creditedQuantity:11,carryOut:70});
   expect(six.harvestCarry).toMatchObject({cropHundredths:102,creditedQuantity:1,carryOut:2});
  }
 } finally {
  await new Promise<void>(resolve=>server.close(()=>resolve())); vi.unstubAllGlobals(); await pool.end();
 }
},25000);
