import {build} from "esbuild";
import {fileURLToPath} from "node:url";
const root=fileURLToPath(new URL("../../../",import.meta.url));
const out=fileURLToPath(new URL("./.authorized-neon-proof-runtime.mjs",import.meta.url));
await build({absWorkingDir:root,entryPoints:["artifacts/api-server/qa/authorized-neon-proof.ts"],outfile:out,bundle:true,platform:"node",format:"esm",
 banner:{js:"import {createRequire as __req} from 'node:module'; const require=__req(import.meta.url);"},
 plugins:[{name:"rollback-proof-adapter",setup(b){
  b.onResolve({filter:/^@workspace\/db$|^\.\/farm-v2-wallet-saga$/}, args=>({path:args.path,namespace:"neon-qa"}));
  b.onLoad({filter:/.*/,namespace:"neon-qa"}, args=>({resolveDir:root,loader:"js",contents:args.path==="@workspace/db"?
  "export * from './lib/db/src/schema/farm-v2'; export const db={transaction:fn=>globalThis.neonQA.transaction(fn)}; export function createDatabaseConnection(){return {pool:{connect:async()=>globalThis.neonQAClient}}};"
  :"export const journalDb = {update(){throw Error('unexpected wallet mutation')}};"}));
 }}]});
if(process.argv.includes("--compile-only"))console.log("FARM_AUTHORIZED_NEON_COMPILE PASS");
else await import(new URL("./.authorized-neon-proof-runtime.mjs",import.meta.url));
