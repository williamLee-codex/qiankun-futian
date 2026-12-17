import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { mountFarmV2RandomPot } from "./farm-v2-random-pot";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const clientSource = readFileSync(join(root, "qiankun-farm/src/game/v2/farmV2ApiClient.ts"), "utf8");

/** Endpoints the client calls but the server must not expose. */
const proofOnly = new Set(["farm/v2/friends/one-click-proof"]);

/**
 * Read-only endpoints whose route is owned by the backend track. The client
 * degrades to its "尚未接線" message until the route ships, so they must not be
 * counted as a client/server mismatch.
 */
const pendingServerRoutes = new Set(["farm/v2/mountain/state"]);

function clientPaths(): string[] {
  const found = new Set<string>();
  for (const match of clientSource.matchAll(/"farm\/v2\/[a-z0-9/:_-]*"/g)) {
    const path = match[0].slice(1, -1);
    if (path.endsWith("/") || path === "farm/v2/") continue;
    found.add(path);
  }
  return [...found].sort();
}

/** Routes registered from a computed path, collected by mounting the router. */
function computedPaths(): string[] {
  const paths: string[] = [];
  mountFarmV2RandomPot({
    post: (path: string) => { paths.push(path); },
  } as never, { enabled: () => true, redeem: async () => ({ status: "missing_item" }) });
  return paths;
}

function serverPatterns(): RegExp[] {
  const dirs = [join(root, "api-server/src/routes"), join(root, "api-server/src/lib")];
  const patterns: RegExp[] = [];
  for (const dir of dirs) {
    for (const file of readdirSync(dir)) {
      if (!file.endsWith(".ts") || file.includes(".test.")) continue;
      const source = readFileSync(join(dir, file), "utf8");
      for (const match of source.matchAll(/"(\/farm\/v2\/[a-zA-Z0-9/:_-]*)"/g)) {
        const path = match[1]!;
        if (path.endsWith("/")) continue;
        patterns.push(new RegExp(`^${path.replace(/^\//, "").replace(/:[a-zA-Z]+/g, "[^/]+")}$`));
      }
    }
  }
  for (const path of computedPaths()) {
    patterns.push(new RegExp(`^${path.replace(/^\//, "").replace(/:[a-zA-Z]+/g, "[^/]+")}$`));
  }
  return patterns;
}

describe("Farm V2 client and server endpoints", () => {
  it("serves every endpoint the client calls", () => {
    const patterns = serverPatterns();
    expect(patterns.length).toBeGreaterThan(20);
    const missing = clientPaths()
      .filter(path => !proofOnly.has(path))
      .filter(path => !pendingServerRoutes.has(path))
      .filter(path => !patterns.some(pattern => pattern.test(path)));
    expect(missing).toEqual([]);
  });

  it("never registers the loopback-only proof router by name", () => {
    const source = readFileSync(join(root, "api-server/src/routes/farm-v2.ts"), "utf8");
    expect(source.includes("one-click-proof")).toBe(false);
    expect(source.includes("createFarmFriendOneClickHttpProof")).toBe(false);
  });
});
