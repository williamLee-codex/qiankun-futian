// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createFarmV2Api } from "./farmV2ApiClient";

afterEach(() => {
  vi.unstubAllGlobals();
  // jsdom keeps sessionStorage for the whole file; each case starts empty.
  sessionStorage.clear();
});

const signIn = () => Response.json({
  userId: "account-1", sessionToken: "fvs1.test",
  reauthenticateUrl: "https://farm.example/api/apps/qiankun-futian/launch",
});
const view = {
  balance: { zhuguo: 100, putiguo: 50, zaohuaguo: 5 },
  catalog: Array.from({ length: 24 }, (_, index) => ({
    ordinal: index + 1, sku: `sku-${index + 1}`, grade: "凡藏", label: `商品${index + 1}`,
    zhu: 1, bodhi: 0, creation: 0, stockPeriod: "week", stockCap: 5, piece: null,
    periodKey: "W2026-12-14", soldInPeriod: 0, remaining: 5,
  })),
};
const snapshot = { status: "ok", slots: [null, null, null], owned: ["01"], pieces: ["01", "02", "03", "04", "05", "06"] };

it("keeps one id for a fruit order across the automatic retry and the journal", async () => {
  const fetcher = vi.fn()
    .mockResolvedValueOnce(signIn())
    .mockResolvedValueOnce(Response.json(view))
    .mockRejectedValue(new TypeError("network down"));
  vi.stubGlobal("fetch", fetcher);
  const api = createFarmV2Api({ baseUrl: "https://farm.example/api", launchToken: "launch" });
  await api.terraceFruitShopTransport.read();
  await expect(api.terraceFruitShopTransport.order("sku-1", 2)).rejects.toThrow("network down");

  const posts = fetcher.mock.calls.slice(2);
  expect(posts).toHaveLength(2);
  const bodies = posts.map(call => JSON.parse(call[1].body as string) as { requestId: string });
  expect(bodies[0].requestId).toBe(bodies[1].requestId);
  expect(posts[0][1].headers["x-request-id"]).toBe(bodies[0].requestId);
  expect(posts[1][1].headers["x-request-id"]).toBe(bodies[0].requestId);
  expect(api.terraceFruitShopTransport.pending!()).toEqual([
    { sku: "sku-1", quantity: 2, requestId: bodies[0].requestId },
  ]);
});

it("replays a pending fruit order with the same id and clears it on the receipt", async () => {
  const receipt = {
    status: "ordered", sku: "sku-1", label: "商品1", grade: "凡藏", quantity: 2,
    periodKey: "W2026-12-14", cost: { zhu: 2, bodhi: 0, creation: 0 },
    balance: { zhuguo: 98, putiguo: 50, zaohuaguo: 5 }, piece: null,
    requestId: "00000000-0000-4000-8000-0000000000aa",
  };
  const fetcher = vi.fn()
    .mockResolvedValueOnce(signIn())
    .mockResolvedValueOnce(Response.json(view))
    .mockRejectedValueOnce(new TypeError("network down"))
    .mockRejectedValueOnce(new TypeError("network down"))
    .mockResolvedValueOnce(Response.json(receipt));
  vi.stubGlobal("fetch", fetcher);
  const api = createFarmV2Api({ baseUrl: "https://farm.example/api", launchToken: "launch" });
  await api.terraceFruitShopTransport.read();
  await expect(api.terraceFruitShopTransport.order("sku-1", 2, receipt.requestId)).rejects.toThrow("network down");
  const [pending] = api.terraceFruitShopTransport.pending!();

  await api.terraceFruitShopTransport.order(pending.sku, pending.quantity, pending.requestId);
  const last = fetcher.mock.calls.at(-1)!;
  expect(JSON.parse(last[1].body as string)).toEqual({ sku: "sku-1", quantity: 2, requestId: pending.requestId });
  expect(api.terraceFruitShopTransport.pending!()).toEqual([]);
});

it("drops the journal entry on a definite 4xx refusal", async () => {
  const fetcher = vi.fn()
    .mockResolvedValueOnce(signIn())
    .mockResolvedValueOnce(Response.json(view))
    .mockResolvedValue(Response.json({ error: "FARM_FRUIT_STOCK_EXHAUSTED" }, { status: 409 }));
  vi.stubGlobal("fetch", fetcher);
  const api = createFarmV2Api({ baseUrl: "https://farm.example/api", launchToken: "launch" });
  await api.terraceFruitShopTransport.read();
  await expect(api.terraceFruitShopTransport.order("sku-1", 2)).rejects.toMatchObject({ code: "FARM_FRUIT_STOCK_EXHAUSTED" });
  expect(api.terraceFruitShopTransport.pending!()).toEqual([]);
});

