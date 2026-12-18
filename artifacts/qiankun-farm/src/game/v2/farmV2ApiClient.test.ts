import { afterEach, describe, expect, it, vi } from "vitest";
import { createFarmV2Api, FarmV2ApiError } from "./farmV2ApiClient";

afterEach(() => vi.unstubAllGlobals());
const session = {
  userId: "user-1",
  sessionToken: "fvs1.session",
  reauthenticateUrl:
    "https://platform.test/api/apps/qiankun-futian/launch?farmV2=1",
};
function fetchWithSession(response: object) {
  return vi
    .fn()
    .mockResolvedValueOnce({ ok: true, json: async () => session })
    .mockResolvedValue(response);
}

describe("Farm V2 API contract", () => {
  it("reads mountain state through the authenticated GET without issuing a workshop mutation", async () => {
    const state = { merit: "0", mountains: [] };
    const fetchMock = fetchWithSession(Response.json(state));
    vi.stubGlobal("fetch", fetchMock);
    const api = createFarmV2Api({baseUrl:"https://example.test/api", launchToken:"token"});
    expect(await api.readMountainState()).toEqual(state);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[1][0])).toBe("https://example.test/api/farm/v2/mountain/state");
    const options = fetchMock.mock.calls[1][1] as RequestInit;
    expect(options.method).toBe("GET");
    expect(new Headers(options.headers).get("Authorization")).toBe("Bearer fvs1.session");
    expect(options.body).toBeUndefined();
  });
  it("reads activity and sends only the selected server milestone or inspection", async () => {
    const activity = {status:"ready",day:"2026-11-14",tasks:[],points:0,maximum:120,milestones:[]};
    const fetchMock = vi.fn().mockResolvedValueOnce(Response.json(session))
      .mockImplementation(async () => Response.json(activity));
    vi.stubGlobal("fetch", fetchMock);
    const api = createFarmV2Api({baseUrl:"https://example.test/api",launchToken:"token"});
    expect(await api.readDailyActivity()).toEqual(activity);
    await api.claimDailyActivity(30);
    await api.inspectDailyActivity("warehouse");
    expect(String(fetchMock.mock.calls[1][0])).toBe("https://example.test/api/farm/v2/activity");
    expect(JSON.parse(fetchMock.mock.calls[2][1].body)).toEqual({milestone:30});
    expect(JSON.parse(fetchMock.mock.calls[3][1].body)).toEqual({kind:"warehouse"});
  });
  it('waits for an authoritative state response taking 21 seconds without overlapping retries', async () => {
    vi.useFakeTimers();
    vi.spyOn(AbortSignal,'timeout').mockImplementation(ms=>{const c=new AbortController();setTimeout(()=>c.abort(new DOMException('timeout','TimeoutError')),ms);return c.signal;});
    let reads=0;
    vi.stubGlobal('fetch',async (_url:unknown,init?:RequestInit)=>{
      if(!reads++) return Response.json(session);
      return new Promise<Response>((resolve,reject)=>{const timer=setTimeout(()=>resolve(Response.json({player:{},lands:[]})),21000);init?.signal?.addEventListener('abort',()=>{clearTimeout(timer);reject(init.signal?.reason);});});
    });
    const result=createFarmV2Api({baseUrl:'https://example.test/api',launchToken:'token'}).readState().then(data=>({ok:true,data}),()=>({ok:false}));
    await vi.advanceTimersByTimeAsync(21001);
    expect(await result).toEqual({ok:true,data:{player:{},lands:[]}});
    expect(reads).toBe(2);
    vi.restoreAllMocks();vi.useRealTimers();
  });
  it("requires an authenticated platform launch token", () => {
    expect(() =>
      createFarmV2Api({ baseUrl: "https://example.test/api", launchToken: "" }),
    ).toThrow("FARM_V2_LAUNCH_TOKEN_REQUIRED");
  });

  it("rejects insecure remote API origins and credential-bearing base URLs", () => {
    expect(() =>
      createFarmV2Api({
        baseUrl: "http://example.test/api",
        launchToken: "token",
      }),
    ).toThrow("FARM_V2_SECURE_API_REQUIRED");
    expect(() =>
      createFarmV2Api({
        baseUrl: "https://user:password@example.test/api",
        launchToken: "token",
      }),
    ).toThrow("FARM_V2_INVALID_API_BASE");
    expect(() =>
      createFarmV2Api({
        baseUrl: "https://example.test/api?redirect=elsewhere",
        launchToken: "token",
      }),
    ).toThrow("FARM_V2_INVALID_API_BASE");
    expect(() =>
      createFarmV2Api({
        baseUrl: "https://example.test/api#fragment",
        launchToken: "token",
      }),
    ).toThrow("FARM_V2_INVALID_API_BASE");
    expect(() =>
      createFarmV2Api({
        baseUrl: "http://localhost:3000/api",
        launchToken: "token",
      }),
    ).not.toThrow();
  });

  it("does not follow redirects when sending the launch token", async () => {
    const fetchMock = fetchWithSession({ ok: true, json: async () => ({}) });
    vi.stubGlobal("fetch", fetchMock);
    await createFarmV2Api({
      baseUrl: "https://example.test/api",
      launchToken: "token",
    }).readState();
    expect(fetchMock.mock.calls[1][1]).toEqual(
      expect.objectContaining({
        redirect: "error",
        cache: "no-store",
      }),
    );
  });

  it("requests fresh paid requalification only when opted in and sends no amount", async () => {
    const fetchMock = fetchWithSession({ ok: true, json: async () => ({ player: {}, lands: [] }) });
    vi.stubGlobal("fetch", fetchMock);
    const api = createFarmV2Api({ baseUrl: "https://example.test/api/", launchToken: "token" });
    await api.readState({ refreshPaid: true });
    await api.readState();
    expect(fetchMock.mock.calls[1][0]).toBe("https://example.test/api/farm/v2/state?refreshPaid=1");
    expect(fetchMock.mock.calls[1][1].body).toBeUndefined();
    expect(fetchMock.mock.calls[2][0]).toBe("https://example.test/api/farm/v2/state");
  });

  it("reads authoritative state with bearer authentication and no cache", async () => {
    const fetchMock = fetchWithSession({
      ok: true,
      json: async () => ({ player: {}, lands: [] }),
    });
    vi.stubGlobal("fetch", fetchMock);
    const api = createFarmV2Api({
      baseUrl: "https://example.test/api/",
      launchToken: "token",
    });
    await api.readState();
    expect(fetchMock).toHaveBeenCalledWith(
      "https://example.test/api/farm/v2/state",
      expect.objectContaining({
        method: "GET",
        cache: "no-store",
        headers: expect.objectContaining({
          Authorization: "Bearer fvs1.session",
        }),
      }),
    );
    expect(fetchMock.mock.calls[1][1].headers["x-request-id"]).toBeUndefined();
  });

  it("sends a request ID and correct purchase and exchange quantities", async () => {
    const fetchMock = fetchWithSession({ ok: true, json: async () => ({}) });
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("crypto", { randomUUID: () => "request-1" });
    const api = createFarmV2Api({
      baseUrl: "https://example.test/api",
      launchToken: "token",
    });
    await api.purchaseSeeds(2, 3);
    await api.exchangeCrops(6, 6);
    expect(fetchMock.mock.calls[1][0]).toBe(
      "https://example.test/api/farm/v2/seeds/2/purchase?snapshot=1",
    );
    expect(fetchMock.mock.calls[1][1].body).toBe(JSON.stringify({ packs: 3 }));
    expect(fetchMock.mock.calls[2][0]).toBe(
      "https://example.test/api/farm/v2/crops/6/exchange?snapshot=1",
    );
    expect(fetchMock.mock.calls[2][1].body).toBe(
      JSON.stringify({ cropQuantity: 6 }),
    );
    for (const call of fetchMock.mock.calls.slice(1)) {
      expect(call[1].headers["x-request-id"]).toBe("request-1");
    }
  });

  it("does not turn server rejections into successful mutations", async () => {
    vi.stubGlobal(
      "fetch",
      fetchWithSession({
        ok: false,
        status: 403,
        json: async () => ({ error: "LAND_NOT_ACCESSIBLE" }),
      }),
    );
    vi.stubGlobal("crypto", { randomUUID: () => "request-2" });
    const api = createFarmV2Api({
      baseUrl: "https://example.test/api",
      launchToken: "token",
    });
    await expect(api.sow(4)).rejects.toMatchObject({
      name: "FarmV2ApiError",
      status: 403,
      code: "LAND_NOT_ACCESSIBLE",
    } satisfies Partial<FarmV2ApiError>);
  });
  it("bootstraps once and retries an interrupted mutation with the identical request ID", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, json: async () => session })
      .mockRejectedValueOnce(new TypeError("connection reset"))
      .mockResolvedValue({ ok: true, json: async () => ({}) });
    vi.stubGlobal("fetch", fetchMock);
    const api = createFarmV2Api({
      baseUrl: "https://example.test/api",
      launchToken: "token",
    });
    await api.purchaseSeeds(1, 2);
    await api.readState();
    expect(fetchMock.mock.calls[0][0]).toBe(
      "https://example.test/api/farm/v2/session",
    );
    expect(fetchMock.mock.calls[1][1].headers["x-request-id"]).toBe(
      fetchMock.mock.calls[2][1].headers["x-request-id"],
    );
    expect(
      fetchMock.mock.calls.filter((call) => call[0].endsWith("/session")),
    ).toHaveLength(1);
  });
  it("revoked sessions require platform login and never fall back to the launch token", async () => {
    const fetchMock = fetchWithSession({
      ok: false,
      status: 401,
      json: async () => ({ error: "INVALID_LAUNCH_IDENTITY" }),
    });
    vi.stubGlobal("fetch", fetchMock);
    const api = createFarmV2Api({
      baseUrl: "https://example.test/api",
      launchToken: "token",
    });
    await expect(api.readState()).rejects.toBeInstanceOf(FarmV2ApiError);
    expect(api.getReauthenticationUrl()).toBe(session.reauthenticateUrl);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each([
    "INSUFFICIENT_FUNDS",
    "CONCURRENT_WALLET_OPERATION",
    "DUPLICATE_IDEMPOTENCY_KEY",
  ])(
    "retains the original request ID after an unresolved wallet conflict: %s",
    async (code) => {
      let count = 0;
      vi.stubGlobal("crypto", { randomUUID: () => `conflict-${++count}` });
      const transport = vi
        .fn()
        .mockResolvedValueOnce({ ok: true, json: async () => session })
        .mockResolvedValueOnce({
          ok: false,
          status: 409,
          json: async () => ({ error: code }),
        })
        .mockResolvedValue({ ok: true, json: async () => ({}) });
      vi.stubGlobal("fetch", transport);
      const api = createFarmV2Api({
        baseUrl: "https://example.test/api",
        launchToken: "launch",
      });
      await expect(api.exchangeCrops(6, 6)).rejects.toMatchObject({ code });
      await api.exchangeCrops(6, 6);
      expect(transport.mock.calls[2][1].headers["x-request-id"]).toBe(
        transport.mock.calls[1][1].headers["x-request-id"],
      );
    },
  );

  it.each(["MISSION_NOT_COMPLETE", "MISSION_ALREADY_CLAIMED"])(
    "removes a definitively rejected mission from retryable requests: %s",
    async (code) => {
      vi.stubGlobal("fetch", fetchWithSession({
        ok: false,
        status: 409,
        json: async () => ({ error: code }),
      }));
      const api = createFarmV2Api({
        baseUrl: "https://example.test/api",
        launchToken: "token",
      });
      await expect(api.workshop({ kind: "claimMission", missionId: "MISSION_D01" }))
        .rejects.toMatchObject({ code });
      expect(api.pendingWorkshop()).toEqual([]);
    },
  );

  it("retains only non-secret pending request IDs across a platform re-login", async () => {
    const values = new Map<string, string>();
    vi.stubGlobal("sessionStorage", {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
    });
    let count = 0;
    vi.stubGlobal("crypto", { randomUUID: () => `request-${++count}` });
    const first = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, json: async () => session })
      .mockRejectedValue(new TypeError("lost response"));
    vi.stubGlobal("fetch", first);
    await expect(
      createFarmV2Api({
        baseUrl: "https://example.test/api",
        launchToken: "launch-1",
      }).purchaseSeeds(1, 2),
    ).rejects.toThrow("lost response");
    const next = fetchWithSession({ ok: true, json: async () => ({}) });
    vi.stubGlobal("fetch", next);
    await createFarmV2Api({
      baseUrl: "https://example.test/api",
      launchToken: "launch-2",
    }).purchaseSeeds(1, 2);
    expect(next.mock.calls[1][1].headers["x-request-id"]).toBe(
      first.mock.calls[1][1].headers["x-request-id"],
    );
    expect([...values.values()].join("")).not.toContain("launch-");
    expect([...values.values()].join("")).not.toContain("fvs1.");
  });
  it("keeps a legacy pending purchase ID when requesting a snapshot response", async () => {
    const operation = JSON.stringify(["farm/v2/seeds/1/purchase", { packs: 1 }]);
    vi.stubGlobal("sessionStorage", {
      getItem: () => JSON.stringify({ [operation]: "legacy-purchase-id" }),
      setItem: () => {},
    });
    const fetchMock = fetchWithSession({ ok: true, json: async () => ({}) });
    vi.stubGlobal("fetch", fetchMock);
    await createFarmV2Api({ baseUrl: "https://example.test/api", launchToken: "token" }).purchaseSeeds(1, 1);
    expect(fetchMock.mock.calls[1][1].headers["x-request-id"]).toBe("legacy-purchase-id");
    expect(fetchMock.mock.calls[1][0]).toContain("?snapshot=1");
  });
});

