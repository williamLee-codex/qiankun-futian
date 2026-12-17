/**
 * Isolation-only preview. It mirrors the approved strike, mark, event and 共工
 * rules so the map can be exercised before the server endpoints exist. Nothing
 * here may reach a real player: the production transport is the server's.
 */
import {
  BOARD_THRESHOLDS,
  GONGGONG_RULES,
  MATERIAL_BARRIER,
  TALISMANS,
  TAP_QUOTA,
  TERRACE_EVENTS,
  TERRACE_LAYERS,
  TERRACE_SEATS,
  SEAT_ROLE_LABELS,
  TERRACE_MECHANICS,
  eventTier,
  gonggongOpen,
  resolveMarkTalisman,
  seatAssistBonus,
  seatRole,
  talismanAllowed,
  type TalismanCode,
  type TerraceEvent,
} from "./terrace664Spec";
import {
  buildLayer,
  layerCleared,
  remainingBarrier,
  strikeable,
  strikeableSlots,
  type LayerGeometry,
} from "./terrace664Grid";
import type { PlayerTeamRow } from "./terrace664Boards";
import type {
  TerraceBoardsSnapshot,
  TerraceDamageOutcome,
  TerraceGonggongOutcome,
  TerraceQuests,
  TerraceSnapshot,
  TerraceStrikeOutcome,
  TerraceTransport,
} from "./terrace664Transport";

