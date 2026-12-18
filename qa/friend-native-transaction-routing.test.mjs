import test from 'node:test';
import assert from 'node:assert/strict';
import { pinnedFriendProofPath } from '../lib/friend-qa-attestation.mjs';
import { readFileSync } from 'node:fs';
const assist='/api/farm/v2/friends/assist-all-proof';
const borrow='/api/farm/v2/friends/borrow-all-proof';
test('exact proof functions use their own fixed path, not the rewritten URL or visitor data',()=>{
 assert.equal(pinnedFriendProofPath(assist,{method:'POST',url:'/api/friend-qa-assist'}),assist);
 assert.equal(pinnedFriendProofPath(borrow,{method:'GET',url:'/api/friend-qa-borrow'}),borrow);
 assert.equal(pinnedFriendProofPath('/api/some-other-operation',{method:'POST',url:'/api/some-other-operation'}),null);
 assert.equal(pinnedFriendProofPath(assist,{method:'DELETE',url:'/api/friend-qa-assist'}),null);
 assert.equal(pinnedFriendProofPath(assist,{method:'POST',url:'/api/friend-qa-assist?path='+borrow}),null);
});
test('both fixed routes precede the general rewrite and include the existing server bundle',()=>{
 const config=JSON.parse(readFileSync(new URL('../vercel.json',import.meta.url),'utf8'));
 for(const [source,destination] of [[assist,'/api/friend-qa-assist'],[borrow,'/api/friend-qa-borrow']]){
    const rule=config.rewrites.findIndex(r=>r.source===source&&r.destination===destination);
    assert.ok(rule>=0&&rule<config.rewrites.findIndex(r=>r.source==='/api/:path*'));
    assert.equal(config.functions[destination.slice(1)+'.mjs'].includeFiles,config.functions['api/index.mjs'].includeFiles);
 }
});
