import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {rankTransport} from './farmV2RankTransport.ts';
const read=n=>readFileSync(new URL(n,import.meta.url),'utf8');

test('merit panel shares the existing rank-read capability; closed role receives no rank transport',()=>{
 const view=read('./FarmV2AuthenticatedView.tsx'),merit=read('./FarmMeritDashboard.tsx');
 assert.match(view,/const liveRank = rankReadEnabled \? firstPurchaseApi\?\.rankTransport : undefined;/);
 assert.match(view,/transport=\{meritTransport\} \{\.\.\.\(liveRank \? \{rankTransport:liveRank\} : \{\}\)\} onDonationCommitted=/);
 assert.match(view,/merit:back=><Suspense fallback=\{hallLoading\(back\)\}><MeritInterior embeddedInDialog onClose=\{back\}\/>/);
 assert.match(merit,/if\(section!=="ranking"\|\|!rankTransport\)return;/);
 assert.match(merit,/rankTransport\.board\(kind,"merit",null\)/);
});

test('approved merit week and season reads use the same authoritative GET board; no settlement, reward, or write',async()=>{
 const calls=[];const rank=rankTransport(async(path,method)=>{calls.push([path,method]);return {kind:path.includes('/week/')?'week':'season',board:'merit',scale:1,period:null,history:[],slots:[],personal:{place:null,score:null,toMinimum:null,toPrevious:null,toFirst:null,remainingSeconds:null}}});
 assert.equal((await rank.board('week','merit',null)).period,null);
 assert.equal((await rank.board('season','merit',null)).board,'merit');
 assert.deepEqual(calls,[['farm/v2/rankings/week/merit','GET'],['farm/v2/rankings/season/merit','GET']]);
});