export type TerracePreviewOptions = {
  seed?: number;
  /** Approved scenario power for the acting seat; 8/18/28/38/48 regular, up to 106. */
  power?: number;
  /** 神鼎 turns on the approved 10% double strike; it is not granted by default. */
  ding?: boolean;
  /** 天道輪 raises the event tier cuts. */
  wheel?: boolean;
  week?: string;
  now?: number;
};

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function shuffle<T>(items: T[], random: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function sealedMaterials(layer: number, random: () => number): { material: "soil" | "root" | "rock"; barrier: number }[] {
  const spec = TERRACE_LAYERS.find((entry) => entry.layer === layer)!;
  const bag: ("soil" | "root" | "rock")[] = [
    ...Array<"soil">(spec.soil).fill("soil"),
    ...Array<"root">(spec.root).fill("root"),
    ...Array<"rock">(spec.rock).fill("rock"),
  ];
  return shuffle(bag, random).map((material) => ({ material, barrier: MATERIAL_BARRIER[material] }));
}

export function terraceBaseDamage(power: number, random: () => number): number {
  return Math.round(30 + power * (0.8 + 0.4 * random()));
}

export function terraceMarkGain(random: () => number): number {
  return Math.min(5, Math.max(1, 1 + Math.floor(random() * 5)));
}

type PreviewState = {
  layers: LayerGeometry[];
  layer: number;
  clearedLayers: number;
  marks: number;
  breaks: number;
  harmony: number;
  gonggong: { barrier: number; marks: number };
  stampRemaining: number;
  assistRemaining: number;
  fruit: [number, number, number];
  bag: Partial<Record<TalismanCode, number>>;
  active: { id: TalismanCode; name: string; remaining: number }[];
  events: { tier: 0 | 1 | 2 | 3 | 4; at: number; label: string }[];
};

function quotaOf(state: PreviewState) {
  return {
    stamp_remaining: state.stampRemaining,
    assist_remaining: state.assistRemaining,
    remaining: state.stampRemaining + state.assistRemaining,
  };
}

function currentLayer(state: PreviewState): LayerGeometry | null {
  return state.layer > TERRACE_LAYERS.length ? null : state.layers[state.layer - 1];
}

function applyDamage(geometry: LayerGeometry, slot: number, damage: number): { actual: number; cleared: boolean } {
  const cell = geometry.slots[slot];
  const actual = Math.min(cell.barrier, Math.max(0, damage));
  const next = { ...cell, barrier: cell.barrier - actual };
  next.cleared = next.barrier <= 0;
  geometry.slots = geometry.slots.map((entry) => (entry.slot === slot ? next : entry));
  return { actual, cleared: next.cleared };
}

export function createTerracePreviewTransport(options: TerracePreviewOptions = {}): TerraceTransport & { previewOnly: true } {
  const random = rng(options.seed ?? 919);
  const power = options.power ?? 48;
  const week = options.week ?? "preview";
  const layers = TERRACE_LAYERS.map((spec) => {
    const sealed = sealedMaterials(spec.layer, random);
    const geometry = buildLayer(spec.layer);
    geometry.slots = geometry.slots.map((cell, index) => ({
      ...cell,
      ...sealed[index],
      cleared: sealed[index].barrier <= 0,
    }));
    return geometry;
  });
  const state: PreviewState = {
    layers,
    layer: 1,
    clearedLayers: 0,
    marks: 0,
    breaks: 0,
    harmony: 0,
    gonggong: { barrier: 0, marks: 0 },
    stampRemaining: TAP_QUOTA.mark,
    assistRemaining: seatAssistBonus(1),
    fruit: [0, 0, 0],
    bag: {},
    active: [],
    events: [],
  };

  function advance(): boolean {
    const geometry = currentLayer(state);
    if (!geometry || !layerCleared(geometry)) return false;
    const spec = TERRACE_LAYERS[state.layer - 1];
    state.fruit = [
      state.fruit[0] + spec.fruit[0] * TERRACE_SEATS,
      state.fruit[1] + spec.fruit[1] * TERRACE_SEATS,
      state.fruit[2] + spec.fruit[2] * TERRACE_SEATS,
    ];
    state.clearedLayers += 1;
    state.layer += 1;
    return true;
  }

  function eventDamage(event: TerraceEvent, at: number): void {
    const geometry = currentLayer(state);
    if (!geometry) return;
    const open = geometry.slots.filter((cell) => !cell.cleared).map((cell) => cell.slot);
    if (!open.length) return;
    if (event.kind === "chip") {
      const picks = shuffle(open, random).slice(0, Math.min(event.count ?? 1, open.length));
      const per = (event.count ?? 1) === 1 ? 80 + Math.floor(random() * 41) : 160 + Math.floor(random() * 81);
      for (const slot of picks) {
        const { actual } = applyDamage(geometry, slot, per);
        state.harmony += actual;
        state.breaks += actual;
      }
      return;
    }
    if (event.kind === "clear") {
      const picks = shuffle(open, random).slice(0, Math.min(event.count ?? 1, open.length));
      for (const slot of picks) {
        const { actual } = applyDamage(geometry, slot, geometry.slots[slot].barrier);
        state.harmony += actual;
        state.breaks += actual;
      }
      advance();
      return;
    }
    if (event.kind === "fruit" || event.kind === "teamFruit" || event.kind === "allFruit") {
      const seats = event.kind === "teamFruit" ? TERRACE_SEATS : 1;
      const gain = (event.perSeat ?? 1) * seats;
      if (event.kind === "allFruit") {
        state.fruit = [state.fruit[0] + gain, state.fruit[1] + gain, state.fruit[2] + gain];
      } else {
        const index = event.fruit ?? 0;
        state.fruit = state.fruit.map((value, i) => (i === index ? value + gain : value)) as [number, number, number];
      }
      return;
    }
    if (event.kind === "marks") {
      state.marks += event.count ?? 1;
      return;
    }
    if (event.kind === "sharedMarks") {
      state.marks += event.count ?? 1;
    }
  }

  function rollEvent(at: number): { tier: 0 | 1 | 2 | 3 | 4; label: string } | null {
    if (random() >= 0.2) return null;
    const tier = eventTier(random(), options.wheel ?? false);
    if (!tier) return null;
    const events = TERRACE_EVENTS[tier as 1 | 2 | 3 | 4];
    const pick = events[Math.floor(random() * events.length)];
    if (!pick) return null;
    eventDamage(pick, at);
    const label = describe(pick);
    state.events = [...state.events.slice(-19), { tier, at, label }];
    return { tier, label };
  }

  function snapshot(): Record<string, unknown> {
    const geometry = currentLayer(state);
    return {
      week,
      layer: state.layer,
      buzhou_open: gonggongOpen(state.clearedLayers),
      cleared_layers: state.clearedLayers,
      slots: geometry ? geometry.slots : [],
      layers: state.layers.map((entry, index) => ({
        layer: index + 1,
        cleared: layerCleared(entry),
        remaining: remainingBarrier(entry),
      })),
      quota: quotaOf(state),
      marks: state.marks,
      breaks: state.breaks,
      harmony: state.harmony,
      gonggong: state.gonggong,
      effects: state.active,
      bag: state.bag,
      seats: Array.from({ length: 6 }, (_, index) => ({
        seat: index + 1,
        occupant: `預覽席次 ${index + 1}`,
        role: SEAT_ROLE_LABELS[seatRole(index + 1)],
        power,
        active: true,
      })),
      events: state.events,
    };
  }

  return {
    previewOnly: true,
    async read() {
      return snapshot();
    },
    async strike(input): Promise<unknown> {
      const geometry = currentLayer(state);
      if (!geometry) return { status: "weekly_closed", slot: null, kind: null, damage: 0, barrierLeft: 0, cleared: false, marks: 0, quota: quotaOf(state), event: null };
      if (state.stampRemaining <= 0 && state.assistRemaining <= 0) {
        return { status: "daily_limit", slot: null, kind: null, damage: 0, barrierLeft: 0, cleared: false, marks: 0, quota: quotaOf(state), event: null };
      }
      const targets = strikeableSlots(geometry);
      if (!targets.length) return { status: "slot_not_strikeable", slot: null, kind: null, damage: 0, barrierLeft: 0, cleared: false, marks: 0, quota: quotaOf(state), event: null };
      const slot = input.auto
        ? targets.reduce((best, index) => (geometry.slots[index].barrier > geometry.slots[best].barrier ? index : best), targets[0])
        : input.slot;
      if (slot === null || !strikeable(geometry, slot)) {
        return { status: "slot_not_strikeable", slot, kind: null, damage: 0, barrierLeft: 0, cleared: false, marks: 0, quota: quotaOf(state), event: null };
      }
      let base = terraceBaseDamage(power, random);
      const twice = options.ding === true && random() < 0.1;
      const extra = state.active.find((effect) => effect.id === "T02");
      if (extra) {
        base *= 2;
        extra.remaining -= 1;
      }
      const landslide = state.active.find((effect) => effect.id === "T05");
      if (landslide) {
        if (random() < TERRACE_MECHANICS.landslide.chance) base *= TERRACE_MECHANICS.landslide.multiplier;
        landslide.remaining -= 1;
      }
      state.active = state.active.filter((effect) => effect.remaining > 0);
      const kind = state.stampRemaining > 0 ? "mark" : "assist";
      const cellBarrier = geometry.slots[slot].barrier;
      const damage = Math.min(cellBarrier, twice ? base * 2 : base);
      const { actual, cleared } = applyDamage(geometry, slot, damage);
      const score = Math.min(cellBarrier, base);
      state.harmony += actual;
      state.breaks += score;
      let marks = 0;
      if (kind === "mark") {
        state.stampRemaining -= 1;
        const resolved = resolveMarkTalisman(state.active.map((effect) => effect.id), terraceMarkGain(random));
        marks = resolved.marks;
        if (resolved.source) {
          const used = state.active.find((effect) => effect.id === resolved.source);
          if (used) used.remaining -= 1;
          state.active = state.active.filter((effect) => effect.remaining > 0);
        }
        state.marks += marks;
      } else {
        state.assistRemaining -= 1;
      }
      advance();
      const event = rollEvent(Date.now());
      return {
        status: "ok",
        slot,
        kind: input.auto ? "auto" : kind,
        damage: actual,
        barrier_left: Math.max(0, cellBarrier - actual),
        cleared,
        marks,
        quota: quotaOf(state),
        event: event ? { tier: event.tier, at: Date.now(), label: event.label } : null,
      };
    },
    async activate(input): Promise<unknown> {
      const spec = TALISMANS.find((t) => t.code === input.id);
      if (!spec) return { status: "invalid_input" };
      if (!talismanAllowed(input.id, state.layer)) return { status: "closed" };
      if (state.active.some((effect) => effect.id === input.id)) return { status: "active" };
      const charges = input.id === "T01" ? TAP_QUOTA.mark
        : input.id === "T05" ? TERRACE_MECHANICS.landslide.strikes : 1;
      state.active = [...state.active, { id: input.id, name: spec.name, remaining: charges }];
      return { status: "ok", id: input.id, remaining: charges, effects_enabled: true };
    },
    async useDamage(input): Promise<unknown> {
      const geometry = currentLayer(state);
      if (!geometry) return { status: "wrong_layer", targets: [], marks: 0 };
      const open = geometry.slots.filter((cell) => !cell.cleared);
      if (input.id === "T04") {
        const cell = input.slot === null ? null : geometry.slots[input.slot];
        if (!cell || cell.cleared || cell.material !== "rock") return { status: "rock_required", targets: [], marks: 0 };
        const { actual, cleared } = applyDamage(geometry, cell.slot, cell.barrier);
        state.harmony += actual;
        state.breaks += actual;
        return { status: "ok", targets: [{ slot: cell.slot, damage: actual, barrier_left: 0, cleared }], marks: 0 };
      }
      if (!open.length) return { status: "no_obstacles", targets: [], marks: 0 };
      const picks = shuffle(open.map((cell) => cell.slot), random).slice(0, TERRACE_MECHANICS.quake.cells);
      const targets = picks.map((slot) => {
        const hit = TERRACE_MECHANICS.quake.min
          + Math.floor(random() * (TERRACE_MECHANICS.quake.max - TERRACE_MECHANICS.quake.min + 1));
        const { actual, cleared } = applyDamage(geometry, slot, hit);
        state.harmony += actual;
        state.breaks += actual;
        return { slot, damage: actual, barrier_left: Math.max(0, geometry.slots[slot].barrier), cleared };
      });
      advance();
      return { status: "ok", targets, marks: 0 };
    },
    async gonggong(): Promise<unknown> {
      if (!gonggongOpen(state.clearedLayers)) return { status: "closed", damage: 0, marks: 0, barrier_left: state.gonggong.barrier };
      if (state.stampRemaining <= 0 && state.assistRemaining <= 0) return { status: "daily_limit", damage: 0, marks: 0, barrier_left: state.gonggong.barrier };
      const base = terraceBaseDamage(power, random);
      const marks = terraceMarkGain(random);
      state.stampRemaining = Math.max(0, state.stampRemaining - 1);
      state.breaks += base;
      state.marks += marks;
      state.gonggong = { barrier: state.gonggong.barrier + base, marks: state.gonggong.marks + marks };
      void GONGGONG_RULES;
      return { status: "ok", damage: base, marks, barrier_left: state.gonggong.barrier };
    },
    async boards(): Promise<unknown> {
      const rows: (PlayerTeamRow & { rank: number })[] = [
        { rank: 1, player: "預覽玩家甲", team: "預覽隊一", marks: 25, breaks: 130, harmony: 142860 },
      ];
      const craftTarget = BOARD_THRESHOLDS[0].craft;
      return {
        harmony: rows.map((row) => ({ rank: row.rank, player: row.player, team: row.team, value: state.harmony })),
        craft: rows.map((row) => ({ rank: row.rank, player: row.player, team: row.team, value: Math.max(row.marks, craftTarget) })),
        breach: rows.map((row) => ({ rank: row.rank, player: row.player, team: row.team, value: state.breaks })),
      };
    },
    async quests(): Promise<unknown> {
      return {
        treasure_hunt: [
          { code: "hunt-clear", label: "本週清空層數", progress: state.clearedLayers, target: TERRACE_LAYERS.length, claimed: false },
        ],
        medals: [
          { code: "medal-breach", label: "有效基礎破障", progress: state.breaks, target: BOARD_THRESHOLDS[6].breach, claimed: false, earned: state.breaks >= BOARD_THRESHOLDS[6].breach },
        ],
      };
    },
  };
}

function describe(event: TerraceEvent): string {
  switch (event.kind) {
    case "marks":
      return `天道賜印 ${event.count} 枚`;
    case "sharedMarks":
      return `同心印記 ${event.count} 枚`;
    case "fruit":
      return `仙果 +${event.perSeat}`;
    case "teamFruit":
      return `全隊仙果 +${event.perSeat}`;
    case "allFruit":
      return "全隊三果 +1";
    case "chip":
      return `靈障衝擊 ${event.count} 格`;
    case "clear":
      return `破障 ${event.count} 格`;
    default:
      return "天道降臨（未匹配）";
  }
}

/** Remaining barrier of the layer the player is on, for the map header. */
export function previewRemaining(state: TerraceSnapshot): number {
  return state.slots.reduce((sum, cell) => sum + Math.max(0, cell.barrier), 0);
}