it("friend lost response keeps the original target/body/key for explicit recovery", async () => {
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce({ ok: true, json: async () => session })
    .mockRejectedValueOnce(new TypeError("lost"))
    .mockRejectedValueOnce(new TypeError("lost"));
  vi.stubGlobal("fetch", fetchMock);
  const api = createFarmV2Api({
    baseUrl: "https://example.test/api",
    launchToken: "token",
  });
  await expect(api.friendAction("target", "ASSIST", 2)).rejects.toThrow("lost");
  expect(api.pendingFriends()).toEqual([
    { targetId: "target", kind: "ASSIST", landId: 2 },
  ]);
  const keys = fetchMock.mock.calls
    .slice(1)
    .map((c) => (c[1].headers as Record<string, string>)["x-request-id"]);
  fetchMock.mockResolvedValue({
    ok: true,
    json: async () => ({ successful: true }),
  });
  await api.friendAction("target", "ASSIST", 2);
  expect(
    (fetchMock.mock.calls.at(-1)![1].headers as Record<string, string>)[
      "x-request-id"
    ],
  ).toBe(keys[0]);
  expect(new Set(keys).size).toBe(1);
  expect(api.pendingFriends()).toEqual([]);
});




it("retains the server's structured coin shortfall without treating the purchase as successful", async () => {
  vi.stubGlobal("fetch", fetchWithSession(Response.json({
    error: "FARM_COIN_INSUFFICIENT",
    details: { cost: 88, available: 8 },
  }, { status: 409 })));
  const api = createFarmV2Api({baseUrl:"https://example.test/api",launchToken:"test-only"});
  await expect(api.purchaseSeeds(2,1)).rejects.toMatchObject({
    status:409, code:"FARM_COIN_INSUFFICIENT", details:{cost:88,available:8},
  });
});

