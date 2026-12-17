import express from "express";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { Server } from "node:http";
import { once } from "node:events";
import { mountFarmV2PlanterVouchers } from "./farm-v2-planter-vouchers";

const query = vi.fn();
const id = "51000000-0000-4000-8000-000000000082";
const actor = "51000000-0000-4000-8000-000000000088";
let on: boolean, server: Server, base: string;
beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use((_req, res, next) => {res.locals.authenticatedUserId = actor; next();});
  mountFarmV2PlanterVouchers(app, query, () => on);
  app.use((e: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) =>
    res.status(500).json({error: e.message}));
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw Error("MISSING_LOCAL_LISTENER");
  base = "http://127.0.0.1:" + address.port;
});
afterAll(async () => {if (server) await new Promise<void>(resolve => server.close(() => resolve()));});
beforeEach(() => {query.mockReset(); on = true;});
const send = (grade: string, body: unknown = {requestId: id}, key = id) => fetch(
  base + "/farm/v2/consumables/random-" + grade + "-pot",
  {method: "POST", headers: {"content-type":"application/json","x-request-id":key}, body: JSON.stringify(body)},
);
const ready = (result: unknown) => query.mockResolvedValueOnce({rows:[{enabled:true}]}).mockResolvedValueOnce({rows:[{result}]});
it("rejects mismatching headers and supplied actor before SQL", async () => {
  expect((await send("yellow", {requestId:id}, "different")).status).toBe(400);
  expect((await send("earth", {requestId:id, userId:actor})).status).toBe(400);
  expect(query).not.toHaveBeenCalled();
});
it("preserves existing earth gate and yellow capability default closed", async () => {
  on = false;
  expect(await (await send("earth")).json()).toEqual({error:"FARM_CHAOS_MAIL_DISABLED"});
  expect(query).not.toHaveBeenCalled();
  query.mockResolvedValueOnce({rows:[{enabled:false}]});
  expect(await (await send("yellow")).json()).toEqual({error:"FARM_RANDOM_POT_NOT_OPEN"});
  expect(query).toHaveBeenCalledTimes(1);
});
it("passes exact authenticated yellow actor and key to its single atomic call", async () => {
  const receipt = {status:"already_redeemed", reward:{grade:"黃",id:"one",species:1}}; ready(receipt);
  const r = await send("yellow");
  expect(r.headers.get("cache-control")).toBe("no-store"); expect(await r.json()).toEqual(receipt);
  expect(query.mock.calls[1]).toEqual(["select farm_v2_rewards.redeem_random_yellow_pot($1,$2::uuid) as result",[actor,id]]);
});
it("passes exact earth key to its single atomic call and rejects malformed receipts", async () => {
  const receipt = {status:"redeemed", reward:{grade:"地",id:"one",species:6}}; ready(receipt);
  expect(await (await send("earth")).json()).toEqual(receipt);
  expect(query.mock.calls[1]).toEqual(["select farm_v2_rewards.redeem_earth_pot_voucher($1,$2::uuid) as result",[actor,id]]);
  ready({...receipt,reward:{...receipt.reward,grade:"黃"}});
  expect((await send("earth")).status).toBe(500);
});
it("preserves the yellow conflict and the earth recovery receipt", async () => {
  query.mockResolvedValueOnce({rows:[{enabled:true}]}).mockRejectedValueOnce(new Error("WORKSHOP_RECOVERY_REQUIRED"));
  expect((await send("yellow")).status).toBe(409);
  ready({status:"recovery_required"});
  expect(await (await send("earth")).json()).toEqual({status:"recovery_required"});
});
