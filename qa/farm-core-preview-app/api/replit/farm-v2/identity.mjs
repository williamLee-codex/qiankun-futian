import {bindFixtureGate} from "../../../lib/preview-fixture-gate.mjs";
import { createHash, timingSafeEqual } from "node:crypto";
import { validateFarmIdentity } from "../../../lib/identity-validation.mjs";

const project = "prj_0hL06cdlv0cUn60xaEjjWDinuEw0";
const provider = "https://jfedyxmfnhghwvszsycg.supabase.co";
const farm = "qiankun-futian";
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function hasBridge(req, secret) {
  if (req.headers?.["x-replit-shared-secret"] !== undefined) return false;
  const received = req.headers?.["x-farm-v2-shared-secret"];
  if (typeof received !== "string" || !received || /[,\r\n]/.test(received)) return false;
  const actual = Buffer.from(received), expected = Buffer.from(secret);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function parseBody(body) {
  if (Buffer.isBuffer(body)) body = body.toString("utf8");
  if (typeof body === "string") {
    if (body.length > 2048) return null;
    try { body = JSON.parse(body); } catch { return null; }
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  if (Object.keys(body).some(x => x !== "launchToken" && x !== "farmV2")) return null;
  if (Object.hasOwn(body, "farmV2") && body.farmV2 !== true) return null;
  return { launchToken: body.launchToken };
}

function validLaunchURL(raw) {
  if (typeof raw !== "string" || raw !== raw.trim()) return false;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && !url.username && !url.password && !url.port && !url.hash;
  } catch { return false; }
}

export function createHandler(env, request = globalThis.fetch) {
  return async function handler(req,res) {
    res.setHeader("Cache-Control","private, no-store");
    const finish = (status,error) => res.status(status).json({error});
    if (env.VERCEL_ENV !== "preview" || env.VERCEL_PROJECT_ID !== project)
      return finish(404,"NOT_FOUND");
    if(req.method !== "POST"){res.setHeader("Allow","POST");return finish(405,"METHOD_NOT_ALLOWED");}
    if (env.FARM_V2_ENTRY_ENABLED !== "1") return finish(503,"FARM_V2_ENTRY_DISABLED");
    const bridge = env.FARM_V2_BRIDGE_SHARED_SECRET, key = env.SUPABASE_SERVICE_ROLE_KEY;
    if (![provider,provider+"/"].includes(env.SUPABASE_URL) ||
        typeof bridge !== "string" || !bridge.trim() ||
        typeof key !== "string" || !key.trim() || typeof request !== "function")
      return finish(503,"LAUNCH_VALIDATE_NOT_CONFIGURED");
    const headers = {apikey:key,"content-type":"application/json",accept:"application/json","accept-profile":"public"};
    // The gateway upgrades sb_secret_ as an API key. It is not a JWT.
    if (!key.startsWith("sb_secret_")) headers.authorization = "Bearer "+key;
    async function query(path, options) {
      const response = await request(provider+path, {
        ...options, headers, redirect:"error", cache:"no-store", signal:AbortSignal.timeout(6000),
      });
      if (!response.ok) throw Error("FARM_SESSION_AUTHORITY_UNAVAILABLE");
      return response.json();
    }
    const result = await validateFarmIdentity({json:async()=>parseBody(req.body)}, {
      configured:true, sharedSecretValid:()=>hasBridge(req,bridge), entryEnabled:()=>true,
      async validateSession(token) {
        const digest=createHash("sha256").update(token).digest("hex");
        const scoped=env.FARM_V2_FIXED664_SCOPE==="1"?await query("/rest/v1/rpc/farm_oh_fixed664_session_scope",{method:"POST",body:JSON.stringify({p_digest:digest})}):true;
        if(scoped!==true)throw Error("FARM_SESSION_NOT_ACTIVE");
        const identity = await query("/rest/v1/rpc/farm_v2_use_session",{method:"POST",body:JSON.stringify({
          p_token_hash:createHash("sha256").update(token).digest("hex"),p_revoke:false,
        })});
        if (!identity || typeof identity !== "object" || Array.isArray(identity) ||
            Object.hasOwn(identity,"error") || !uuid.test(identity.userId??"") || (env.FARM_V2_FIXED664_SCOPE==="1"&&identity.userId!==env.FARM_V2_TEST_ACTOR_ID) || identity.appId !== farm ||
            typeof identity.expiresAt !== "string" || !(Date.parse(identity.expiresAt) > Date.now()))
          throw Error("FARM_SESSION_NOT_ACTIVE");
        return {userId:identity.userId,appId:farm,expiresAt:identity.expiresAt};
      },
      async findAvailableApp() {
        const list = await query("/rest/v1/apps?select=id,status,launch_url&id=eq.qiankun-futian&status=eq.available&limit=2",{method:"GET"});
        if(!Array.isArray(list)) throw Error("FARM_CATALOG_UNAVAILABLE");
        const row = list[0];
        return list.length===1 && row?.id===farm && row?.status==="available" && validLaunchURL(row.launch_url)
          ? {id:farm} : null;
      },
    });
    return res.status(result.status).json(result.body);
  };
}
export default bindFixtureGate(createHandler);
