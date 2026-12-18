import {allowedHost,friendPreviewRejections,logFriendQaRefusal,pinnedFriendProofPath,serveFriendQaAttestation} from "../lib/friend-qa-attestation.mjs";

const e = process.env;
const originHost = e.VERCEL_URL ?? "";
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
const rejectedFriendPreview = friendPreviewRejections(e);
const hostedFriend = rejectedFriendPreview.length === 0;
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
  if (req.url === "/api/farm/v2/friends/fixed664-qa/build-attestation") return serveFriendQaAttestation(req,res,e);
  if (application && (isolated || (hostedFriend && friendPaths.has(req.url) && ["GET","POST"].includes(req.method))))
    return application(req, res);
  if (rejectedFriendPreview.length) logFriendQaRefusal(e,rejectedFriendPreview);
  else if (!(req.method === "GET" && req.url === "/api/farm/v2/friends/fixed664-qa/build-attestation")) logFriendQaRefusal(e,["request-route-or-method"]);
  res.statusCode = 503;
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify({error:"FARM_BROWSER_PREVIEW_NOT_CONFIGURED"}));
}

export function dispatchFixedFriendProof(req,res,path) {
  const exact = pinnedFriendProofPath(path,req);
  if (!hostedFriend || !application || !exact) {
    logFriendQaRefusal(e,rejectedFriendPreview.length ? rejectedFriendPreview : ["request-route-or-method"]);
    res.writeHead(503,{"cache-control":"private, no-store","content-type":"application/json"});
    return res.end(JSON.stringify({error:"FARM_BROWSER_PREVIEW_NOT_CONFIGURED"}));
  }
  req.url=exact;
  return application(req,res);
}