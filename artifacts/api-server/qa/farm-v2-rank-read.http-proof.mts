import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import {once} from "node:events";
import {createServer} from "node:http";
import test from "node:test";
import express from "express";
import { requireFarmV2LaunchIdentity } from "../src/middlewares/farm-v2-launch-auth";
import { gateFarmV2RankRead, registerFarmV2RankReadRoutes } from "../src/lib/farm-v2-rank-read";

test("loopback HTTP exercises genuine launch guard, both rank routes, preview gate and SELECT dispatch", async (t) => {
  const user = "12345678-1234-1234-abcd-123456789abc";
  const valid = "fvs1." + "a".repeat(43);
  const unknown = "fvs1." + "b".repeat(43);
  const wrongApp = "fvs1." + "c".repeat(43);
  const secret = randomBytes(16).toString("hex");
  const prev: Record<string, string | undefined> = {};
  for (const key of ["PLATFORM_BASE_URL", "FARM_V2_BRIDGE_SHARED_SECRET", "REPLIT_APP_SHARED_SECRET", "VERCEL_ENV", "FARM_V2_RANK_READ_PREVIEW", "VERCEL_OIDC_TOKEN", "FARM_V2_PLATFORM_AUTOMATION_SECRET"]) prev[key]=process.env[key];
  t.after(() => { for (const [k,v] of Object.entries(prev)) { if (v===undefined) delete process.env[k]; else process.env[k]=v; } });
  const listener = async (server: ReturnType<typeof createServer>) => {
    server.listen(0, "127.0.0.1");
    t.after(() => { server.closeAllConnections(); server.close(); });
    await once(server, "listening");
    const bind = server.address();
    assert(bind && typeof bind !== "string");
    return "http://127.0.0.1:" + bind.port;
  };
  let validations=0;
  const authority = await listener(createServer(async (req,res)=>{
    const chunks=[]; for await (const x of req) chunks.push(x);
    const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (req.url!=="/api/replit/farm-v2/identity" || req.method!=="POST"
      || !Object.values(req.headers).includes(secret) || parsed.farmV2!==true) {res.writeHead(400).end();return;}
    validations++;
    res.setHeader("content-type","application/json");
    if(parsed.launchToken===valid || parsed.launchToken===wrongApp) {
      res.end(JSON.stringify({userId:user,appId:parsed.launchToken===valid?"qiankun-futian":"wrong-app"}));
    } else res.writeHead(401).end("{}");
  }));
  // The real platform fetch must retain its HTTPS-only Preview guard. The
  // test intercepts only this pinned fake hostname and sends to loopback.
  const fakeAuthority = "https://farm-rank-authority.invalid";
  const enc=(x:object)=>Buffer.from(JSON.stringify(x)).toString("base64url");
  const oidc=enc({alg:"HS256",typ:"JWT"})+"."+enc({iat:Math.floor(Date.now()/1000),exp:Math.floor(Date.now()/1000)+600})+".c3ludGhldGlj";
  const nativeFetch=globalThis.fetch;
  t.after(()=>{globalThis.fetch=nativeFetch});
  globalThis.fetch=async (input,init)=>{
    const url=new URL(input instanceof Request ? input.url : String(input));
    if(url.origin===fakeAuthority){
      assert.equal(new Headers(init?.headers).get("x-vercel-trusted-oidc-idp-token"),oidc);
      return nativeFetch(authority+url.pathname+url.search,init);
    }
    if(url.hostname==="127.0.0.1" && url.protocol==="http:")return nativeFetch(input,init);
    throw new Error("UNEXPECTED_TEST_NETWORK_TARGET");
  };
  process.env.PLATFORM_BASE_URL=fakeAuthority;
  process.env.VERCEL_OIDC_TOKEN=oidc;
  process.env.FARM_V2_PLATFORM_AUTOMATION_SECRET="";
  process.env.FARM_V2_BRIDGE_SHARED_SECRET=secret;
  process.env.REPLIT_APP_SHARED_SECRET=secret;
  const app=express();
  const router=express.Router();
  router.use("/farm/v2/rankings",gateFarmV2RankRead());
  router.use("/farm/v2",requireFarmV2LaunchIdentity);
  const calls: (readonly (string | null)[])[]=[];
  registerFarmV2RankReadRoutes(router,async(sql,params)=>{
    assert.match(sql,/^SELECT public\.farm_v2_rank_read_(board|peak)\(/);
    calls.push(params);
    return params[3]==="missing" ? null : {synthetic:true};
  });
  app.use("/api",router);
  const base=await listener(createServer(app));
  const incoming = async (route:string, token?:string) => {
    const status=await fetch(base+"/api/farm/v2/rankings/"+route,{headers:token?{authorization:"Bearer "+token}:{}});
    assert.equal(status.headers.get("cache-control"),"private, no-store");
    return [status.status,await status.json()];
  };
  process.env.VERCEL_ENV="production";process.env.FARM_V2_RANK_READ_PREVIEW="1";
  assert.deepEqual(await incoming("week/total"),[404,{error:"FARM_RANK_READ_DISABLED"}]);
  assert.equal(validations,0);
  process.env.VERCEL_ENV="preview";process.env.FARM_V2_RANK_READ_PREVIEW="0";
  assert.deepEqual(await incoming("week/total",valid),[404,{error:"FARM_RANK_READ_DISABLED"}]);
  assert.equal(validations,0);
  process.env.FARM_V2_RANK_READ_PREVIEW="1";
  assert.equal((await incoming("week/total"))[0],401);
  assert.equal((await incoming("week/total",unknown))[0],401);
  assert.equal((await incoming("week/total",wrongApp))[0],403);
  assert.equal((await incoming("week/total?cycle=x&cycle=y",valid))[0],404);
  assert.equal(calls.length,0);
  assert.deepEqual(await incoming("week/total?cycle=2026w50",valid),[200,{synthetic:true}]);
  assert.deepEqual(await incoming("peak/all_beasts?after=7",valid),[200,{synthetic:true}]);
  assert.deepEqual(await incoming("week/total?cycle=missing",valid),[404,{error:"FARM_RANK_NOT_FOUND"}]);
  assert.deepEqual(calls,[[user,"week","total","2026w50"],[user,"all_beasts","7"],[user,"week","total","missing"]]);
  assert.equal(validations,6);
  assert.deepEqual(await incoming("week/total?path=farm%2Fv2%2Frankings%2Fweek%2Ftotal",valid),[200,{synthetic:true}]);
  assert.deepEqual(await incoming("peak/all_beasts?path=farm%2Fv2%2Frankings%2Fpeak%2Fall_beasts&after=7",valid),[200,{synthetic:true}]);
  assert.equal((await incoming("week/total?path=farm/v2/rankings/week/harvest",valid))[0],404);
  assert.equal((await incoming("week/total?path=farm/v2/rankings/week/total&path=farm/v2/rankings/week/total",valid))[0],404);
  assert.equal((await incoming("week/total?path=farm/v2/rankings/week/total&actor=someone-else",valid))[0],404);
  assert.equal((await incoming("week/total?path=farm/v2/rankings/week/total&cycle=x&cycle=y",valid))[0],404);
  assert.equal((await incoming("week/total?path=farm/v2/rankings/week/total"))[0],401);
  assert.deepEqual(calls.slice(3),[[user,"week","total",null],[user,"all_beasts","7"]]);
});
