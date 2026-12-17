import {randomBytes} from "node:crypto";
import {getVercelOidcToken} from "@vercel/oidc";
const COOKIE="__Host-farm-oh-fixed664", GRANT="__Host-farm-oh-fixed664-resume";
const ticketPattern=/^[A-Za-z0-9_-]{43}$/;
const sessionPattern=/^fvs1\.[A-Za-z0-9_-]{43}$/;
const path="/api/oh/access";
const sessionPath="/api/farm/v2/session";
const pageJs=`
(() => {
 const ticket = new URLSearchParams(location.hash.slice(1)).get("ticket");
 history.replaceState(null,"",location.pathname);
 const label=document.querySelector("#notice");
 if(!ticket || !/^[A-Za-z0-9_-]{43}$/.test(ticket)) { label.textContent="缺少測試入場票，請使用原始連結。"; return; }
 fetch(location.pathname,{method:"POST",headers:{"content-type":"application/json"},
   body:JSON.stringify({ticket}),credentials:"same-origin",redirect:"error",cache:"no-store"})
 .then(r=>{ if(r.ok){location.replace("/");return;}
   label.textContent = r.status===409 ? "這張測試票已使用。" : "測試入場票已失效或目前不可用。"; })
 .catch(()=>{ label.textContent="無法進入測試站。"; });
})();`;
const cookieOut=(token,maxAge,name=COOKIE)=>name+"="+token+"; Max-Age="+maxAge+"; Path=/; Secure; HttpOnly; SameSite=Strict";
function readCookie(req,name=COOKIE,pattern=sessionPattern) {
 const parts=String(req.headers.cookie??"").split(/;\s*/).filter(x=>x.startsWith(name+"="));
 if(parts.length!==1)return null;
 const value=parts[0].slice(name.length+1);
 return pattern.test(value)?value:null;
}
async function jsonBody(req) {
 if(!/^application\/json(?:\s*;|$)/i.test(String(req.headers["content-type"]??"")))throw Error("body");
 if(req.body&&typeof req.body==="object")return req.body;
 if(typeof req.body==="string") {
   if(Buffer.byteLength(req.body)>512)throw Error("size");
   return JSON.parse(req.body);
 }
 let total=0;const parts=[];
 for await(const part of req) {
   const bytes=Buffer.isBuffer(part)?part:Buffer.from(part);
   total+=bytes.length;if(total>512)throw Error("size");parts.push(bytes);
 }
 return JSON.parse(Buffer.concat(parts).toString("utf8"));
}
export function createOhTicketRuntime(runtime,application,dependencies={}) {
 const env=dependencies.env??process.env, now=dependencies.now??Date.now;
 const coreFetch=dependencies.fetch??fetch, oidc=dependencies.oidc??getVercelOidcToken;
 const actor=env.FARM_V2_TEST_ACTOR_ID;
 const sameOrigin=req=>req.headers.origin===runtime.origin&&
   (!req.headers["sec-fetch-site"]||req.headers["sec-fetch-site"]==="same-origin");
 const corePost=async(endpoint,body)=>coreFetch(runtime.core+"/api/replit/farm-v2/"+endpoint,{
   method:"POST",headers:{"content-type":"application/json","x-farm-v2-shared-secret":env.FARM_V2_BRIDGE_SHARED_SECRET,
     "x-vercel-trusted-oidc-idp-token":await oidc()},body:JSON.stringify(body),redirect:"error",cache:"no-store",signal:AbortSignal.timeout(18000),
 });
 const packet=(res,status,body)=>{
   res.statusCode=status;res.setHeader("Cache-Control","private, no-store");
   res.setHeader("Content-Type","application/json");res.end(JSON.stringify(body));
 };
 return async (req,res)=>{
   if(now()>=runtime.deadline)return packet(res,503,{error:"FARM_OH_PREVIEW_CLOSED"});
   const target=String(req.url??"").split("?")[0];
   let token=readCookie(req);
   const grant=readCookie(req,GRANT,ticketPattern);
   if(target===path) {
     res.setHeader("Cache-Control","private, no-store");
     res.setHeader("Referrer-Policy","no-referrer");
     res.setHeader("X-Content-Type-Options","nosniff");
     if(req.method==="GET") {
       const nonce=randomBytes(24).toString("base64");
       res.setHeader("Content-Security-Policy","default-src 'none'; script-src 'nonce-"+nonce+"'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
       res.setHeader("Content-Type","text/html; charset=utf-8");
       return res.end('<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>乾坤福田測試入口</title><main><p id="notice" role="status">正在確認測試入場票…</p></main><script nonce="'+nonce+'">'+pageJs+'</script></html>');
     }
     if(req.method!=="POST")return packet(res,405,{error:"METHOD_NOT_ALLOWED"});
     if(!sameOrigin(req)||token||grant)return packet(res,403,{error:"OH_REQUEST_NOT_ALLOWED"});
     try {
       const b=await jsonBody(req);
       if(!b||!ticketPattern.test(b.ticket??"")||Object.keys(b).length!==1)return packet(res,401,{error:"OH_INVALID_OR_EXPIRED"});
       const r=await corePost("oh-ticket",{ticket:b.ticket});
       if(r.status===409)return packet(res,409,{error:"OH_ALREADY_USED"});
       if(r.status===401)return packet(res,401,{error:"OH_INVALID_OR_EXPIRED"});
       if(r.status!==200)return packet(res,503,{error:"OH_ISSUER_UNAVAILABLE"});
       const reply=await r.json();
       if(typeof actor!=="string"||reply.userId!==actor||(!sessionPattern.test(reply.sessionToken??"")||!ticketPattern.test(reply.grant??"")))
         return packet(res,503,{error:"OH_ISSUER_UNAVAILABLE"});
       const lifetime=Math.max(0,Math.floor((runtime.deadline-now())/1000));
       if(lifetime===0)return packet(res,503,{error:"FARM_OH_PREVIEW_CLOSED"});
       res.setHeader("Set-Cookie",[cookieOut(reply.sessionToken,lifetime),cookieOut(reply.grant,lifetime,GRANT)]);
       return packet(res,200,{ready:true});
     }catch{ return packet(res,503,{error:"OH_ISSUER_UNAVAILABLE"}); }
   }
   if(grant&&req.method==="GET"&&[sessionPath,"/api/farm/v2/state"].includes(target)&&
      (!req.headers["sec-fetch-site"]||req.headers["sec-fetch-site"]==="same-origin")){
     try {
       const prior=token?await corePost("identity",{launchToken:token,farmV2:true}):null;
       if(!prior||prior.status===401){
         const renewed=await corePost("oh-ticket",{ticket:grant,action:"renew"});
         if(!renewed.ok)return packet(res,renewed.status===401?401:503,{error:"OH_SESSION_UNAVAILABLE"});
         const item=await renewed.json();
         if(item.userId!==actor||!sessionPattern.test(item.sessionToken??""))return packet(res,503,{error:"OH_SESSION_UNAVAILABLE"});
         token=item.sessionToken;
         res.setHeader("Set-Cookie",cookieOut(token,Math.max(0,Math.floor((runtime.deadline-now())/1000))));
       }
     }catch{return packet(res,503,{error:"OH_SESSION_UNAVAILABLE"});}
   }
   if(target.startsWith("/api/farm/v2/")&&(token||(grant&&target===sessionPath&&req.method==="POST"))) {
     if(req.headers.authorization||req.headers["x-launch-token"])
       return packet(res,403,{error:"OH_UNEXPECTED_BEARER"});
     if(req.method!=="GET"&&req.method!=="HEAD"&&!sameOrigin(req))
       return packet(res,403,{error:"OH_REQUEST_NOT_ALLOWED"});
     if(target===sessionPath) {
       try {
         if(req.method==="POST") {
           const b=await jsonBody(req);
           if(b?.action!=="revoke"||Object.keys(b).length!==1)return packet(res,400,{error:"OH_BAD_SESSION_ACTION"});
           if(grant){const g=await corePost("oh-ticket",{ticket:grant,action:"revoke"});if(!g.ok)return packet(res,503,{error:"OH_REVOKE_UNAVAILABLE"});}
           const r=token?await corePost("session",{launchToken:token,action:"revoke"}):new Response(JSON.stringify({revoked:true}));
           if(r.ok&&(await r.json()).revoked===true) {
             res.setHeader("Set-Cookie",[cookieOut("",0),cookieOut("",0,GRANT)]);
             return packet(res,200,{revoked:true});
           }
           return packet(res,503,{error:"OH_REVOKE_UNAVAILABLE"});
         }
         if(req.method!=="GET")return packet(res,405,{error:"METHOD_NOT_ALLOWED"});
         const r=await corePost("identity",{launchToken:token,farmV2:true});
         if(!r.ok)return packet(res,r.status===401?401:503,{error:"FARM_SESSION_NOT_ACTIVE"});
         const body=await r.json();
         if(body.userId!==actor||body.appId!=="qiankun-futian")return packet(res,401,{error:"FARM_SESSION_NOT_ACTIVE"});
         return packet(res,200,{userId:actor,sessionToken:"cookie-session",reauthenticateUrl:runtime.origin+path});
       }catch{return packet(res,503,{error:"OH_SESSION_UNAVAILABLE"});}
     }
     req.headers.authorization="Bearer "+token;
   }
   return application(req,res);
 };
}