it("journals a treasure edit under the id the server dedupes on", async () => {
  const fetcher = vi.fn()
    .mockResolvedValueOnce(signIn())
    .mockResolvedValueOnce(Response.json(snapshot))
    .mockRejectedValue(new TypeError("network down"));
  vi.stubGlobal("fetch", fetcher);
  const api = createFarmV2Api({ baseUrl: "https://farm.example/api", launchToken: "launch" });
  await api.terraceTreasureTransport.read();
  await expect(api.terraceTreasureTransport.edit(2, "01")).rejects.toThrow("network down");
  const [pending] = api.terraceTreasureTransport.pending!();
  expect(pending).toMatchObject({ slot: 2, piece: "01" });
  const posts = fetcher.mock.calls.slice(2);
  expect(posts.every(call => call[1].headers["x-request-id"] === pending.requestId)).toBe(true);
  expect(JSON.parse(posts[0][1].body as string)).toMatchObject({ slot: 2, piece: "01", requestId: pending.requestId });
});

it("journals a chest command so a reload can replay it", async () => {
  const command = { tier: "X", mode: "all", id: "51000000-0000-4000-8000-000000000077" } as const;
  const fetcher = vi.fn()
    .mockResolvedValueOnce(signIn())
    .mockResolvedValueOnce(Response.json({ status: "ok", sealed: { F: 0, L: 0, X: 3 } }))
    .mockRejectedValue(new TypeError("network down"));
  vi.stubGlobal("fetch", fetcher);
  const api = createFarmV2Api({ baseUrl: "https://farm.example/api", launchToken: "launch" });
  await api.terraceChestTransport.read();
  await expect(api.terraceChestTransport.open(command)).rejects.toThrow("network down");
  expect(api.terraceChestTransport.pending!()).toEqual([command]);
});

it("restores a pending order after a reload so the retry keeps the same id", async () => {
  const receipt = {
    status: "ordered", sku: "sku-1", label: "商品1", grade: "凡藏", quantity: 1,
    periodKey: "W2026-12-14", cost: { zhu: 1, bodhi: 0, creation: 0 },
    balance: { zhuguo: 99, putiguo: 50, zaohuaguo: 5 }, piece: null,
    requestId: "00000000-0000-4000-8000-0000000000bb",
  };
  const first = vi.fn()
    .mockResolvedValueOnce(signIn())
    .mockResolvedValueOnce(Response.json(view))
    .mockRejectedValue(new TypeError("network down"));
  vi.stubGlobal("fetch", first);
  const before = createFarmV2Api({ baseUrl: "https://farm.example/api", launchToken: "launch" });
  await before.terraceFruitShopTransport.read();
  await expect(before.terraceFruitShopTransport.order("sku-1", 1)).rejects.toThrow("network down");
  const [kept] = before.terraceFruitShopTransport.pending!();

  // A reload builds a new client; the journal in sessionStorage must survive it.
  const second = vi.fn()
    .mockResolvedValueOnce(signIn())
    .mockResolvedValueOnce(Response.json(view))
    .mockResolvedValueOnce(Response.json({ ...receipt, requestId: kept.requestId }));
  vi.stubGlobal("fetch", second);
  const after = createFarmV2Api({ baseUrl: "https://farm.example/api", launchToken: "launch" });
  await after.terraceFruitShopTransport.read();
  expect(after.terraceFruitShopTransport.pending!()).toEqual([kept]);
  await after.terraceFruitShopTransport.order(kept.sku, kept.quantity, kept.requestId);
  expect(JSON.parse(second.mock.calls.at(-1)![1].body as string)).toEqual(
    { sku: "sku-1", quantity: 1, requestId: kept.requestId });
  expect(after.terraceFruitShopTransport.pending!()).toEqual([]);
});

