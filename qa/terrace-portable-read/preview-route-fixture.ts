import { Router, type RequestHandler } from "express";
import type { Pool } from "pg";
import { requireFarmV2LaunchIdentity } from "../../artifacts/api-server/src/middlewares/farm-v2-launch-auth";

const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const supported={project:"cool-heart-51218275",branch:"br-billowing-star-bi0jjh9p"};
type Target = Readonly<{ project:string; branch:string; build:string; writes:false; hudBodyMd5:string }>;

/** Test harness only, never imported by the maintained /farm/v2 router. */
export function createPortableTerraceHudFixture(pool: Pool, target: Target) {
  const app=Router();
  const route="/farm/v2/terrace/hud";
  const bound={...target};
  const closed:RequestHandler=(req,res,next)=>{
    res.setHeader("Cache-Control","private, no-store");
    let isolated=false;
    try {
      const core=new URL(process.env.PLATFORM_BASE_URL??"");
      isolated=["127.0.0.1","::ffff:127.0.0.1"].includes(req.socket.remoteAddress??"") && process.env.NODE_ENV==="test" && !process.env.VERCEL_ENV &&
        process.env.FARM_V2_TERRACE_PORTABLE_HTTP_PROOF==="1" &&
        core.protocol==="http:" && core.hostname==="127.0.0.1" && !!core.port &&
        core.pathname==="/" && !core.search && !core.hash && !core.username && !core.password &&
        !!process.env.FARM_V2_BRIDGE_SHARED_SECRET && pool.options.host==="127.0.0.1" &&
        pool.options.database==="neondb" && pool.options.user==="farm_terrace_664_preview" &&
        !pool.options.connectionString && bound.project===supported.project && bound.branch===supported.branch &&
        /^[0-9a-f]{40}$/.test(bound.build) && bound.build!=="37973daf6ea43e505b72725ee5b2613dad0ce805" &&
        /^[0-9a-f]{32}$/.test(bound.hudBodyMd5) && bound.writes===false;
    }catch{}
    if (!isolated) {res.status(404).json({error:"TERRACE_HUD_DISABLED"});return;}
    const auth=String(req.header("authorization")??"").trim();
    const token=String(auth.match(/^Bearer[ ]+(.+)$/i)?.[1]??req.header("x-launch-token")??"").trim();
    if(token && !/^fvs1\.[A-Za-z0-9_-]{43}$/.test(token)){
      res.status(401).json({error:"INVALID_LAUNCH_IDENTITY"});return;
    }
    next();
  };
  app.get(route,closed,requireFarmV2LaunchIdentity,async(req,res)=>{
    const actor:unknown=res.locals.authenticatedUserId;
    const token:unknown=res.locals.launchToken;
    if (res.locals.authenticatedAppId!=="qiankun-futian" || typeof actor!=="string" || !uuid.test(actor) ||
        typeof token!=="string" || !/^fvs1\.[A-Za-z0-9_-]{43}$/.test(token)) {
      res.status(403).json({error:"TERRACE_FARM_IDENTITY_REQUIRED"});return;
    }
    if (Object.keys(req.query).length || req.body!=null) {
      res.status(400).json({error:"INVALID_TERRACE_HUD_REQUEST"});return;
    }
    try {
      const c=await pool.connect();
      let v:{status?:string;teams?:unknown[]}|null=null;
      try {
        await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
        await c.query("SET LOCAL statement_timeout='3500ms'");
        // Separate sanitized boolean; this role cannot SELECT the target, tile,
        // gate, member or account records. Consume the same DB snapshot below.
        const a=await c.query("SELECT terrace_portable_http_fixture.attest($1,$2,$3,$4) AS allowed",
          [bound.project,bound.branch,bound.build,bound.hudBodyMd5]).catch(()=>null);
        if(a?.rows[0]?.allowed!==true){
          res.status(503).json({error:"TERRACE_HUD_SCHEMA_UNVERIFIED"});return;
        }
        const read=await c.query("SELECT farm_v2_terrace_read_preview.read_hud($1) AS result",[actor]);
        v=read.rows[0]?.result;
      } finally {
        try{await c.query("ROLLBACK");}finally{c.release();}
      }
      if(v && typeof v==="object" && !Array.isArray(v)) {
        if(v.status==="ready" && Array.isArray(v.teams)){res.json({status:"ready",teams:v.teams});return;}
        if(v.status==="weekly_closed"){res.json({status:v.status});return;}
        if(v.status==="closed"){res.status(404).json({error:"TERRACE_HUD_DISABLED"});return;}
        if(v.status==="unverified_identity"){res.status(403).json({error:"TERRACE_FARM_IDENTITY_REQUIRED"});return;}
      }
    } catch {}
    if (!res.headersSent) res.status(503).json({error:"TERRACE_HUD_UNAVAILABLE"});
  });
  return app;
}
