import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const isRelease = process.env.VERCEL_ENV === "production";
const isVerification = process.env.VERCEL_ENV === "preview";
assert(
  (isRelease && process.env.VERCEL_PROJECT_ID === "prj_0QZ4HyWNmMYkb1pgB4QJnTTDjmLL") ||
  (isVerification && process.env.VERCEL_PROJECT_ID === "prj_yHLoOaazys2QKouxgRwWox4czYRy"),
  "FARM_API_WRONG_RELEASE_PROJECT",
);
const status = spawnSync("pnpm", ["--filter", "@workspace/api-server", "run", "build"], {
  cwd: root, stdio: "inherit", shell: process.platform === "win32",
}).status;
assert.equal(status, 0, "FARM_API_SOURCE_BUILD_FAILED");
const upstream = path.join(root, "artifacts/api-server", "dist");
const files = await readFile(path.join(upstream, "serverless.mjs"));
await cp(upstream, path.join(here, "dist"), { recursive: true });
await mkdir(path.join(here, "certs"), { recursive: true });
const pinnedCA = await readFile(path.join(here, "trust/supabase-prod-ca-2021.crt"));
assert.equal(createHash("sha1").update(pinnedCA).digest("hex"), "bef70379182123a384bc0de18c94e33547627f5b", "FARM_API_TRUST_ARTIFACT_DRIFT");
await writeFile(path.join(here, "certs/supabase-prod-ca-2021.crt"), pinnedCA);
await mkdir(path.join(here, "public"), { recursive: true });
await writeFile(path.join(here, "public/robots.txt"), "User-agent: *\nDisallow: /\n");
console.log("FARM_API_RELEASE_BUILD_OK serverless_sha256=" + createHash("sha256").update(files).digest("hex"));
