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
  it("only clears a permanent planting after a matching authenticated receipt",async()=>{
    const id="d1000000-0000-4000-8000-000000000010", other="d1000000-0000-4000-8000-000000000011";
    const fetchMock=vi.fn().mockResolvedValueOnce(Response.json(session))
      .mockResolvedValueOnce(Response.json({status:"committed",species:2,requestId:other}))
      .mockResolvedValueOnce(Response.json({status:"committed",species:2,requestId:id}));
    vi.stubGlobal("fetch",fetchMock);
    const api=createFarmV2Api({baseUrl:"https://example.test/api",launchToken:"token"});
    await expect(api.mountainPlant.commit(2,id)).rejects.toThrow("MOUNTAIN_PLANT_UNCONFIRMED");
    expect(api.mountainPlant.pending()).toEqual([{species:2,requestId:id}]);
    expect(await api.mountainPlant.commit(2,id)).toEqual({status:"committed",species:2,requestId:id});
    expect(api.mountainPlant.pending()).toEqual([]);
    for(const request of fetchMock.mock.calls.slice(1)){
      const options=request[1] as RequestInit;
      expect(String(request[0])).toBe("https://example.test/api/farm/v2/mountain/plant");
      expect(JSON.parse(String(options.body))).toEqual({species:2,requestId:id});
      expect(new Headers(options.headers).get("x-request-id")).toBe(id);
    }
  });
  it("uses the confirmed native workshop with the same request ID until delivery is known",async()=>{
    const id="d1000000-0000-4000-8000-000000000010",other="d1000000-0000-4000-8000-000000000011";
    const fetchMock=vi.fn().mockResolvedValueOnce(Response.json(session))
      .mockResolvedValueOnce(Response.json({merit:"0",mountains:[],plantEnabled:true,plantMode:"workshop"}))
      .mockResolvedValueOnce(Response.json({status:"committed",species:1,requestId:other}))
      .mockResolvedValueOnce(Response.json({status:"committed",species:1,requestId:id}));
    vi.stubGlobal("fetch",fetchMock);
    const api=createFarmV2Api({baseUrl:"https://example.test/api",launchToken:"token"});
    await api.readMountainState();
    await expect(api.mountainPlant.commit(1,id)).rejects.toThrow("MOUNTAIN_PLANT_UNCONFIRMED");
    expect(api.mountainPlant.pending()).toEqual([{species:1,requestId:id}]);
    await expect(api.mountainPlant.commit(1,id)).resolves.toMatchObject({requestId:id});
    for(const [url,options] of fetchMock.mock.calls.slice(2)){
      expect(String(url)).toBe("https://example.test/api/farm/v2/workshop");
      expect(new Headers(options.headers).get("x-request-id")).toBe(id);
      expect(JSON.parse(String(options.body))).toEqual({kind:"plantMountain",species:1});
    }
  });
  it("does not resubmit an unresolved prototype planting under a different authority",async()=>{
    const id="d1000000-0000-4000-8000-000000000010";
    const fetchMock=vi.fn().mockResolvedValueOnce(Response.json(session))
      .mockResolvedValueOnce(Response.json({status:"unconfirmed"}))
      .mockResolvedValueOnce(Response.json({merit:"0",mountains:[],plantEnabled:true,plantMode:"workshop"}));
    vi.stubGlobal("fetch",fetchMock);
    const api=createFarmV2Api({baseUrl:"https://example.test/api",launchToken:"token"});
    await expect(api.mountainPlant.commit(1,id)).rejects.toThrow("MOUNTAIN_PLANT_UNCONFIRMED");
    await api.readMountainState();
    expect(()=>api.mountainPlant.commit(1,id)).toThrow("MOUNTAIN_PRIOR_AUTHORITY_UNCONFIRMED");
    expect(fetchMock).toHaveBeenCalledTimes(3);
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

it("reuses the authenticated persisted terrace identifier after page reload, including the body/header pair",async()=>{
 const storage=new Map<string,string>();
 vi.stubGlobal("sessionStorage",{getItem:(key:string)=>storage.get(key)??null,setItem:(key:string,v:string)=>storage.set(key,v)});
 const replies=["unconfirmed","ok","ok"];
 const calls:{id:string|null;body:{requestId:string}}[]=[];
 vi.stubGlobal("fetch",async(url:unknown,init:RequestInit)=>{
  if(String(url).endsWith("/session"))return Response.json(session);
  calls.push({id:new Headers(init.headers).get("x-request-id"),body:JSON.parse(String(init.body))});
  return Response.json({status:replies.shift()});
 });
 const make=()=>createFarmV2Api({baseUrl:"https://example.test/api",launchToken:"token"}).terrace664Transport;
 const scope={teamId:"team-a",week:"2026-12-14",layer:5};
 await make().strike({requestId:"initial",scope,slot:4,auto:false});
 await make().strike({requestId:"after-reload",scope,slot:4,auto:false});
 await make().strike({requestId:"new",scope,slot:4,auto:false});
 expect(calls.map(({id,body})=>[id,body.requestId])).toEqual([["initial","initial"],["initial","initial"],["new","new"]]);
});