const originalId = "52000000-0000-4000-8000-000000000077";
const otherId = "52000000-0000-4000-8000-000000000078";
const fruitReceipt = {
  status:"ordered", sku:"sku-1", label:"Item 1", grade:"F", quantity:2, periodKey:"W2026-12-14",
  cost:{zhu:2,bodhi:0,creation:0}, balance:{zhuguo:98,putiguo:50,zaohuaguo:5},
  piece:null, requestId:originalId,
};
const treasureReceipt = {...snapshot, slots:[null,"01",null]};
const chestReceipt = {status:"opened",items:[{chest_id:otherId,reward:"T01",amount:1}],totals:{T01:1}};
type Api = ReturnType<typeof createFarmV2Api>;
const cases: Array<{
  name:string; invalid:unknown; valid:unknown;
  read:(api:Api)=>Promise<unknown>; write:(api:Api)=>Promise<unknown>; pending:(api:Api)=>unknown[];
}> = [
  ...[
    {name:"fruit missing cost", invalid:{...fruitReceipt,cost:null}},
    {name:"fruit different SKU", invalid:{...fruitReceipt,sku:"sku-2"}},
    {name:"fruit different quantity", invalid:{...fruitReceipt,quantity:3}},
    {name:"fruit different request ID", invalid:{...fruitReceipt,requestId:otherId}},
  ].map(value=>({...value,valid:fruitReceipt,
    read:(api:Api)=>api.terraceFruitShopTransport.read(),
    write:(api:Api)=>api.terraceFruitShopTransport.order("sku-1",2,originalId),
    pending:(api:Api)=>api.terraceFruitShopTransport.pending!()})),
  {
    name:"fruit correct lifetime SKU but wrong collectible", invalid:{...fruitReceipt,sku:"amethyst-tree",quantity:1,piece:"02"},
    valid:{...fruitReceipt,sku:"amethyst-tree",quantity:1,piece:"01"},
    read:(api:Api)=>api.terraceFruitShopTransport.read(),
    write:(api:Api)=>api.terraceFruitShopTransport.order("amethyst-tree",1,originalId),
    pending:(api:Api)=>api.terraceFruitShopTransport.pending!(),
  },
  ...[
    {name:"treasure malformed slots", invalid:{...treasureReceipt,slots:[]}},
    {name:"treasure different piece", invalid:snapshot},
    {name:"treasure different echoed ID", invalid:{...treasureReceipt,requestId:otherId}},
  ].map(value=>({...value,valid:treasureReceipt,
    read:(api:Api)=>api.terraceTreasureTransport.read(),
    write:(api:Api)=>api.terraceTreasureTransport.edit(2,"01",originalId),
    pending:(api:Api)=>api.terraceTreasureTransport.pending!()})),
  ...[
    {name:"chest malformed reward", invalid:{...chestReceipt,items:[{}]}},
    {name:"chest inconsistent totals", invalid:{...chestReceipt,totals:{T01:2}}},
    {name:"chest different echoed ID", invalid:{...chestReceipt,id:otherId}},
  ].map(value=>({...value,valid:chestReceipt,
    read:(api:Api)=>api.terraceChestTransport.read(),
    write:(api:Api)=>api.terraceChestTransport.open({tier:"X",mode:"one",id:originalId}),
    pending:(api:Api)=>api.terraceChestTransport.pending!()})),
];
for(const test of cases) {
  it(`retains the original journal through reload on a 2xx with ${test.name}`,async()=>{
    const makeApi = () => createFarmV2Api({baseUrl:"https://farm.example/api",launchToken:"launch"});
    const reading = test.name.startsWith("fruit") ? view :
      test.name.startsWith("treasure") ? snapshot : {status:"ok",sealed:{F:0,L:0,X:1}};
    const first=vi.fn().mockResolvedValueOnce(signIn()).mockResolvedValueOnce(Response.json(reading))
      .mockResolvedValueOnce(Response.json(test.invalid));
    vi.stubGlobal("fetch",first);
    const before=makeApi();
    await test.read(before);
    await expect(test.write(before)).rejects.toThrow(/RESPONSE_INVALID|RECEIPT_INVALID/);
    expect(test.pending(before)).toHaveLength(1);
    const second=vi.fn().mockResolvedValueOnce(signIn()).mockResolvedValueOnce(Response.json(reading))
      .mockResolvedValueOnce(Response.json(test.valid));
    vi.stubGlobal("fetch",second);
    const after=makeApi();
    await test.read(after);
    expect(test.pending(after)).toEqual(test.pending(before));
    await test.write(after);
    expect(first.mock.calls[2][1].headers["x-request-id"]).toBe(originalId);
    expect(second.mock.calls[2][1].headers["x-request-id"]).toBe(originalId);
    expect(second.mock.calls[2][1].body).toEqual(first.mock.calls[2][1].body);
    expect(test.pending(after)).toEqual([]);
  });
}

