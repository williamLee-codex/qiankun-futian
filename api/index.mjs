import {createHash,createPrivateKey,createPublicKey} from "node:crypto";

const e = process.env;
const originHost = e.VERCEL_URL ?? "";
const allowedHost = /^farm-v2-integration-release-c6f3778-[a-z0-9]+(?:-williamlee-codexs-projects)?\.vercel\.app$/;
let database;
try { database = new URL(e.DATABASE_URL ?? ""); } catch { /* the handler stays closed */ }
const isolated = e.VERCEL_ENV === "preview"
  && e.VERCEL_PROJECT_ID === "prj_yHLoOaazys2QKouxgRwWox4czYRy"
  && e.VERCEL_GIT_COMMIT_REF === "xiaowei/farm-v2-b10-browser-candidate-20261216"
  && e.FARM_V2_ENTRY_ENABLED === "0"
  && e.FARM_DB_CONNECTION_MODE === "direct"
  && allowedHost.test(originHost)
  && (database?.protocol === "postgres:" || database?.protocol === "postgresql:")
  && database.hostname === "ep-dry-water-bimkql5d.c-5.ap-southeast-1.aws.neon.tech"
  && database.pathname === "/neondb"
  && database.username === "farm_v2_runtime";
const hostedFriend = e.VERCEL_ENV === "preview"
  && e.VERCEL_TARGET_ENV === "fixed664-qa"
  && e.VERCEL_PROJECT_ID === "prj_yHLoOaazys2QKouxgRwWox4czYRy"
  && /^[a-f0-9]{40}$/.test(e.VERCEL_GIT_COMMIT_SHA ?? "")
  && /^dpl_[A-Za-z0-9]{20,40}$/.test(e.VERCEL_DEPLOYMENT_ID ?? "")
  && e.FARM_V2_ENTRY_ENABLED === "0"
  && e.FARM_V2_FRIEND_PLAYER_CANDIDATE_V1 === "1"
  && e.FARM_V2_FRIEND_HOSTED_PREVIEW === "0"
  && e.FARM_V2_FRIEND_BATCH_HELD_BEGIN_V1 === "0"
  && e.FARM_V2_FRIEND_BATCH_OPERATOR_V1 === "0"
  && allowedHost.test(originHost)
  && !/(gwim8ol3j|r4kvz0i8s|3g8drbggy|bp341ma82)/.test(originHost);
const friendPaths=new Set(["/api/farm/v2/friends/assist-all-proof","/api/farm/v2/friends/borrow-all-proof"]);
let application;
if (isolated || hostedFriend) {
  e.NODE_ENV = "production";
  e.FARM_V2_ALLOWED_ORIGIN = "https://" + originHost;
  if (hostedFriend) {
    // Shared modules construct inert ambient pools at import. The dedicated
    // proof-only worker must not have a usable fallback connection.
    e.DATABASE_URL = "postgresql://preview_closed@unconfigured.invalid:5432/preview_closed?sslmode=verify-full";
    e.FARM_DB_CONNECTION_MODE = "direct";
    e.FARM_DB_POOL_MAX = "1";
    delete e.FARM_DB_CA_FILE;
  }
  application = (await import("../artifacts/api-server/dist/serverless.mjs")).default;
}
export default function isolatedBrowserCandidate(req, res) {
  if (hostedFriend && req.method === "GET" && req.url === "/api/farm/v2/friends/fixed664-qa/build-attestation") {
    try {
      const own=createPrivateKey({key:Buffer.from(e.FARM_FRIEND_QA_FARM_PRIVATE_KEY_B64??"","base64"),format:"der",type:"pkcs8"});
      const peer=createPublicKey({key:Buffer.from(e.FARM_FRIEND_QA_CORE_PUBLIC_KEY_B64??"","base64"),format:"der",type:"spki"});
      if(own.asymmetricKeyType!=="ed25519"||peer.asymmetricKeyType!=="ed25519")throw Error("WRONG_QA_KEY_TYPE");
      const digest=k=>createHash("sha256").update(k.export({type:"spki",format:"der"})).digest("hex");
      res.writeHead(200,{"cache-control":"private, no-store","content-type":"application/json"});
      return res.end(JSON.stringify({profile:"fixed664-qa",host:originHost,deployment:e.VERCEL_DEPLOYMENT_ID,
        source:e.VERCEL_GIT_COMMIT_SHA,ownFingerprint:digest(createPublicKey(own)),peerFingerprint:digest(peer)}));
    }catch{ /* Missing scoped keys are closed. */ }
  }
  if (application && (isolated || (hostedFriend && friendPaths.has(req.url) && ["GET","POST"].includes(req.method))))
    return application(req, res);
  res.statusCode = 503;
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify({error:"FARM_BROWSER_PREVIEW_NOT_CONFIGURED"}));
}
