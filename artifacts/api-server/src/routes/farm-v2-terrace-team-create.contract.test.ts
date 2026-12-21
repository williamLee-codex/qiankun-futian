// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isTerraceTeamNameTransportSafe } from "./farm-v2-terrace-team-name";
import { describe, expect, it } from "vitest";

const text = (path: string) => readFileSync(join(process.cwd(), path), "utf8");
const retired = text("docs/sql/candidates/0012_farm_v2_terrace_team_create_unified.candidate.sql");
const route = text("artifacts/api-server/src/routes/farm-v2.ts");
const createPath = 'router.post("/farm/v2/terrace/team/create"';
const joinPath = 'router.post("/farm/v2/terrace/team/join"';
const create = route.slice(route.indexOf(createPath), route.indexOf("mountFarmTerraceChest(router", route.indexOf(createPath)));
const direct = route.slice(route.indexOf(joinPath), route.indexOf("mountFarmTerraceRandomMatch(router", route.indexOf(joinPath)));

describe("canonical Terrace team authority", () => {
  it("cannot install the duplicate 0012 authority or publish an added wallet charge source", () => {
    const executable = retired.replace(/^\s*--.*$/gm, "");
    expect(executable).toMatch(/^\s*DO \$retired\$\s+BEGIN\s+RAISE EXCEPTION 'TERRACE_0012_RETIRED_USE_CANONICAL_TEAM_AUTHORITY';/);
    expect(executable).not.toMatch(/\b(?:create|alter|grant|insert|update|delete)\b/i);
  });
  it("mounts both protected native routes only once, after launch identity", () => {
    expect(route.split(createPath).length).toBe(2);
    expect(route.split(joinPath).length).toBe(2);
    const launch = route.indexOf('router.use("/farm/v2", requireFarmV2LaunchIdentity)');
    expect(launch).toBeGreaterThan(-1);
    expect(launch).toBeLessThan(route.indexOf(createPath));
    expect(launch).toBeLessThan(route.indexOf(joinPath));
    expect(route).not.toContain("create_team_atomic_at(");
    expect(route).not.toContain("mountFarmTerraceTeamCreate(router,");
  });
  it("checks the private gates before the DB can be called", () => {
    for (const [body, gate] of [[create, "FARM_V2_TERRACE_TEAM_ORDINARY_CREATE_ENABLED"], [direct, "FARM_V2_TERRACE_TEAM_DIRECT_JOIN_ENABLED"]]) {
      expect(body).toContain('process.env.' + gate + '!=="1"');
      expect(body.indexOf("res.status(404)")).toBeLessThan(body.indexOf("await pool.query"));
      expect(body).toContain('res.locals.authenticatedAppId!=="qiankun-futian"');
      expect(body).toContain("access.userId!==actor");
      expect(body).toContain("authorizedRoute");
    }
  });
  it("rejects malformed names before contacting the trusted name authority", () => {
    for (const input of [null, 1, {}, "", "  ", "\u3000", "a\u0000b", "a\u000ab", "a\u007fb"]) {
      expect(isTerraceTeamNameTransportSafe(input)).toBe(false);
    }
    for (const input of ["\u9752\u5c71", "Blue Team"]) expect(isTerraceTeamNameTransportSafe(input)).toBe(true);
    expect(create).toContain("!isTerraceTeamNameTransportSafe(body.name)");
    expect(create.indexOf("!isTerraceTeamNameTransportSafe(body.name)")).toBeLessThan(create.indexOf("await pool.query"));
  });
  it("passes only a verified actor, operation, stable request key and reviewed name/badge to native create", () => {
    expect(create).toContain('Object.keys(body).length!==2');
    expect(create).toContain('!Object.hasOwn(body,"name") || !Object.hasOwn(body,"badge")');
    expect(create).toContain('create_ordinary_team_v1($1::uuid,$2::uuid,$3::text,$4::text,$5::smallint)');
    expect(create).toContain('[actor,access.operationId,req.header("x-request-id"),req.body.name,req.body.badge]');
    expect(create).not.toContain("req.body.actor");
    expect(create).not.toContain("req.body.teamId");
    expect(create).toContain("value.charged===88");
    expect(create).toContain("FARM_TERRACE_TEAM_CREATE_UNCONFIRMED");
  });
  it("passes native direct join a team ID, never a claimed actor or a second seat ledger", () => {
    expect(direct).toContain('Object.keys(body).length!==1');
    expect(direct).toContain('join_direct_friend_team_v1($1::uuid,$2::uuid,$3::text,$4::uuid)');
    expect(direct).toContain('[actor,access.operationId,req.header("x-request-id"),req.body.teamId]');
    expect(direct).toContain("value.teamId===req.body.teamId.toLowerCase()");
    expect(direct).not.toMatch(/law_(?:join|seats)|team_join_request_at|req\.body\.(?:actor|seat|week)/);
  });
  it("keeps the actual native PostgreSQL resource and post-debit rollback verifier tracked", () => {
    const evidence = text("qa/terrace-664-server/full/native/handoff/team-create/verify-canonical-team-native.mjs");
    expect(evidence).toContain("a1c9a92bc10b704334f4197ad07c22fb1b8ca4c4");
    expect(evidence).toContain("pg_blocking_pids");
    expect(evidence).toContain("TERRACE_FIXTURE_RECEIPT_FAILURE");
    expect(evidence).toContain('assert.equal(await bal(fall),300)');
    expect(evidence).toContain('assert.deepEqual(await world(),after)');
  });
});
