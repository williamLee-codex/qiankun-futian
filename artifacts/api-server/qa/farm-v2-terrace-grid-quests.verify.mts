import assert from "node:assert/strict";
import test from "node:test";
import type { IRouter, Request, RequestHandler, Response } from "express";
import { createFarmTerraceGridQuests, mountFarmTerraceGridQuests, TERRACE_GRID_QUESTS_PATH } from "../src/routes/farm-v2-terrace-grid-quests.ts";
import { parseQuests } from "../../qiankun-farm/src/game/v2/terrace664/terrace664Transport.ts";
const actor = "52ab1f88-bfcd-45e7-9788-7d8da356c1df";
const other = "0edc588b-51ff-42cd-b409-9db7f95c73b6";
const valid = { authenticatedAppId: "qiankun-futian", authenticatedUserId: actor };
const get = { method: "GET", query: {} };
const authority = (wins: number, actorId = actor) => ({ authority: "eligible_settled_break_championships" as const, actorId, wins });
async function invoke(h: RequestHandler, req = get, locals: object = valid) {
  const headers: Record<string, string> = {}; let code = 200; let payload: unknown;
  const res = { locals, setHeader: (k: string, v: string) => { headers[k] = v; }, status: (n: number) => { code = n; return res; }, json: (value: unknown) => { payload = value; } };
  await h(req as Request, res as unknown as Response, () => { throw Error("fell through"); });
  assert.equal(headers["Cache-Control"], "private, no-store");
  return { code, payload, headers };
}

test("real OH parser accepts only authorized medal milestones; never any treasure quest or chest payload", async () => {
  for (const n of [0, 1, 2, 3, 9, 10, 15]) {
    const query = createFarmTerraceGridQuests({ enabled: () => true, readSettledBreakingChampionships: async (id) => {
      assert.equal(id, actor);
      return { ...authority(n), chest: { sealedReward: "redacted" }, extra: "ignore" };
    } });
    const { code, payload } = await invoke(query, get, { ...valid, authenticatedUserId: actor.toUpperCase() });
    assert.equal(code, 200);
    const model = parseQuests(payload);
    assert.deepEqual({ treasure_hunt: model.treasureHunt, medals: model.medals }, payload);
    assert.deepEqual(model.treasureHunt, []);
    assert.deepEqual(model.medals.map(x => x.label), ["開山破障", "移山撼岳", "天工無極"]);
    assert.deepEqual(model.medals.map(x => [x.target, x.progress, x.earned, x.claimed]), [1, 3, 10].map(t => [t, Math.min(t, n), n >= t, false]));
  }
});

test("reject request-driven actors, input, body, unsupported method and disabled gate before any provider", async () => {
  let calls = 0;
  const h = createFarmTerraceGridQuests({ enabled: () => true, readSettledBreakingChampionships: async () => { calls++; return authority(1); } });
  for (const locals of [{}, { ...valid, authenticatedAppId: "other" }, { ...valid, authenticatedUserId: "not-uuid" }]) assert.equal((await invoke(h, get, locals)).code, 403);
  assert.equal((await invoke(h, { ...get, query: { actor: other } })).code, 400);
  const withBody = { ...get, body: { actor: other } };
  assert.equal((await invoke(h, withBody)).code, 400);
  const badMethod = await invoke(h, { ...get, method: "POST" });
  assert.equal(badMethod.code, 405);
  assert.equal(badMethod.headers.Allow, "GET");
  assert.equal(calls, 0);
  const disabled = createFarmTerraceGridQuests({ enabled: () => false, readSettledBreakingChampionships: async () => { calls++; return authority(0); } });
  assert.equal((await invoke(disabled)).code, 503);
  assert.equal(calls, 0);
});

test("no authorized settlement source is not a fake zero; redacts errors and cross-user receipts", async () => {
  for (const value of [null, authority(2, other), authority(-1), authority(0.5), authority(NaN), authority(Number.MAX_SAFE_INTEGER+1), { actorId: actor, wins: 7, authority: "test_settled" }]) {
    const h = createFarmTerraceGridQuests({ enabled: () => true, readSettledBreakingChampionships: async () => value as ReturnType<typeof authority> | null });
    assert.deepEqual((await invoke(h)).payload, { error: "TERRACE_QUESTS_UNAVAILABLE" });
    assert.equal((await invoke(h)).code, 503);
  }
  const h = createFarmTerraceGridQuests({ enabled: () => true, readSettledBreakingChampionships: async () => { throw Error("private schema"); } });
  assert.deepEqual((await invoke(h)).payload, { error: "TERRACE_QUESTS_UNAVAILABLE" });
});

test("only the GET mount is registered and an absent provider always fails closed", async () => {
  let mounted: RequestHandler | undefined;
  mountFarmTerraceGridQuests({ get(path: string, handler: RequestHandler) {
    assert.equal(path, TERRACE_GRID_QUESTS_PATH); mounted = handler;
  } } as unknown as Pick<IRouter, "get">);
  assert.ok(mounted);
  assert.equal((await invoke(mounted)).code, 503);
});
