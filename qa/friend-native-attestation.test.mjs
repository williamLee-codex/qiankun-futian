import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { friendPreviewRejections, serveFriendQaAttestation } from '../lib/friend-qa-attestation.mjs';
const own = generateKeyPairSync('ed25519');
const peer = generateKeyPairSync('ed25519');
const env = {
 VERCEL_ENV:'preview',VERCEL_TARGET_ENV:'fixed664-qa',VERCEL_PROJECT_ID:'prj_yHLoOaazys2QKouxgRwWox4czYRy',
 VERCEL_URL:'farm-v2-integration-release-c6f3778-example.vercel.app', VERCEL_GIT_COMMIT_SHA:'a'.repeat(40), VERCEL_DEPLOYMENT_ID:'dpl_'+ 'a'.repeat(28),
 FARM_V2_ENTRY_ENABLED:'0',FARM_V2_FRIEND_PLAYER_CANDIDATE_V1:'1',FARM_V2_FRIEND_HOSTED_PREVIEW:'0',FARM_V2_FRIEND_BATCH_HELD_BEGIN_V1:'0',FARM_V2_FRIEND_BATCH_OPERATOR_V1:'0',
 FARM_FRIEND_QA_FARM_PRIVATE_KEY_B64:own.privateKey.export({type:'pkcs8',format:'der'}).toString('base64'),
 FARM_FRIEND_QA_CORE_PUBLIC_KEY_B64:peer.publicKey.export({type:'spki',format:'der'}).toString('base64')
};
function run(env,method='GET') {
 const result={};
 const response={writeHead(status,headers){Object.assign(result,{status,headers});},end(data){result.body=JSON.parse(data);}};
 serveFriendQaAttestation({method,url:'/api/friend-qa-attestation'},response,env,()=>{});
 return result;
}
test('exact Vercel function can attest without depending on the rewritten req.url',()=>{
 const result=run(env);
 assert.equal(result.status,200);assert.equal(result.body.source,env.VERCEL_GIT_COMMIT_SHA);
 assert.equal(result.headers['cache-control'],'private, no-store');
 assert.match(result.body.ownFingerprint,/^[a-f0-9]{64}$/);
});
test('production, POST, malformed peer and invalid provenance still fail closed',()=>{
 assert.deepEqual(friendPreviewRejections(env),[]);
 assert.deepEqual(friendPreviewRejections({...env,VERCEL_ENV:'production',VERCEL_GIT_COMMIT_SHA:''}),['deployment-environment','source-sha']);
 for(const result of [run({...env,VERCEL_ENV:'production'}),run(env,'POST'),run({...env,FARM_FRIEND_QA_CORE_PUBLIC_KEY_B64:'invalid'}),run({...env,VERCEL_GIT_COMMIT_SHA:''})]){
  assert.equal(result.status,503); assert.deepEqual(result.body,{error:'FARM_BROWSER_PREVIEW_NOT_CONFIGURED'});
 }
});

test('the specific attestation rewrite precedes the unchanged transaction catchall',()=>{
 const {rewrites}=JSON.parse(readFileSync(new URL('../vercel.json',import.meta.url),'utf8'));
 assert.deepEqual([rewrites[0],rewrites.at(-1)],[
  {source:'/api/farm/v2/friends/fixed664-qa/build-attestation',destination:'/api/friend-qa-attestation'},
  {source:'/api/:path*',destination:'/api/index'}
 ]);
});