it("keeps a pre-correction Mystic request ID and accepts the unmodified prior receipt", async () => {
  const oldOperation = JSON.stringify(["farm/v2/consumables/mystic-pot", {potId:"pot-original"}]);
  vi.stubGlobal("sessionStorage",{getItem:()=>JSON.stringify({[oldOperation]:"old-mystic-id"}),setItem:vi.fn()});
  const receipt={successful:true,potId:"pot-original",species:4};
  const fetchMock=fetchWithSession(Response.json(receipt));
  vi.stubGlobal("fetch",fetchMock);
  const api=createFarmV2Api({baseUrl:"https://example.test/api",launchToken:"token"});
  expect(await api.upgradePlanterPot("mystic_upgrade","pot-original")).toEqual(receipt);
  expect(String(fetchMock.mock.calls[1][0])).toContain("/farm/v2/consumables/planter-upgrade");
  expect(fetchMock.mock.calls[1][1].headers["x-request-id"]).toBe("old-mystic-id");
  expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({itemId:"mystic_upgrade",potId:"pot-original"});
});

it("retains the request ID after an invalid acknowledgement rather than risk a second debit", async () => {
  const itemId="earth_upgrade",potId="pot-earth";
  const fetchMock=vi.fn().mockResolvedValueOnce(Response.json(session))
    .mockResolvedValueOnce(Response.json({successful:true,potId,species:6,itemId,fromGrade:"地",toGrade:"神"}))
    .mockResolvedValueOnce(Response.json({successful:true,potId,species:6,itemId,fromGrade:"地",toGrade:"天"}));
  vi.stubGlobal("fetch",fetchMock);
  const api=createFarmV2Api({baseUrl:"https://example.test/api",launchToken:"token"});
  await expect(api.upgradePlanterPot(itemId,potId)).rejects.toThrow("FARM_PLANTER_RECEIPT_INVALID");
  expect((await api.upgradePlanterPot(itemId,potId)).toGrade).toBe("天");
  expect(fetchMock.mock.calls[1][1].headers["x-request-id"]).toBe(fetchMock.mock.calls[2][1].headers["x-request-id"]);
});

