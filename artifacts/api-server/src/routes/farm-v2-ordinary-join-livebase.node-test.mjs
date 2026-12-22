import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
const source=readFileSync(new URL('./farm-v2.ts',import.meta.url),'utf8');
const begin=source.indexOf('router.post("/farm/v2/terrace/team/join"');
const end=source.indexOf('router.post("/farm/v2/terrace/team/create"',begin);
const getJoin=()=>{assert.ok(begin>=0&&end>begin,'native join must be mounted before create');return source.slice(begin,end);};
test('ordinary direct join is closed by default before permit issuance',()=>{
 const s=getJoin();
 assert.ok(s.includes('FARM_V2_TERRACE_TEAM_DIRECT_JOIN_ENABLED!=="1"'));
 assert.ok(s.indexOf('FARM_TERRACE_TEAM_JOIN_CLOSED')<s.indexOf('authorizedRoute'));
});
test('join uses the existing launch-authorized native transaction and original request ID',()=>{
 const s=getJoin();
 assert.match(s,/Object\.keys\(body\)\.length!==1/);
 assert.match(s,/access\.userId!==actor/);
 assert.ok(s.includes('join_direct_friend_team_v1($1::uuid,$2::uuid,$3::text,$4::uuid)'));
 assert.ok(s.includes('[actor,access.operationId,req.header("x-request-id"),req.body.teamId]'));
 assert.doesNotMatch(s,/law_join|req\.body\.(actor|seat|week)|wallet/);
});
test('join validates the native receipt and does not label unknown results as successful',()=>{
 const s=getJoin();
 assert.ok(s.includes('value.teamId===req.body.teamId.toLowerCase()'));
 assert.ok(s.includes('FARM_TERRACE_TEAM_JOIN_UNCONFIRMED'));
});
