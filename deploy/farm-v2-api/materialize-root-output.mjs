import {cp,mkdir,readFile} from "node:fs/promises";
import assert from "node:assert/strict";
const source = "deploy/farm-v2-api/";
for (const path of ["dist", "certs"]) await cp(source+path,path,{recursive:true});
await mkdir("public",{recursive:true});
await cp(source+"public/robots.txt","public/robots.txt");
assert.deepEqual(await readFile("dist/serverless.mjs"),await readFile(source+"dist/serverless.mjs"));
console.log("FARM_API_ROOT_OUTPUT_VERIFIED");