// The create form uses the real Farm request decoder and journal, not a fake
// transport: authoritative 409 reasons are terminal pre-write, a bad 200 is not.
describe("ordinary Terrace create browser contract", () => {
  const pending = { requestId: "terrace-create-1", name: "雲海好友", badge: 7 };
  const success = { status: "created", teamId: "10000000-0000-4000-8000-000000000002", week: "2026-12-21", charged: 88 };
  it("reports a definite server name refusal and allows a corrected intent", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(signIn())
      .mockResolvedValueOnce(Response.json({ error: "FARM_TERRACE_TEAM_CREATE_NOT_AVAILABLE", status: "name_taken" }, { status: 409 }))
      .mockResolvedValueOnce(Response.json(success));
    vi.stubGlobal("fetch", fetcher);
    const api = createFarmV2Api({ baseUrl: "https://farm.example/api", launchToken: "launch" });
    await expect(api.terrace664Transport.createTeam!(pending)).resolves.toEqual({ status: "name_taken" });
    await expect(api.terrace664Transport.createTeam!({ ...pending, requestId: "terrace-create-2", name: "雲海新隊" })).resolves.toEqual(success);
    expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual({ name: pending.name, badge: 7 });
    expect(fetcher.mock.calls[2][1].headers["x-request-id"]).toBe("terrace-create-2");
  });
  it("keeps the original charge request after an unclear 200, and does not send a changed intent", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(signIn())
      .mockResolvedValueOnce(Response.json({ ...success, charged: 87 }))
      .mockResolvedValueOnce(Response.json(success));
    vi.stubGlobal("fetch", fetcher);
    const api = createFarmV2Api({ baseUrl: "https://farm.example/api", launchToken: "launch" });
    await expect(api.terrace664Transport.createTeam!(pending)).resolves.toMatchObject({ charged: 87 });
    await expect(api.terrace664Transport.createTeam!({ ...pending, requestId: "terrace-create-2", badge: 8 })).rejects.toMatchObject({ code: "FARM_TERRACE_CREATE_PENDING_INTENT" });
    expect(fetcher).toHaveBeenCalledTimes(2);
    await expect(api.terrace664Transport.createTeam!({ ...pending, requestId: "terrace-create-3" })).resolves.toEqual(success);
    expect(fetcher.mock.calls[2][1].headers["x-request-id"]).toBe(pending.requestId);
    expect(JSON.parse(fetcher.mock.calls[2][1].body)).toEqual({ name: pending.name, badge: 7 });
  });
});

it("restores the exact ordinary team intent and request id after a new Farm client", async () => {
  const prior = { requestId: "terrace-create-persisted", name: "青禾驗收隊", badge: 7 };
  const endpoint = "https://farm.example/api";
  const offline = vi.fn().mockResolvedValueOnce(signIn())
    .mockRejectedValue(new TypeError("network disconnected"));
  vi.stubGlobal("fetch", offline);
  const first = createFarmV2Api({ baseUrl: endpoint, launchToken: "launch" });
  await expect(first.terrace664Transport.createTeam!(prior)).rejects.toThrow("network disconnected");
  expect(offline.mock.calls.slice(1).map(([, options]) => options.headers["x-request-id"])).toEqual([prior.requestId, prior.requestId]);
  const online = vi.fn().mockResolvedValueOnce(signIn()).mockResolvedValueOnce(Response.json({}))
    .mockResolvedValueOnce(Response.json({ error: "FARM_TERRACE_TEAM_CREATE_NOT_AVAILABLE", status: "already_created" }, { status: 409 }));
  vi.stubGlobal("fetch", online);
  const next = createFarmV2Api({ baseUrl: endpoint, launchToken: "launch" });
  await next.terrace664Transport.read();
  const recovered = next.terrace664Transport.pendingTeamCreate!();
  expect(recovered).toEqual(prior);
  await expect(next.terrace664Transport.createTeam!({ ...recovered!, requestId: "discard-this-id" })).resolves.toEqual({ status: "already_created" });
  expect(online.mock.calls.at(-1)![1].headers["x-request-id"]).toBe(prior.requestId);
  expect(JSON.parse(online.mock.calls.at(-1)![1].body)).toEqual({ name: prior.name, badge: prior.badge });
  expect(next.terrace664Transport.pendingTeamCreate!()).toBeUndefined();
});
