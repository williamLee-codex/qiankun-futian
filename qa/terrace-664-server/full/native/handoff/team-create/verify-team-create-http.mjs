#!/usr/bin/env node
/** Isolated acceptance from 7688e2d3; never point it at a hosted API. */
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";

const base = new URL(process.env.TERRACE_API_BASE || "http://127.0.0.1:8080");
if (base.protocol !== "http:" || base.hostname !== "127.0.0.1" ||
    base.username || base.password || base.pathname !== "/" || base.search || base.hash ||
    process.env.TERRACE_TEAM_HTTP_QA !== "disposable-loopback") {
  throw new Error("TERRACE_TEAM_HTTP_REQUIRES_DISPOSABLE_LOOPBACK");
}

const token = process.env.TERRACE_LAUNCH_TOKEN;
const origin = process.env.TERRACE_APP_ORIGIN;
const name = process.env.TERRACE_APPROVED_NAME;
const unapproved = process.env.TERRACE_UNAPPROVED_NAME;
const otherToken = process.env.TERRACE_OTHER_LAUNCH_TOKEN;
const write = process.env.TERRACE_TEAM_HTTP_WRITE === "1";
const path = new URL("/api/farm/v2/terrace/team/create", base);
if (!token) throw new Error("TERRACE_LAUNCH_TOKEN_REQUIRED");
if (write && (!name || !unapproved || !otherToken || name === unapproved || token === otherToken))
  throw new Error("TERRACE_TEAM_HTTP_REQUIRES_TWO_DISTINCT_FIXTURE_ACTORS_AND_NAMES");

async function post(body, requestId, actorToken = token) {
  const response = await fetch(path, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(15000),
    headers: { "content-type": "application/json", authorization: "Bearer " + actorToken,
      "x-request-id": requestId, ...(origin ? { origin } : {}) },
    body: JSON.stringify(body),
  });
  return { http: response.status, body: await response.json() };
}

for (const malformed of ["", "  ", "a\u0000b", "x\u007f"]) {
  const result = await post({ name: malformed, badge: 1 }, randomUUID());
  assert.equal(result.http, 400);
  assert.equal(result.body.error, "FARM_TERRACE_TEAM_INVALID_INTENT");
}
console.log("TEAM_CREATE_HTTP_MALFORMED_NAMES_PASS");

if (write) {
  const refused = await post({ name: unapproved, badge: 1 }, randomUUID());
  assert.equal(refused.http, 409);
  assert.equal(refused.body.status, "name_unverified");

  const id = randomUUID();
  const payload = { name, badge: 2 };
  const first = await post(payload, id);
  assert.equal(first.http, 200);
  assert.equal(first.body.status, "created");
  assert.equal(first.body.charged, 88);
  assert.match(first.body.teamId, /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/);
  assert.deepEqual(await post(payload, id), first);
  // Native authority checks if this actor already created before checking name uniqueness.
  const duplicate = await post({ name, badge: 3 }, randomUUID(), otherToken);
  assert.equal(duplicate.http, 409);
  assert.equal(duplicate.body.status, "name_taken");
  const already = await post(payload, randomUUID());
  assert.equal(already.http, 409);
  assert.equal(already.body.status, "already_created");
  console.log("TEAM_CREATE_HTTP_ALL_PASS");
}
