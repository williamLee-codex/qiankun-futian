type Env=Record<string,string|undefined>;
type Intent={actor:unknown;app:unknown;name:unknown;badge:unknown;requestId:unknown;host:unknown};
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const key=/^[A-Za-z0-9._:-]{1,120}$/;
const sha=/^[0-9a-f]{40}$/;
const dpl=/^dpl_[A-Za-z0-9]{12,}$/;
const deployHost=/^[a-z0-9][a-z0-9-]+\.vercel\.app$/;
function jsonRecord(raw:string|undefined):Record<string,unknown>|null{
 try{const value:unknown=JSON.parse(raw??"null");return value&&typeof value==="object"&&!Array.isArray(value)?value as Record<string,unknown>:null}
 catch{return null}
}
/** Candidate-only extra fence, called after verified launch identity and body
 * validation, but before authorizedRoute can register a Core permit.
 * It is NOT a substitute for either public flag, native DB gate or exact name approval. */
export function ordinaryTeamQaCreateAllowed(env:Env,intent:Intent, now=Date.now()):boolean{
 if(env.FARM_V2_TERRACE_TEAM_ORDINARY_CREATE_ENABLED!=="1"||
    env.FARM_V2_TERRACE_TEAM_ORDINARY_QA_ENABLED!=="1"||env.VERCEL_ENV!=="preview")return false;
 const pin=jsonRecord(env.FARM_V2_TERRACE_TEAM_ORDINARY_QA_PIN);
 if(!pin||Object.keys(pin).length!==9)return false;
 const {actor,name,badge,requestId,host,deployment,buildSha,issuedAtMs,expiresAtMs}=pin;
 if(typeof actor!=="string"||!uuid.test(actor)||typeof name!=="string"||!name||
    typeof badge!=="number"||!Number.isInteger(badge)||badge<1||badge>24||
    typeof requestId!=="string"||!key.test(requestId)||
    typeof host!=="string"||!deployHost.test(host)||
    typeof deployment!=="string"||!dpl.test(deployment)||
    typeof buildSha!=="string"||!sha.test(buildSha)||
    typeof issuedAtMs!=="number"||typeof expiresAtMs!=="number"||
    !Number.isSafeInteger(issuedAtMs)||!Number.isSafeInteger(expiresAtMs)||
    !Number.isSafeInteger(now)||issuedAtMs>now||expiresAtMs<=now||expiresAtMs-issuedAtMs>15*60_000)return false;
 return env.VERCEL_URL===host&&env.VERCEL_DEPLOYMENT_ID===deployment&&env.VERCEL_GIT_COMMIT_SHA===buildSha&&intent.host===host&&
   intent.app==="qiankun-futian"&&intent.actor===actor&&intent.name===name&&intent.badge===badge&&intent.requestId===requestId;
}
