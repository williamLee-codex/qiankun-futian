import {expect,it} from "vitest";
import {ordinaryTeamQaCreateAllowed as allow} from "./farm-v2-terrace-ordinary-qa-gate";
const now=1_800_000_000_000;
const pin={actor:"a1111111-1111-4111-8111-111111111111",name:"隔離測試隊",badge:7,requestId:"named-qa-op-1",host:"farm-immutable-qa.vercel.app",deployment:"dpl_qa000000000001",buildSha:"a".repeat(40),issuedAtMs:now-1000,expiresAtMs:now+1000};
const env={FARM_V2_TERRACE_TEAM_ORDINARY_CREATE_ENABLED:"1",FARM_V2_TERRACE_TEAM_ORDINARY_QA_ENABLED:"1",FARM_V2_TERRACE_TEAM_ORDINARY_QA_PIN:JSON.stringify(pin),VERCEL_ENV:"preview",VERCEL_URL:pin.host,VERCEL_DEPLOYMENT_ID:pin.deployment,VERCEL_GIT_COMMIT_SHA:pin.buildSha};
const intent={actor:pin.actor,app:"qiankun-futian",name:pin.name,badge:pin.badge,requestId:pin.requestId,host:pin.host};
it("allows one exact pinned intent and repeat during its short preview window",()=>{
 expect(allow(env,intent,now)).toBe(true);
 expect(allow(env,intent,now+999)).toBe(true);
 expect(allow(env,intent,now+1000)).toBe(false);
});
it("cannot substitute for off public flag or missing deployment evidence",()=>{
 for(const bad of [{},{...env,FARM_V2_TERRACE_TEAM_ORDINARY_CREATE_ENABLED:"0"},{...env,FARM_V2_TERRACE_TEAM_ORDINARY_QA_ENABLED:"0"},{...env,VERCEL_ENV:"production"},{...env,VERCEL_DEPLOYMENT_ID:"other"},{...env,VERCEL_URL:"other.vercel.app"},{...env,VERCEL_GIT_COMMIT_SHA:undefined}])
  expect(allow(bad,intent,now)).toBe(false);
});
it("does not allow a different name, account, badge, request or alias",()=>{
 for(const patch of [{actor:"another"},{app:"other"},{name:pin.name+" "},{badge:8},{requestId:"another"},{host:"www.example.com"}])
  expect(allow(env,{...intent,...patch},now)).toBe(false);
});
it("rejects malformed, future-issued, or longer-lasting authorization",()=>{
 for(const p of [null,{...pin,issuedAtMs:now+10},{...pin,expiresAtMs:now+16*60_000},{...pin,extra:"no"}])
  expect(allow({...env,FARM_V2_TERRACE_TEAM_ORDINARY_QA_PIN:JSON.stringify(p)},intent,now)).toBe(false);
});