it("reuses the exact Terrace and chest request IDs after an unconfirmed response and client restart", async()=>{
  const saved=new Map<string,string>();
  vi.stubGlobal("sessionStorage",{getItem:(key:string)=>saved.get(key)??null,setItem:(key:string,value:string)=>saved.set(key,value)});
  const sent:{path:string; header:string|null; body:Record<string,unknown>}[]=[];
  vi.stubGlobal("fetch",vi.fn(async (url:unknown,init:RequestInit)=>{
    const path=new URL(String(url)).pathname;
    if(path.endsWith("/session"))return Response.json(session);
    sent.push({path,header:new Headers(init.headers).get("x-request-id"),body:JSON.parse(String(init.body))});
    if(path.endsWith("/tap"))return Response.json({status:sent.length===1?"unconfirmed":"daily_limit"});
    return sent.filter(record=>record.path.endsWith("/chests")).length===1
      ? Response.json({status:"unconfirmed"}) : Response.json({status:"opened",items:[],totals:{}});
  }));
  const scope={teamId:"00000000-0000-4000-8000-000000000123",week:"2026-12-14",layer:1};
  const api=()=>createFarmV2Api({baseUrl:"https://example.test/api",launchToken:"token"});
  const first="00000000-0000-4000-8000-000000000111";
  const second="00000000-0000-4000-8000-000000000222";
  await api().terrace664Transport.strike({requestId:first,scope,slot:0,auto:false});
  await api().terrace664Transport.strike({requestId:second,scope,slot:0,auto:false});
  await api().terraceChestTransport.open({id:first,tier:"F",mode:"one"});
  await api().terraceChestTransport.open({id:second,tier:"F",mode:"one"});
  expect(sent.map(record=>record.header)).toEqual([first,first,first,first]);
  expect(sent.map(record=>record.body.requestId??record.body.id)).toEqual([first,first,first,first]);
});

