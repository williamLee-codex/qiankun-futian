import assert from 'node:assert/strict';
import { createHash,createHmac,randomBytes } from 'node:crypto';
const key=process.env.PROOF_JWT_SECRET;
assert.match(key??'',/^[0-9a-f]{64}$/);
const auth='http://auth:9999',rest='http://rest:3000';
const b64=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
const hmac=(input,k)=>createHmac('sha256',k).update(input).digest('base64url');
const hash=x=>createHash('sha256').update(x).digest('hex');
const part=b64({alg:'HS256',typ:'JWT'})+'.'+b64({role:'service_role',exp:Math.floor(Date.now()/1000)+300});
const svc=part+'.'+hmac(part,key);
const api=async(host,path,method,body,token)=>{
 const r=await fetch(host+path,{method,headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},body:body===undefined?undefined:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(5000)});
 return {status:r.status,body:await r.json().catch(()=>null)};
};
const rpc=(name,args,token=svc)=>api(rest,'/rpc/'+name,'POST',args,token);
async function main(){
 let ready=false;
 for(let i=0;i<20;i++){try{if((await fetch(rest+'/',{signal:AbortSignal.timeout(900)})).ok){ready=true;break;}}catch{} await new Promise(r=>setTimeout(r,500));}
 assert.ok(ready,'REST ready');
 const email='farm-'+randomBytes(8).toString('hex')+'@example.test';
 const password=randomBytes(24).toString('base64url');
 assert.ok((await api(auth,'/signup','POST',{email,password})).status>=400,'self-service signup sealed');
 const created=await api(auth,'/admin/users','POST',{email,password,email_confirm:true},svc);
 assert.ok([200,201].includes(created.status),'admin creates confirmed disposable account, status '+created.status);
 assert.match(created.body?.id??'',/^[0-9a-f-]{36}$/);
 assert.ok((await api(auth,'/token?grant_type=password','POST',{email,password:password+'bad'})).status>=400);
 const login=await api(auth,'/token?grant_type=password','POST',{email,password});
 assert.equal(login.status,200);
 const user=await api(auth,'/user','GET',undefined,login.body.access_token);
 assert.equal(user.status,200); assert.equal(user.body.id,created.body.id); assert.equal(login.body.user.id,user.body.id);
 const launch=randomBytes(32).toString('base64url'), app='qiankun-futian';
 const session='fvs1.'+hmac('farm-v2-session:v1\0'+launch,randomBytes(32));
 const launched=await api(rest,'/launch_tokens','POST',{token_hash:hash(launch),user_id:user.body.id,app_id:app,expires_at:new Date(Date.now()+240000).toISOString()},svc);
 assert.equal(launched.status,201);
 const args={p_user_id:user.body.id,p_source_token_hash:hash(launch),p_session_token_hash:hash(session)};
 assert.ok((await rpc('farm_v2_exchange_session',args,login.body.access_token)).status>=400);
 const first=await rpc('farm_v2_exchange_session',args);
 assert.equal(first.status,200);assert.equal(first.body.userId,user.body.id);assert.equal(first.body.appId,app);
 assert.deepEqual((await rpc('farm_v2_exchange_session',args)).body,first.body);
 const lookup={p_token_hash:hash(session),p_revoke:false};
 assert.equal((await rpc('farm_v2_use_session',lookup)).body?.userId,user.body.id);
 assert.ok((await rpc('farm_v2_use_session',lookup,login.body.access_token)).status>=400);
 assert.equal((await rpc('farm_v2_use_session',{...lookup,p_revoke:true})).body?.revoked,true);
 assert.equal((await rpc('farm_v2_use_session',lookup)).body?.error,'FARM_SESSION_NOT_ACTIVE');
 assert.equal((await rpc('farm_v2_exchange_session',args)).body?.error,'FARM_SESSION_NOT_ACTIVE');
 console.log('REAL_LOCAL_AUTH_AND_ORIGINAL_SESSION_RPC_OK');
}
main().catch(e=>{console.error(e.name+': '+e.message);process.exitCode=1;});
