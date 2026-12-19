import {describe,expect,it} from "vitest";
import {oneClickLoopbackOnly, parseOneClickBody} from "./farm-friend-one-click-http-policy";
const cfg={NODE_ENV:"test",FARM_V2_ONE_CLICK_FRIEND_PROOF:"1",DATABASE_URL:"postgres://postgres@127.0.0.1:5454/farm_v2_friend_one_click",PLATFORM_BASE_URL:"http://127.0.0.1:5501"};
describe("private friend-operation HTTP proof gate",()=>{
 it("requires a dedicated local database, test platform and loopback peer",()=>{
  expect(oneClickLoopbackOnly(cfg,"127.0.0.1")).toBe(true);
  expect(oneClickLoopbackOnly(cfg,"10.0.0.1")).toBe(false);
  expect(oneClickLoopbackOnly({...cfg,VERCEL_ENV:"preview"},"127.0.0.1")).toBe(false);
  expect(oneClickLoopbackOnly({...cfg,NODE_ENV:"production"},"127.0.0.1")).toBe(false);
  expect(oneClickLoopbackOnly({...cfg,DATABASE_URL:cfg.DATABASE_URL+"?host=other.invalid"},"127.0.0.1")).toBe(false);
  expect(oneClickLoopbackOnly({...cfg,PLATFORM_BASE_URL:"https://platform.invalid"},"127.0.0.1")).toBe(false);
 });
 it("does not take a client-selected field, account, clock or quota",()=>{
  expect(parseOneClickBody({kind:"BORROW"})).toBe("BORROW");
  for (const extra of [{landId:6},{dailyLimit:90},{userId:"other"},{now:0},{requestId:"x"}])
   expect(()=>parseOneClickBody({kind:"ASSIST",...extra})).toThrow("INVALID_FRIEND_REQUEST");
 });
});