it("allows only attested canonical Mountain planting and retains unconfirmed receipt ID", async () => {
 const id="12345678-1234-4234-8234-123456789abc";
 const fetchMock=vi.fn()
  .mockResolvedValueOnce(Response.json(session))
  .mockResolvedValueOnce(Response.json({plantEnabled:true,plantMode:"prototype"}))
  .mockResolvedValueOnce(Response.json({plantEnabled:true,plantMode:"workshop"}))
  .mockResolvedValueOnce(Response.json({status:"committed",kind:"plantMountain",species:2,requestId:"wrong"}))
  .mockResolvedValueOnce(Response.json({status:"committed",kind:"plantMountain",species:2,requestId:id}));
 vi.stubGlobal("fetch",fetchMock);
 const api=createFarmV2Api({baseUrl:"https://example.test/api",launchToken:"token"});
 expect(()=>api.mountainPlant.commit(2,id)).toThrow("MOUNTAIN_PLANT_CLOSED");
 await api.readMountainState();
 expect(()=>api.mountainPlant.commit(2,id)).toThrow("MOUNTAIN_PLANT_CLOSED");
 await api.readMountainState();
 await expect(api.mountainPlant.commit(2,id)).rejects.toThrow("MOUNTAIN_PLANT_UNCONFIRMED");
 expect(api.mountainPlant.pending()).toEqual([{species:2,requestId:id}]);
 await expect(api.mountainPlant.commit(2,id)).resolves.toMatchObject({requestId:id});
 expect(api.mountainPlant.pending()).toEqual([]);
 for(const [url,request] of fetchMock.mock.calls.slice(3)){
  expect(url).toBe("https://example.test/api/farm/v2/workshop");
  expect(JSON.parse(request.body)).toEqual({kind:"plantMountain",species:2});
  expect(new Headers(request.headers).get("x-request-id")).toBe(id);
 }
});
