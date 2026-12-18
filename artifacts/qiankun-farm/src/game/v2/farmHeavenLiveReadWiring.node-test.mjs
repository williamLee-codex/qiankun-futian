import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
test("existing Heaven/Peak read transport reaches the authoritative authenticated route without a second capability gate",()=>{
 const view=readFileSync(new URL("./FarmV2AuthenticatedView.tsx",import.meta.url),"utf8");
 assert.match(view,/const heavenTransport\s*=\s*firstPurchaseApi\?\.rankTransport\s*;/);
 assert.match(view,/transport=\{heavenTransport\}/);
 assert.doesNotMatch(view,/readHeavenCapability\(/);
});
