import {createHash,createPrivateKey,createPublicKey} from "node:crypto";

export const allowedHost = /^farm-v2-integration-release-c6f3778-[a-z0-9]+(?:-williamlee-codexs-projects)?\.vercel\.app$/;
export function logFriendQaRefusal(env,reasons) {
  if (env.VERCEL_PROJECT_ID === "prj_yHLoOaazys2QKouxgRwWox4czYRy" && env.VERCEL_ENV !== "production")
    console.warn("[fixed664-farm] rejected:", reasons.join(","));
}
export function friendPreviewRejections(env) {
  const host = env.VERCEL_URL ?? "";
  return [
    env.VERCEL_ENV !== "preview" && "deployment-environment",
    env.VERCEL_TARGET_ENV !== "fixed664-qa" && "target-environment",
    env.VERCEL_PROJECT_ID !== "prj_yHLoOaazys2QKouxgRwWox4czYRy" && "project",
    !/^[a-f0-9]{40}$/.test(env.VERCEL_GIT_COMMIT_SHA ?? "") && "source-sha",
    !/^dpl_[A-Za-z0-9]{20,40}$/.test(env.VERCEL_DEPLOYMENT_ID ?? "") && "deployment-id",
    env.FARM_V2_ENTRY_ENABLED !== "0" && "entry-switch",
    env.FARM_V2_FRIEND_PLAYER_CANDIDATE_V1 !== "1" && "candidate-switch",
    env.FARM_V2_FRIEND_HOSTED_PREVIEW !== "0" && "hosted-switch",
    env.FARM_V2_FRIEND_BATCH_HELD_BEGIN_V1 !== "0" && "begin-switch",
    env.FARM_V2_FRIEND_BATCH_OPERATOR_V1 !== "0" && "operator-switch",
    (!allowedHost.test(host) || /(gwim8ol3j|r4kvz0i8s|3g8drbggy|bp341ma82)/.test(host)) && "host",
  ].filter(Boolean);
}
export function serveFriendQaAttestation(req,res,env=process.env,log=logFriendQaRefusal) {
  const reasons = friendPreviewRejections(env);
  if (!reasons.length && (req.method !== "GET" || (req.url ?? "").includes("?"))) reasons.push("request-method-or-query");
  if (!reasons.length) {
    try {
      const own=createPrivateKey({key:Buffer.from(env.FARM_FRIEND_QA_FARM_PRIVATE_KEY_B64??"","base64"),format:"der",type:"pkcs8"});
      const peer=createPublicKey({key:Buffer.from(env.FARM_FRIEND_QA_CORE_PUBLIC_KEY_B64??"","base64"),format:"der",type:"spki"});
      if(own.asymmetricKeyType!=="ed25519"||peer.asymmetricKeyType!=="ed25519")throw Error("WRONG_QA_KEY_TYPE");
      const digest=k=>createHash("sha256").update(k.export({type:"spki",format:"der"})).digest("hex");
      res.writeHead(200,{"cache-control":"private, no-store","content-type":"application/json"});
      return res.end(JSON.stringify({profile:"fixed664-qa",host:env.VERCEL_URL,deployment:env.VERCEL_DEPLOYMENT_ID,
        source:env.VERCEL_GIT_COMMIT_SHA,ownFingerprint:digest(createPublicKey(own)),peerFingerprint:digest(peer)}));
    } catch { reasons.push("peer-key-invalid"); }
  }
  log(env,reasons);
  res.writeHead(503,{"cache-control":"private, no-store","content-type":"application/json"});
  return res.end(JSON.stringify({error:"FARM_BROWSER_PREVIEW_NOT_CONFIGURED"}));
}

const friendProofPaths = new Set(["/api/farm/v2/friends/assist-all-proof","/api/farm/v2/friends/borrow-all-proof"]);
export function pinnedFriendProofPath(path,req) {
  // The entry selected by Vercel supplies the only permitted action path.
  // Do not infer the action from a header, query string, or body.
  if (!friendProofPaths.has(path) || !["GET","POST"].includes(req.method) || (req.url ?? "").includes("?")) return null;
  return path;
}