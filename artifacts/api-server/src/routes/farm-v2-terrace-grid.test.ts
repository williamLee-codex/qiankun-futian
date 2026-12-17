import express from "express";
import { once } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { createFarmTerraceGridRead } from "./farm-v2-terrace-grid";
import { sealedLayer } from "../../../qiankun-farm/src/game/v2/terrace664/terrace664Terrain";

const actor = "00000000-0000-4000-8000-000000000101";
const teamId = "00000000-0000-4000-8000-000000000201";
const snapshot = {
  status: "ok", teamId, week: "2026-12-14", layer: 12, cleared_layers: 11, buzhou_open: false,
  slots: [...sealedLayer(12).slots],
  layers: [{layer:1,cleared:true,remaining:0},{layer:12,cleared:false,remaining:400}],
  quota: {stamp_remaining: 3, assist_remaining: 0, remaining: 3},
  marks: 0, breaks: 0, harmony: 0, gonggong: {barrier: 0, marks: 0},
  effects: [], bag: {}, seats: [{seat: 1, occupant: "example", role: "member", power: 30, active: true}], events: [],
};
async function read(query: Parameters<typeof createFarmTerraceGridRead>[1], path = "", opts: {enabled?: boolean; app?: string} = {}) {
  const app = express();
  app.get("/api/farm/v2/terrace/grid", (_req, res, next) => {
    res.locals.authenticatedUserId = actor;
    res.locals.authenticatedAppId = opts.app ?? "qiankun-futian";
    next();
  }, createFarmTerraceGridRead(() => opts.enabled ?? true, query));
  const server = app.listen(0,"127.0.0.1");
  await once(server,"listening");
  try {
    const address = server.address();
    if (address === null || typeof address === "string") throw Error("TEST_HTTP_NOT_READY");
    const res = await fetch("http://127.0.0.1:"+address.port+"/api/farm/v2/terrace/grid"+path);
    return { status: res.status, cache: res.headers.get("cache-control"), body: await res.json() };
  } finally { server.closeAllConnections(); server.close(); }
}

describe("Farm 664 live grid reader boundary", () => {
  it("never queries if disabled, outside the Farm identity, or request tries to input authority", async () => {
    const pg = vi.fn<Parameters<typeof createFarmTerraceGridRead>[1]>();
    expect((await read(pg, "", {enabled: false})).status).toBe(404);
    expect((await read(pg, "", {app: "another-app"})).status).toBe(403);
    expect((await read(pg, "?actor=other")).status).toBe(400);
    expect(pg).not.toHaveBeenCalled();
  });
  it("accepts exactly one matching platform path without accepting other query inputs", async () => {
    const canonical = "?path=farm%2Fv2%2Fterrace%2Fgrid";
    const query = vi.fn<Parameters<typeof createFarmTerraceGridRead>[1]>();
    for (const suffix of ["&path=farm%2Fv2%2Fterrace%2Fgrid","&actor=other"]) {
      expect((await read(query,canonical+suffix)).status).toBe(400);
    }
    expect((await read(query,"?path=farm%2Fv2%2Fterrace%2Fgrid%2Fboards")).status).toBe(400);
    expect(query).not.toHaveBeenCalled();
    query.mockResolvedValueOnce({rows:[{ready:true}]}).mockResolvedValueOnce({rows:[{result:snapshot}]});
    expect((await read(query,canonical)).status).toBe(200);
  });

  it("fails closed until the authorized read-only contract exists", async () => {
    const pg = vi.fn<Parameters<typeof createFarmTerraceGridRead>[1]>().mockResolvedValueOnce({rows:[{ready: false}]});
    expect(await read(pg)).toMatchObject({status:503, cache:"private, no-store",
      body:{error:"FARM_TERRACE_GRID_NOT_READY"}});
    expect(pg).toHaveBeenCalledTimes(1);
  });
  it("binds the trusted actor and preserves the official 120th cell and team scope", async () => {
    const pg = vi.fn<Parameters<typeof createFarmTerraceGridRead>[1]>().mockResolvedValueOnce({rows:[{ready:true}]}).mockResolvedValueOnce({rows:[{result:snapshot}]});
    const result = await read(pg);
    expect(result.status).toBe(200);
    expect((result.body as typeof snapshot).teamId).toBe(teamId);
    expect((result.body as typeof snapshot).slots).toHaveLength(120);
    expect((result.body as typeof snapshot).slots[119].slot).toBe(119);
    expect(pg).toHaveBeenNthCalledWith(2, expect.stringMatching(/read_grid_v1\(\$1::uuid\)/), [actor]);
  });
  it("rejects partial layouts, wrong hit-point data, and identities leaked by bad projections", async () => {
    const ready = (bad:unknown) => vi.fn<Parameters<typeof createFarmTerraceGridRead>[1]>().mockResolvedValueOnce({rows:[{ready:true}]}).mockResolvedValueOnce({rows:[{result:bad}]});
    expect((await read(ready({...snapshot,slots:snapshot.slots.slice(0,110)}))).status).toBe(503);
    expect((await read(ready({...snapshot,slots:[{...snapshot.slots[0],barrier:401},...snapshot.slots.slice(1)]}))).status).toBe(503);
    expect((await read(ready({...snapshot, seats:[{...snapshot.seats[0],actorId:actor}]}))).status).toBe(503);
  });
  it("rejects a different material even when its position and remaining HP are plausible",async()=>{
    const first=snapshot.slots[0]!;
    const slot={...first,material:first.material==="soil"?"root":"soil",barrier:60};
    const pg=vi.fn<Parameters<typeof createFarmTerraceGridRead>[1]>()
      .mockResolvedValueOnce({rows:[{ready:true}]})
      .mockResolvedValueOnce({rows:[{result:{...snapshot,slots:[slot,...snapshot.slots.slice(1)]}}]});
    expect((await read(pg)).status).toBe(503);
  });
  it("does not repeat an event occurrence or display artwork with no occurrence identifier",async()=>{
    const event={tier:1,at:123,label:"水脈初通",sprite_code:"initial-04",event_id:"00000000-0000-4000-8000-000000000301"};
    for(const events of [[event,{...event,at:124}],[{...event,event_id:undefined}],[{...event,label:"清風拂塵"}]]){
      const pg=vi.fn<Parameters<typeof createFarmTerraceGridRead>[1]>()
        .mockResolvedValueOnce({rows:[{ready:true}]})
        .mockResolvedValueOnce({rows:[{result:{...snapshot,events}}]});
      expect((await read(pg)).status).toBe(503);
    }
  });
});
