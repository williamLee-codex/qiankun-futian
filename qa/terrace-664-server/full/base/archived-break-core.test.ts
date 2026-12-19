import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";

test("runs the original terrace rules verifier without changing it", () => {
  const script = fileURLToPath(new URL("./break-core.test.cjs", import.meta.url));
  const result = execFileSync(process.execPath, [script], { encoding: "utf8", timeout: 4000 });
  expect(result).toMatch(/^12 PASS; 0 FAIL$/m);
});
