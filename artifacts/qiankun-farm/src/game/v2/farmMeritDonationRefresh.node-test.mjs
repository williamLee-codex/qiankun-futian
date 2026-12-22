import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {notifyCommittedMeritDonation} from './farmV2MeritContract.ts';
const flush=()=>new Promise(resolve=>setImmediate(resolve));

test('committed native receipt triggers one authoritative refresh callback; rejected or incomplete receipts trigger none',async()=>{
 const calls=[];
 const committed={status:'committed',requestId:'fixture',coins:100,merit:100};
 notifyCommittedMeritDonation(committed,()=>{calls.push('farm-read','shell-wallet-refresh')});
 await flush();assert.deepEqual(calls,['farm-read','shell-wallet-refresh']);
 for(const rejected of [null,false,{}, {status:'pending'}, {status:'rejected'}, {status:'unconfirmed'}, [{status:'committed'}]]){
  assert.throws(()=>notifyCommittedMeritDonation(rejected,()=>calls.push('unexpected')),/FARM_MERIT_RECEIPT_INVALID/);
 }
 await flush();assert.deepEqual(calls,['farm-read','shell-wallet-refresh']);
});

test('a failed post-commit refresh does not reclassify the settled donation or retry it',async()=>{
 let triggered=0;
 assert.doesNotThrow(()=>notifyCommittedMeritDonation({status:'committed'},async()=>{triggered++;throw Error('refresh unavailable')}));
 await flush();assert.equal(triggered,1);
});

test('the donation handler verifies before notifying and uses existing canonical Farm read and same-origin shell notification',()=>{
 const read=name=>readFileSync(new URL(name,import.meta.url),'utf8');
 const dashboard=read('./FarmMeritDashboard.tsx'),view=read('./FarmV2AuthenticatedView.tsx'),client=read('./farmV2ApiClient.ts');
 assert.match(dashboard,/notifyCommittedMeritDonation\(await transport\.donate\(amount\),onDonationCommitted\)/);
 assert.match(view,/onDonationCommitted=\{\(\)=>\{[\s\S]*?void refresh\(\);\s*if\(window\.parent!==window\)window\.parent\.postMessage\(\{type:"qiankun-farm-v2:wallet-updated"\},window\.location\.origin\);\s*\}\}/);
 assert.match(client,/receipt\?\.status !== "committed" \|\| receipt\.requestId !== requestId \|\|[\s\S]*?receipt\.coins !== donation\.amount \|\| receipt\.merit !== donation\.amount/);
 assert.match(view,/FarmCoinBalanceHud read=\{readWallet\} refreshKey=\{\[data, signInWalletRevision\]\}/);
});