// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const candidate = readFileSync(join(root, "docs/sql/candidates/0005_farm_v2_terrace_auto_hunt.candidate.sql"), "utf8");
const route = readFileSync(join(root, "artifacts/api-server/src/routes/farm-v2-terrace-auto-hunt.ts"), "utf8");
const mount = readFileSync(join(root, "artifacts/api-server/src/routes/farm-v2.ts"), "utf8");

/** The signature the route sends must be the signature the authority declares. */
describe("自動開荒權威函式簽章", () => {
  it("declares the status reader with the arguments the route sends", () => {
    expect(candidate).toMatch(/CREATE OR REPLACE FUNCTION farm_v2_terrace\.auto_hunt_status_at\(\s*p_actor uuid, p_team uuid, p_week date, p_at timestamptz\)/);
    expect(mount).toContain("farm_v2_terrace.auto_hunt_status_at($1::uuid,$2::uuid,$3::date,statement_timestamp())");
  });

  it("declares the opt-in setter with the arguments the route sends", () => {
    expect(candidate).toMatch(/FUNCTION farm_v2_terrace\.auto_hunt_set_opt_in_at\(\s*p_actor uuid, p_team uuid, p_week date, p_enabled boolean, p_at timestamptz\)/);
    expect(mount).toContain("farm_v2_terrace.auto_hunt_set_opt_in_at($1::uuid,$2::uuid,$3::date,$4::boolean,statement_timestamp())");
  });

  it("keeps auto_hit_run_at as the only daily quota authority", () => {
    expect(candidate).toContain("to_regprocedure('farm_v2_terrace.auto_hit_run_at(uuid,uuid,date,jsonb,timestamp with time zone)')");
    // The route must not compute or cap a daily count of its own.
    expect(route).not.toMatch(/runs_today\s*[<>=]/);
    expect(route).not.toMatch(/\b(?:MAX|LIMIT|CAP)_?[A-Z_]*\s*=\s*\d+/);
  });

  it("keeps the entitlement table as the only entitlement source", () => {
    expect(candidate).toContain("CREATE TABLE IF NOT EXISTS farm_v2_terrace.auto_hit_entitlement(");
    expect(candidate).toContain("'entitled',EXISTS(SELECT 1 FROM farm_v2_terrace.auto_hit_entitlement e");
    expect(route).not.toMatch(/entitled\s*[:=]\s*true/);
  });

  it("defaults the opt-in to off and refuses a non-member", () => {
    expect(candidate).toContain("'enabled',coalesce((SELECT o.enabled FROM farm_v2_terrace.auto_hit_opt_in o");
    expect(candidate).toContain("THEN RETURN jsonb_build_object('status','membership_required')");
  });
});

it("only gates activation on a current authoritative grant, before altering opt-in", () => {
  expect(candidate).toMatch(/IF p_enabled AND NOT EXISTS\s*\(\s*SELECT 1 FROM farm_v2_terrace\.auto_hit_entitlement e\s+WHERE e\.actor_id=p_actor AND e\.granted_at<=p_at\s*\) THEN\s*RETURN jsonb_build_object\('status','not_entitled'\);\s*END IF;\s*INSERT INTO farm_v2_terrace\.auto_hit_opt_in/);
});
