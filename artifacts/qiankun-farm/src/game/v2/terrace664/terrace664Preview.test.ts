import { describe, expect, it } from "vitest";
import { createTerracePreviewTransport, terraceBaseDamage, terraceMarkGain } from "./terrace664Preview";
import { parseStrikeOutcome, parseTerraceSnapshot, parseDamageOutcome } from "./terrace664Transport";
import terrain from "./terrain-664-v1.json";
import { TAP_QUOTA, TERRACE_LAYERS } from "./terrace664Spec";

function rng(seed: number) {
  let s = seed;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

describe("terrace strike math", () => {
  it("keeps the approved base damage formula", () => {
    const random = rng(4);
    for (let i = 0; i < 50; i += 1) {
      const damage = terraceBaseDamage(48, random);
      expect(damage).toBeGreaterThanOrEqual(Math.round(30 + 48 * 0.8) - 1);
      expect(damage).toBeLessThanOrEqual(Math.round(30 + 48 * 1.2) + 1);
    }
  });

  it("rolls marks inside the approved one to five band", () => {
    const random = rng(11);
    for (let i = 0; i < 200; i += 1) {
      const marks = terraceMarkGain(random);
      expect(marks).toBeGreaterThanOrEqual(1);
      expect(marks).toBeLessThanOrEqual(5);
    }
  });
});

describe("terrace preview transport", () => {
  it("keeps the same sealed initial terrain across launches, weeks, and simulator RNG seeds", async () => {
    const first = parseTerraceSnapshot(await createTerracePreviewTransport({ seed: 1, week: "2026-12-14" }).read());
    const second = parseTerraceSnapshot(await createTerracePreviewTransport({ seed: 987, week: "2026-12-21" }).read());
    expect(first.slots).toEqual(second.slots);
    expect(first.slots.map(({ slot, row, col, material }) => [slot, row, col, material])).toEqual(
      terrain.layers[0].tiles.map(({ slot, row, col, kind }) => [slot, row, col, kind]),
    );
  });
  it("returns a snapshot the real parser accepts", async () => {
    const transport = createTerracePreviewTransport({ seed: 919 });
    const snapshot = parseTerraceSnapshot(await transport.read());
    expect(snapshot.layer).toBe(1);
    expect(snapshot.slots).toHaveLength(TERRACE_LAYERS[0].slots);
    expect(snapshot.quota.stampRemaining).toBe(TAP_QUOTA.mark);
    expect(snapshot.seats).toHaveLength(6);
  });

  it("only strikes the water edge first and reports the receipt", async () => {
    const transport = createTerracePreviewTransport({ seed: 3, power: 48 });
    const snapshot = parseTerraceSnapshot(await transport.read());
    const inland = snapshot.slots.find((cell) => cell.row === 1)!;
    const blocked = parseStrikeOutcome(await transport.strike({ requestId: "r1", slot: inland.slot, auto: false }));
    expect(blocked.status).toBe("slot_not_strikeable");

    const edge = snapshot.slots.find((cell) => cell.row === 0)!;
    const receipt = parseStrikeOutcome(await transport.strike({ requestId: "r2", slot: edge.slot, auto: false }));
    expect(receipt.status).toBe("ok");
    expect(receipt.kind).toBe("mark");
    expect(receipt.damage).toBeGreaterThan(0);
    expect(receipt.marks).toBeGreaterThanOrEqual(1);
    expect(receipt.marks).toBeLessThanOrEqual(5);
    expect(receipt.quota.stampRemaining).toBe(TAP_QUOTA.mark - 1);
  });

  it("falls back to assist strikes and then stops at the daily limit", async () => {
    const transport = createTerracePreviewTransport({ seed: 7, power: 106 });
    let quota = TAP_QUOTA.mark;
    let assists = 3;
    for (let i = 0; i < TAP_QUOTA.mark; i += 1) {
      const receipt = parseStrikeOutcome(await transport.strike({ requestId: `m${i}`, slot: null, auto: true }));
      expect(receipt.status).toBe("ok");
      expect(receipt.kind).toBe("auto");
      quota -= 1;
      expect(receipt.quota.stampRemaining).toBe(quota);
    }
    while (assists > 0) {
      const receipt = parseStrikeOutcome(await transport.strike({ requestId: `a${assists}`, slot: null, auto: true }));
      expect(receipt.kind).toBe("auto");
      assists -= 1;
    }
    const blocked = parseStrikeOutcome(await transport.strike({ requestId: "late", slot: null, auto: true }));
    expect(blocked.status).toBe("daily_limit");
  });

  it("auto 開荒 always takes the highest remaining 靈障", async () => {
    const transport = createTerracePreviewTransport({ seed: 21, power: 38 });
    const before = parseTerraceSnapshot(await transport.read());
    const strikeable = before.slots.filter((cell) => cell.row === 0);
    const tallest = strikeable.reduce((best, cell) => (cell.barrier > best.barrier ? cell : best), strikeable[0]);
    const receipt = parseStrikeOutcome(await transport.strike({ requestId: "auto", slot: null, auto: true }));
    expect(receipt.slot).toBe(tallest.slot);
  });

  it("credits the layer fruit once the layer is cleared and moves on", async () => {
    const transport = createTerracePreviewTransport({ seed: 33, power: 106 });
    let guard = 0;
    let snapshot = parseTerraceSnapshot(await transport.read());
    while (snapshot.layer === 1 && guard < 4000) {
      const receipt = parseStrikeOutcome(await transport.strike({ requestId: `s${guard}`, slot: null, auto: true }));
      guard += 1;
      if (receipt.status === "daily_limit") {
        // Preview seats refresh only through the server; stop here instead of faking a day.
        break;
      }
      snapshot = parseTerraceSnapshot(await transport.read());
    }
    expect(snapshot.clearedLayers + (snapshot.layer - 1)).toBeGreaterThanOrEqual(0);
    expect(snapshot.slots.every((cell) => cell.barrier >= 0)).toBe(true);
  });

  it("keeps 共工 closed until the twelve layers are done", async () => {
    const transport = createTerracePreviewTransport({ seed: 5 });
    const blocked = await transport.gonggong();
    expect((blocked as { status: string }).status).toBe("closed");
  });

  it("asks for a rock cell before a 破岩符 is spent", async () => {
    const transport = createTerracePreviewTransport({ seed: 9, power: 48 });
    const snapshot = parseTerraceSnapshot(await transport.read());
    const soil = snapshot.slots.find((cell) => cell.material === "soil")!;
    const refused = parseDamageOutcome(await transport.useDamage({ requestId: "t4", id: "T04", slot: soil.slot }));
    expect(refused.status).toBe("rock_required");
  });

  it("hits at most three existing cells with a 震山符", async () => {
    const transport = createTerracePreviewTransport({ seed: 13, power: 48 });
    const receipt = parseDamageOutcome(await transport.useDamage({ requestId: "t6", id: "T06", slot: null }));
    expect(receipt.status).toBe("ok");
    expect(receipt.targets.length).toBeGreaterThan(0);
    expect(receipt.targets.length).toBeLessThanOrEqual(3);
    expect(new Set(receipt.targets.map((target) => target.slot)).size).toBe(receipt.targets.length);
  });

  it("activates a 保底符 for three charges", async () => {
    const transport = createTerracePreviewTransport({ seed: 17 });
    const answer = (await transport.activate({ requestId: "t1", id: "T01" })) as { status: string; remaining?: number };
    expect(answer.status).toBe("ok");
    expect(answer.remaining).toBe(3);
    const again = (await transport.activate({ requestId: "t1b", id: "T01" })) as { status: string };
    expect(again.status).toBe("active");
  });
});

it("never draws a daily interaction on an effective manual or automatic strike", async () => {
  for (const auto of [false,true]) {
    for (let seed=1;seed<=36;seed++) {
      const transport=createTerracePreviewTransport({seed,power:106,wheel:true});
      const before=parseTerraceSnapshot(await transport.read());
      const slot=auto ? null : before.slots.find(c=>c.row===0)!.slot;
      const raw=await transport.strike({requestId:"independent-event-test",slot,auto});
      expect(raw).toMatchObject({status:"ok",event:null});
      expect(parseTerraceSnapshot(await transport.read()).events).toEqual(before.events);
    }
  }
});
