import { describe, expect, it } from "vitest";
import {
  MERIT_REALMS, furnishingsForRealm, medalsForRealm, meritState, meritTotals,
  planMeritDonation, planMountainPlant, quoteMeritDonation, realmForMerit, realmsCrossed,
} from "./farm-v2-merit";

const at = Date.UTC(2026, 11, 16, 3);
const donation = (coins: number, occurredAt = at) => ({
  requestId: "11111111-1111-4111-8111-111111111111", coins, merit: coins, month: "2026-12-01", carry: 0, occurredAt,
});

describe("功德殿 realm table", () => {
  it("keeps the approved 15 realms in ascending order", () => {
    expect(MERIT_REALMS).toHaveLength(15);
    expect(MERIT_REALMS.map(x => x.level)).toEqual([...Array(15)].map((_, i) => i + 1));
    for (let i = 1; i < MERIT_REALMS.length; i++) {
      expect(MERIT_REALMS[i]!.threshold).toBeGreaterThan(MERIT_REALMS[i - 1]!.threshold);
    }
  });

  it("derives the realm, medals and furnishings from the table alone", () => {
    expect(realmForMerit(0).level).toBe(1);
    expect(realmForMerit(100).level).toBe(1);
    expect(realmForMerit(499).level).toBe(1);
    expect(realmForMerit(500).level).toBe(2);
    expect(realmForMerit(2147483647).level).toBe(15);
    expect(medalsForRealm(3)).toEqual([1, 2, 3]);
    expect(furnishingsForRealm(7)).toEqual([]);
    expect(furnishingsForRealm(12)).toEqual(["GD01", "GD02", "GD03"]);
  });
});

describe("功德殿 donation", () => {
  it("quotes against the wallet and refuses a short one", () => {
    expect(quoteMeritDonation({ amount: 500, wallet: 800, donations: [], at }))
      .toMatchObject({ amount: 500, wallet: 800, remaining: 300, gain: "500", eligible: true, month: "2026-12-01" });
    expect(quoteMeritDonation({ amount: 900, wallet: 800, donations: [], at }))
      .toMatchObject({ remaining: null, eligible: false });
  });

  it("debits the coins and records exactly the merit paid", () => {
    const plan = planMeritDonation({ amount: 500, wallet: 1000, donations: [], requestId: "22222222-2222-4222-8222-222222222222", at });
    expect(plan.debit).toBe(500);
    expect(plan.entry).toMatchObject({ coins: 500, merit: 500, month: "2026-12-01" });
    expect(plan.realm).toBe(2);
    expect(plan.rewards).toEqual([1, 2].map(level => {
      const realm = MERIT_REALMS[level - 1]!;
      return { level, coins: realm.coins, sand: realm.sand, jade: realm.jade, crystals: realm.crystals };
    }));
  });

  it("refuses a donation the wallet cannot cover", () => {
    expect(() => planMeritDonation({ amount: 900, wallet: 800, donations: [], requestId: "22222222-2222-4222-8222-222222222222", at }))
      .toThrow("MERIT_WALLET_INSUFFICIENT");
  });

  it("reports only the realms a paid amount actually crosses", () => {
    expect(realmsCrossed(0, 99)).toEqual([]);
    expect(realmsCrossed(0, 100)).toEqual([1]);
    expect(realmsCrossed(0, 500)).toEqual([1, 2]);
    expect(realmsCrossed(400, 1200)).toEqual(MERIT_REALMS.filter(r => r.threshold > 400 && r.threshold <= 1200).map(r => r.level));
    expect(realmsCrossed(1000, 1000)).toEqual([]);
  });

  it("counts this month's coins separately from the lifetime merit", () => {
    const totals = meritTotals([donation(100, at - 86400000), donation(50, at - 1000)], at);
    expect(totals.merit).toBe(150);
    expect(totals.monthCoins).toBe(150);
  });
});

describe("功德殿 state", () => {
  it("resets monthly coins without resetting lifetime merit", () => {
    const january = Date.UTC(2027, 0, 1);
    expect(meritState({ donations: [donation(600)], mountains: [], at: january })).toMatchObject({ merit: "600", month: "2027-01-01", monthCoins: "0" });
    expect(meritState({ donations: [], mountains: [], at: january })).toMatchObject({ month: "2027-01-01", monthCoins: "0" });
  });
  it("reports mountains, medals and history from the ledger", () => {
    const state = meritState({ donations: [donation(600)], mountains: [{ species: 2, plantedAt: at }], at, ownership: { medals: [1], furnishings: [] } });
    expect(state.merit).toBe("600");
    expect(state.realm).toBe(2);
    expect(state.medals).toEqual([1]);
    expect(state.furnishings).toEqual([]);
    expect(state.mountains.find(x => x.species === 2)).toMatchObject({ displayed: true, available: 0 });
    expect(state.mountains.find(x => x.species === 1)).toMatchObject({ displayed: false, available: 1 });
    expect(state.history[0]).toMatchObject({ coins: 600, merit: 600 });
  });

  it("refuses a duplicate or out-of-range mountain", () => {
    expect(() => planMountainPlant({ species: 2, mountains: [{ species: 2, plantedAt: at }], at })).toThrow("MERIT_MOUNTAIN_TAKEN");
    expect(() => planMountainPlant({ species: 7, mountains: [], at })).toThrow("MERIT_SPECIES_INVALID");
    expect(planMountainPlant({ species: 6, mountains: [], at })).toEqual({ species: 6, plantedAt: at });
  });
});
