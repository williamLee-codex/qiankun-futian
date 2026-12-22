const assert=require("node:assert/strict"), test=require("node:test"), fs=require("node:fs"), vm=require("node:vm");
const ts=require(process.env.CORE_PROOF_TS);
const dir="artifacts/qiankun-farm/src/game/v2/";
const files=["farmReleasedFriendBatchTransport.ts","farmV2ApiClient.ts","FarmFriendsRosterPanel.tsx","FarmFriendsReleasedEntry.tsx","FarmV2AuthenticatedView.tsx"];
const compiled=files.map(file=>ts.transpileModule(fs.readFileSync(dir+file,"utf8"),{
 compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX},reportDiagnostics:true
}));
assert.ok(compiled.every(r=>r.diagnostics.length===0));
const exp={};vm.runInNewContext(compiled[0].outputText,{exports:exp});
const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
test("actor-scoped request survives remount, timeout and recheck until authoritative acknowledgement",async()=>{
 const storage=new Map(), actions=[];
 const io={getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)};
 const addr=actor=>async kind=>actor+":"+kind;
 const transport={
  inspect:async(k,r)=>{actions.push(["read", k,r]);return {status:"ready"};},
  submit:async(k,r)=>{actions.push(["send", k,r]);return {status:"unavailable"};}
 };
 const open=(actor,newId)=>exp.journalReleasedFriendBatch(transport,addr(actor),io,()=>id(newId));
 await open("alice",1).inspect("ASSIST");
 assert.equal(storage.size,0);
 await open("alice",2).submit("ASSIST");
 await open("alice",3).inspect("ASSIST");
 await open("alice",4).submit("ASSIST");
 await open("bob",5).inspect("ASSIST");
 assert.deepEqual(actions.map(x=>x[2]),[id(1),id(2),id(2),id(2),id(5)]);
 await open("alice",6).acknowledge("ASSIST",id(3));
 assert.equal(storage.get("alice:ASSIST"),id(2));
 await open("alice",6).acknowledge("ASSIST",id(2));
 assert.equal(storage.size,0);
});
test("UI requires server check plus correct thresholds and leaves cave on read-only handler",()=>{
 assert.equal(exp.releasedFriendBatchThreshold.ASSIST,30);
 assert.equal(exp.releasedFriendBatchThreshold.BORROW,50);
 const panel=fs.readFileSync(dir+"FarmFriendsRosterPanel.tsx","utf8");
 const entry=fs.readFileSync(dir+"FarmFriendsReleasedEntry.tsx","utf8");
 const view=fs.readFileSync(dir+"FarmV2AuthenticatedView.tsx","utf8");
 assert.match(panel,/props\.batchChecks\?\.\[kind\]\?\.ready===true/);
 assert.match(panel,/data\.friends\.length>=min/);
 assert.match(entry,/batchChecks\[kind\]\?\.ready!==true/);
 assert.match(entry,/window\.confirm/);
 assert.match(entry,/eligible\?batch\.submit\(kind\):batch\.inspect\(kind\)/);
 assert.match(entry,/if\(refreshed&&requestId\)await batch\.acknowledge/);
 assert.match(entry,/refresh\(n=>n\+1\)/);
 assert.match(entry,/readOnly startInCave/);
 assert.match(view,/batch=\{firstPurchaseApi\.releasedFriendBatch\} refreshAssets=\{\(\)=>refresh\(undefined,true\)\}/);
});

test("257b production client reuses its verified session owner and rejects a different origin before journaling",()=>{
 const client=fs.readFileSync(dir+"farmV2ApiClient.ts","utf8").replace(/\r\n/g,"\n");
 assert.match(client,/restorePendingRequests\(result\.userId\)/);
 assert.match(client,/pendingOwner = userId/);
 assert.match(client,/FARM_FRIEND_BATCH_ORIGIN_MISMATCH[^\n]+\n\s*await session\(\);\n\s*if \(!pendingOwner\)/);
 assert.match(client,/normalizedApiBase\.toString\(\)\+":"\+pendingOwner\+":"\+kind/);
 assert.doesNotMatch(client,/\bteamJournalKey\b|\bteamUserId\b/);
});
