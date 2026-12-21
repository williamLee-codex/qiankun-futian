import assert from "node:assert/strict";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import express from "express";
import pg from "pg";
import { validateFarmIdentity } from "fixture-canonical-core-identity";
import { createPortableTerraceHudFixture } from "./preview-route-fixture";

async function main() {
  const port=Number(process.env.TERRACE_PORTABLE_HTTP_PORT), root=process.env.TERRACE_PORTABLE_HTTP_ROOT;
  assert.ok(root&&process.env.TERRACE_PORTABLE_HTTP_FIXTURE==="disposable-loopback"&&port>=56000&&port<=56999);
  const cfg={host:"127.0.0.1",port,user:"postgres",ssl:false,statement_timeout:8000};
  const postgres=new pg.Pool({...cfg,database:"postgres"});
  const owner=new pg.Pool({...cfg,database:"neondb"});
  const runtime=new pg.Pool({...cfg,database:"neondb",user:"farm_terrace_664_preview"});
  const expected={
    project:"cool-heart-51218275",branch:"br-billowing-star-bi0jjh9p",
    build:"408e212d829b49a3ee9dcfcdd5be98d96645d794",writes:false as const,
  };
  const principal=["51000000-0000-4000-8000-000000000001","51000000-0000-4000-8000-000000000002","51000000-0000-4000-8000-000000000003"];
  const ownerTag=randomBytes(32), bridge=randomBytes(32).toString("base64url");
  const token=(userId:string)=>"fvs1."+createHmac("sha256",ownerTag).update("qiankun-futian:"+userId).digest("base64url");
  let validations=0, tokenDisabled=false, coreOtherApp=false, hudQueries=0, connectionUses=0;
  let farmServer:ReturnType<typeof createServer>|undefined;
  const signedEqual=(a:string,b:string)=>Buffer.byteLength(a)===Buffer.byteLength(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
  const core=createServer(async(req,res)=>{
    try {
      if(req.method!=="POST"||req.url!=="/api/replit/farm-v2/identity"){res.writeHead(404).end();return;}
      let body="";for await(const chunk of req)body+=chunk;
      const headers:Record<string,string>={"content-type":"application/json","x-farm-v2-shared-secret":String(req.headers["x-farm-v2-shared-secret"]??"")};
      const result=await validateFarmIdentity(new Request("http://127.0.0.1/api/replit/farm-v2/identity",{method:"POST",headers,body}),{
        configured:true,sharedSecretValid:request=>signedEqual(request.headers.get("x-farm-v2-shared-secret")??"",bridge),
        entryEnabled:()=>true, findAvailableApp:async(id:string)=>({id}),
        validateSession:async(value:string)=>{
          validations++;
          const userId=principal.find(x=>signedEqual(value,token(x)));
          if(tokenDisabled||!userId)throw Error("FARM_SESSION_NOT_ACTIVE");
          return {userId,appId:coreOtherApp?"other-app":"qiankun-futian"};
        },
      });
      res.writeHead(result.status,{"content-type":"application/json","cache-control":"no-store"}).end(JSON.stringify(result.body));
    }catch{res.writeHead(503).end();}
  });
  const listen=async(server:ReturnType<typeof createServer>)=>{
    await new Promise<void>((res,rej)=>{server.once("error",rej);server.listen(0,"127.0.0.1",res);});
    const a=server.address();assert.ok(a&&typeof a==="object");return "http://127.0.0.1:"+a.port;
  };
  try{
    assert.deepEqual((await postgres.query("SELECT host(inet_server_addr()) addr,current_database() db")).rows[0],{addr:"127.0.0.1",db:"postgres"});
    await postgres.query("CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE farm_terrace_664_preview LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS");
    await postgres.query("CREATE DATABASE neondb");
    assert.deepEqual((await owner.query("SELECT host(inet_server_addr()) addr,current_database() db")).rows[0],{addr:"127.0.0.1",db:"neondb"});
    const fixture=root+"/qa/terrace-portable-read/";
    await owner.query(await readFile(fixture+"fixture.sql","utf8"));
    await owner.query("UPDATE farm_v2_terrace_preview_guard.target SET build_sha=$1",[expected.build]);
    const install=await readFile(root+"/artifacts/api-server/docs/sql/farm-v2-terrace-664-read-preview.sql","utf8");
    const raw=install.split("CREATE FUNCTION farm_v2_terrace_read_preview.read_hud(p_actor text)")[1]?.match(/AS \$\$([\s\S]*?)\$\$;/)?.[1];
    assert.ok(raw); const hudBodyMd5=createHash("md5").update(raw.replaceAll("\r\n","\n")).digest("hex");
    await owner.query(`BEGIN; SET LOCAL farm_v2.terrace_preview_expected_sha='${expected.build}';${install}; COMMIT;`);
    await owner.query("SET farm_v2.terrace_portable_http_fixture='isolated';"+await readFile(fixture+"route-attestation-fixture.sql","utf8"));
    const existing=await readFile(fixture+"preview-read.test.sql","utf8");
    await owner.query(existing.slice(existing.indexOf("INSERT INTO auth.users"),existing.indexOf("-- Synthetic test only")));
    const role=await runtime.query("SELECT current_user,session_user");
    assert.deepEqual(role.rows[0],{current_user:"farm_terrace_664_preview",session_user:"farm_terrace_664_preview"});
    await assert.rejects(runtime.query("SELECT * FROM farm_v2_terrace_read_preview.tile"),/permission denied/);
    await assert.rejects(runtime.query("SELECT * FROM farm_v2_terrace_preview_guard.target"),/permission denied/);
    await assert.rejects(runtime.query("UPDATE farm_v2_terrace_read_preview.release_gate SET enabled=true"),/permission denied/);
    runtime.on("acquire",()=>{connectionUses++;});
    // Observe actual query dispatch without substituting the DB query or role.
    const connect=runtime.connect.bind(runtime);
    (runtime as any).connect=async()=>{
      const client=await connect();
      if (!(client as any)._proofObserved) {
        const query=client.query.bind(client);
        (client as any)._proofObserved=true;
        (client as any).query=(q:string,...args:unknown[])=>{
          if(q==="SELECT farm_v2_terrace_read_preview.read_hud($1) AS result")hudQueries++;
          return (query as any)(q,...args);
        };
      }
      return client;
    };
    delete process.env.VERCEL_ENV;
    Object.assign(process.env,{NODE_ENV:"test",PLATFORM_BASE_URL:await listen(core),FARM_V2_BRIDGE_SHARED_SECRET:bridge});
    const app=express();
    app.use(express.json(),createPortableTerraceHudFixture(runtime,{...expected,hudBodyMd5}));
    app.use((_error:unknown,_req:express.Request,res:express.Response,_next:express.NextFunction)=>res.status(503).json({error:"FIXTURE_FAILURE"}));
    farmServer=createServer(app);
    const origin=await listen(farmServer);
    const call=async(id:string|null,qs="",headers:Record<string,string>={})=>{
      const r=await fetch(origin+"/farm/v2/terrace/hud"+qs,{headers:{...(id?{authorization:"Bearer "+id}:{}),...headers}});
      assert.equal(r.headers.get("cache-control"),"private, no-store");
      return {code:r.status,body:await r.json()};
    };
    assert.equal((await call(token(principal[0]))).code,404);
    assert.equal(connectionUses,0);assert.equal(validations,0);
    process.env.FARM_V2_TERRACE_PORTABLE_HTTP_PROOF="1";
    assert.equal((await call(null)).code,401);assert.equal((await call("fake-old-jwt")).code,401);
    assert.equal((await call("fvs1."+"x".repeat(43))).code,401);
    tokenDisabled=true;assert.equal((await call(token(principal[0]))).code,401);tokenDisabled=false;
    coreOtherApp=true;assert.equal((await call(token(principal[0]))).code,401);coreOtherApp=false;
    assert.equal((await call(token(principal[0]),"?actorId="+principal[1])).code,400);
    assert.equal(connectionUses,0);assert.equal(hudQueries,0);
    const closed=await call(token(principal[0]));assert.deepEqual(closed,{code:404,body:{error:"TERRACE_HUD_DISABLED"}});
    await owner.query("UPDATE farm_v2_terrace_read_preview.release_gate SET enabled=true");
    const a=await call(token(principal[0]),"",{"x-actor-id":principal[1]});
    const b=await call(token(principal[1]));
    const weekly=(await owner.query(`select
      extract(isodow FROM statement_timestamp() AT TIME ZONE 'Asia/Taipei')=1 AND
      (statement_timestamp() AT TIME ZONE 'Asia/Taipei')::time>=time '05:00' AND
      (statement_timestamp() AT TIME ZONE 'Asia/Taipei')::time<time '08:00' as closed`)).rows[0].closed;
    if(weekly){assert.deepEqual(a,{code:200,body:{status:"weekly_closed"}});assert.deepEqual(b,a);}
    else{
      assert.equal(a.code,200);assert.equal(a.body.teams.length,1);assert.equal(a.body.teams[0].name,"visible");
      assert.equal(a.body.teams[0].obstacles.length,120);assert.equal(a.body.teams[0].obstacles[119].hp,37);
      assert.equal(b.body.teams.length,1);assert.equal(b.body.teams[0].name,"other");
      assert.ok(!JSON.stringify(a.body).includes(principal[1]));
    }
    assert.deepEqual(await call(token(principal[2])),{code:403,body:{error:"TERRACE_FARM_IDENTITY_REQUIRED"}});
    const countBefore=hudQueries;
    await owner.query("ALTER TABLE farm_v2_terrace_preview_guard.target DROP CONSTRAINT target_no_writes; UPDATE farm_v2_terrace_preview_guard.target SET writes_enabled=true");
    const schemaDenied={code:503,body:{error:"TERRACE_HUD_SCHEMA_UNVERIFIED"}};
    assert.deepEqual(await call(token(principal[0])),schemaDenied);
    await owner.query("UPDATE farm_v2_terrace_preview_guard.target SET writes_enabled=false,build_sha=repeat('a',40)");
    assert.deepEqual(await call(token(principal[0])),schemaDenied);
    await owner.query("ALTER TABLE farm_v2_terrace_preview_guard.target DROP CONSTRAINT target_branch");
    await owner.query("UPDATE farm_v2_terrace_preview_guard.target SET branch_id='other',build_sha=$1",[expected.build]);
    assert.deepEqual(await call(token(principal[0])),schemaDenied);
    await owner.query("ALTER TABLE farm_v2_terrace_preview_guard.target DROP CONSTRAINT target_project");
    await owner.query("UPDATE farm_v2_terrace_preview_guard.target SET project_id='other',branch_id=$1",[expected.branch]);
    assert.deepEqual(await call(token(principal[0])),schemaDenied);
    await owner.query("UPDATE farm_v2_terrace_preview_guard.target SET project_id=$1",[expected.project]);
    await owner.query("GRANT EXECUTE ON FUNCTION farm_v2_terrace_read_preview.read_hud(text) TO authenticated");
    assert.deepEqual(await call(token(principal[0])),schemaDenied);
    await owner.query("REVOKE EXECUTE ON FUNCTION farm_v2_terrace_read_preview.read_hud(text) FROM authenticated");
    await owner.query("REVOKE EXECUTE ON FUNCTION terrace_portable_http_fixture.attest(text,text,text,text) FROM farm_terrace_664_preview");
    assert.deepEqual(await call(token(principal[0])),schemaDenied);
    await owner.query("GRANT EXECUTE ON FUNCTION terrace_portable_http_fixture.attest(text,text,text,text) TO farm_terrace_664_preview");
    assert.equal(hudQueries,countBefore,"bad attestation must never invoke HUD");
    await owner.query("UPDATE farm_v2_terrace_read_preview.release_gate SET enabled=false");
    assert.deepEqual(await call(token(principal[0])),{code:404,body:{error:"TERRACE_HUD_DISABLED"}});
    console.log("PASS signed canonical loopback Farm/Core identity + native non-super portable read: closed default, private team data, role/target/build/write/ACL refusal before HUD.");
  }finally{
    if(farmServer){farmServer.closeAllConnections();farmServer.close();}
    core.closeAllConnections();core.close();
    await Promise.all([postgres.end(),owner.end(),runtime.end()]);
  }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
