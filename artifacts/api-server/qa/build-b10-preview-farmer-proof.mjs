import { build } from "esbuild";
import { fileURLToPath } from "node:url";
const root=fileURLToPath(new URL("../../../",import.meta.url));
await build({absWorkingDir:root,entryPoints:["artifacts/api-server/qa/b10-preview-farmer-proof.ts"],outfile:fileURLToPath(new URL("./.b10-preview-farmer-runtime.mjs",import.meta.url)),bundle:true,platform:"node",format:"esm",
  banner:{js:"import {createRequire as __req} from 'node:module'; const require=__req(import.meta.url);"}});
if(process.argv.includes("--compile-only")) console.log("FARM_B10_PREVIEW_FARMER_COMPILE PASS");
else await import(new URL("./.b10-preview-farmer-runtime.mjs",import.meta.url));
