// Browser component harness only; not a production route or transaction proof.
import { createRoot } from "react-dom/client";
import { FarmTerraceHub } from "../src/game/v2/FarmTerraceHub";
import { FarmMeritDashboard } from "../src/game/v2/FarmMeritDashboard";
import { FarmRecurringTasksPanel } from "../src/game/v2/FarmRecurringTasksPanel";
import type { FarmRecurringTaskSnapshot } from "../src/game/v2/recurringTaskTypes";
import { useState } from "react";
import "../src/index.css";

const catalog = Array.from({ length: 24 }, (_, index) => ({
  ordinal: index + 1, sku: index === 0 ? "spirit-beast-food" : "fixture-" + index,
  grade: "凡藏", label: index === 0 ? "靈獸糧" : "測試商品" + index,
  zhu: 5, bodhi: 0, creation: 0, stockPeriod: "week" as const, stockCap: 14,
  piece: null, periodKey: "W2026-12-14", soldInPeriod: 0, remaining: 14,
}));
const balance = { zhuguo: 100, putiguo: 50, zaohuaguo: 5 };
let stock = { status: "ok" as const, slots: ["01", null, null] as (string | null)[], owned: ["01", "02"], pieces: ["01", "02", "03", "04", "05", "06"] };
const offers = {
  read: async () => ({ balance, catalog }),
  order: async (sku: string, quantity: number) => {
    if (sku !== "spirit-beast-food" || quantity !== 2) throw Error("WRONG_ORDER");
    return { status: "ordered" as const, sku, label: "靈獸糧", grade: "凡藏", quantity,
      periodKey: "W2026-12-14", cost: { zhuguo: 10, putiguo: 0, zaohuaguo: 0 },
      balance: { ...balance, zhuguo: 90 }, piece: null, requestId: "22222222-2222-4222-8222-222222222222" };
  },
};
const treasures = {
  read: async () => stock,
  edit: async (slot: number, piece: string | null) => {
    stock = { ...stock, slots: stock.slots.map((value, i) => i + 1 === slot ? piece : value) };
    return stock;
  },
};
const initial: FarmRecurringTaskSnapshot = {
  status: "ready", dailyKey: "2026-12-17", weeklyKey: "2026-12-14", hasUnclaimed: true, weeklyClaimOpen: true,
  daily: [],
  weekly: [{ id: "all", target: 6, progress: 6, available: true, complete: true, claimed: false, eligible: true, reward: { item: "coins", quantity: 50 } }],
};
function TaskFixture() {
  const [snapshot, setSnapshot] = useState(initial);
  return <FarmRecurringTasksPanel snapshot={snapshot} onSnapshot={setSnapshot} onRefresh={() => {}}
    claim={async (kind, id, key) => {
      if (kind !== "weekly" || id !== "all" || key !== initial.weeklyKey) throw Error("WRONG_PERIOD");
      return { ...snapshot, status: "claimed", hasUnclaimed: false, weekly: snapshot.weekly.map(item => ({ ...item, claimed: true, eligible: false })) };
    }} />;
}
const scenario = new URLSearchParams(location.search).get("scenario");
createRoot(document.getElementById("root")!).render(
  scenario === "merit" ? <FarmMeritDashboard onClose={() => document.getElementById("root")?.replaceChildren()} /> :
  scenario === "tasks" ? <TaskFixture /> :
  <FarmTerraceHub assetBase="/" fruitShop={offers} treasure={treasures} />,
);