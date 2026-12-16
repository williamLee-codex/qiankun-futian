import assert from "node:assert/strict";
import {fileURLToPath} from "node:url";
import {createRequire} from "node:module";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {mkdtempSync, rmSync} from "node:fs";
import {spawnSync} from "node:child_process";
const require=createRequire(import.meta.url);
const {build}=require(resolve(process.argv[2],"esbuild"));
const stage=mkdtempSync(join(tmpdir(),"farm-earnings-protocol-qa-"));
const mocks={
 "./farm-v2-local-coins":"export const localCoinsEnabled=()=>false; export const localCoinTransaction={run:()=>{throw Error('unexpected local branch')}}",
 "./farm-v2-authority-context":"export const assertFarmAuthorityFence=async()=>{}",
 "drizzle-orm":"export const sql=(strings,...values)=>strings.join('?'); export const and=(...args)=>args;export const eq=(...args)=>args;",
 "./farm-v2-asset-scope":"export const planBlocksAction=()=>false;",
 "./farm-v2-wallet-saga":"export const journalDb={update:()=>({set:()=>({where:async()=>globalThis.farmFixture.calls.push('compensation')})})};",
 "@workspace/db":String.raw`
 const get=()=>globalThis.farmFixture;
 export const farmV2MutationTable={requestId:"request",userId:"user"};
 export const farmV2PlayerStateTable={userId:"owner"};
 export const db={
  insert:()=>({values:()=>({onConflictDoNothing:async()=>{}})}),
  transaction:async f=>{
   const g=get(); const local={row:structuredClone(g.row),credits:g.credits};g.working=local;
   const tx={
    execute:async sql=>{
     if(sql.includes("pg_advisory_xact_lock_shared")){g.calls.push("fence");if(g.fail)throw Error("fence failure");}
     return {rows:[]};
    },
    select:()=>({from:()=>({where:()=>({for:async()=>[],limit:async()=>local.row?[local.row]:[]})})}),
    insert:()=>({values:async row=>{local.row=row}}),
    update:()=>({set:values=>({where:async()=>{if(values.transactionState==="COMPLETED")g.calls.push("complete"); local.row={...local.row,...values,response:JSON.parse(JSON.stringify(values.response))};}})})
   };
   try{const obj=await f(tx);g.row=local.row;g.credits=local.credits;g.calls.push("commit");return obj}
   catch(e){g.calls.push("rollback");throw e}
  }
 };
 `
};
try{
 const outfile=join(stage,"qa.cjs");
 await build({entryPoints:[fileURLToPath(new URL("./farm-v2-rank-idempotency-protocol-qa.mts", import.meta.url))],outfile,bundle:true,platform:"node",format:"cjs",plugins:[{name:"isolated-db-contract",setup(b){
 b.onResolve({filter:/.*/},args=>Object.hasOwn(mocks,args.path)?{path:args.path,namespace:"rank-qa"}:undefined);
 b.onLoad({filter:/.*/,namespace:"rank-qa"},args=>({contents:mocks[args.path],loader:"js"}));
 }}]});
 const cmd=spawnSync(process.execPath,[outfile],{stdio:"inherit"});
 assert.equal(cmd.status,0);
}finally{rmSync(stage,{recursive:true,force:true})}
