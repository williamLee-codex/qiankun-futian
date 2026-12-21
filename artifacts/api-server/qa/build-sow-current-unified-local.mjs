import {createRequire} from "node:module";
import {resolve} from "node:path";
const w=process.env.RANK_WORKTREE,d=process.env.RANK_DEPS;
const require=createRequire(import.meta.url);
await require(resolve(d,"esbuild")).build({
 entryPoints:[resolve(w,"artifacts/api-server/qa/farm-v2-sow-current-unified-local.mts")],
 nodePaths:[d],outfile:process.env.RANK_OUT,bundle:true,platform:"node",format:"cjs",
 plugins:[{name:"disposable-binding",setup(b){
  b.onResolve({filter:/^node:crypto$/},args=>args.importer.endsWith('farm-v2-farmer-released-spirit.ts') ? {path:'sow-rng',namespace:'sow-fixture'} : undefined);
  b.onLoad({filter:/.*/,namespace:'sow-fixture'},()=>({contents:'export const randomInt=(n)=>globalThis.sowQaRandomInt(n);',loader:'js'}));
  b.onResolve({filter:/^@workspace\/db$|^\.\/farm-v2-wallet-saga$/}, args=>({path:args.path,namespace:"maintained-qa"}));
  b.onLoad({filter:/.*/,namespace:"maintained-qa"},args=>({
   resolveDir:w,
   contents:args.path==="@workspace/db"?
    "export * from './lib/db/src/schema/farm-v2'; export const db={transaction(fn){return globalThis.manualNativeDb.transaction(async tx=>{const result=await fn(tx);if(globalThis.manualNativeForceRollback)throw Error('fixture rollback');return result})}};":
    "export const journalDb = {update(){throw Error('unexpected wallet mutation')}};",
   loader:"js"
  }));
 }}],
});
