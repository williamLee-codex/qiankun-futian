import realmsJson from "../../../qiankun-farm/src/game/v2/farmMeritRealms.data.json";

export type MeritRealm = {
  level: number; name: string; threshold: number; coins: number;
  sand: number; jade: number; crystals: number; glow: string;
  limited_preview: string | null;
};

/** Approved realm table (15 rows) shipped with the 功德殿 artwork. */
export const MERIT_REALMS: readonly MeritRealm[] = Object.freeze(realmsJson as MeritRealm[]);
export const MERIT_MOUNTAIN_SPECIES = 6;
export const MERIT_FURNISHING_LEVELS: Readonly<Record<string, number>> = Object.freeze({
  GD01: 8, GD02: 10, GD03: 12, GD04: 13, GD05: 14, GD06: 15,
});
export const MERIT_QUICK_DONATION_COINS: readonly number[] = Object.freeze([100, 500, 1000, 5000, 10000]);

export type MeritDonation = Readonly<{
  requestId: string; coins: number; merit: number; month: string; carry: number; occurredAt: number;
}>;
export type MeritMountain = Readonly<{ species: number; plantedAt: number }>;

const MAX_INT = 2147483647;

function whole(value: unknown, code: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > MAX_INT) throw new Error(code);
  return value;
}

export function realmForMerit(merit: number): MeritRealm {
  whole(merit, "MERIT_AMOUNT_INVALID");
  let current = MERIT_REALMS[0]!;
  for (const realm of MERIT_REALMS) if (merit >= realm.threshold) current = realm;
  return current;
}

export function nextRealm(merit: number): MeritRealm | null {
  return MERIT_REALMS.find(realm => realm.threshold > merit) ?? null;
}

/** Realm levels whose threshold a donation from `before` to `after` crosses. */
export function realmsCrossed(before: number, after: number): number[] {
  return MERIT_REALMS.filter(entry => entry.threshold > before && entry.threshold <= after).map(entry => entry.level);
}

export function medalsForRealm(level: number): number[] {
  return MERIT_REALMS.filter(realm => realm.level <= level).map(realm => realm.level);
}

export function furnishingsForRealm(level: number): string[] {
  return Object.entries(MERIT_FURNISHING_LEVELS).filter(([, required]) => level >= required).map(([id]) => id);
}

/**
 * Donations are the only merit source, so merit equals the coins given. Realm
 * rewards are read straight from the approved table; nothing is invented here.
 */
export function meritTotals(donations: readonly MeritDonation[]) {
  let merit = 0;
  let monthCoins = 0;
  const latest = donations.reduce<MeritDonation | null>(
    (best, entry) => best === null || entry.occurredAt > best.occurredAt ? entry : best, null);
  for (const entry of donations) {
    merit += whole(entry.merit, "MERIT_LEDGER_INVALID");
    if (latest && entry.month === latest.month) monthCoins += whole(entry.coins, "MERIT_LEDGER_INVALID");
  }
  return { merit, monthCoins, month: latest?.month ?? currentMonth(donations), carry: latest?.carry ?? 0 };
}

function currentMonth(donations: readonly MeritDonation[]): string {
  if (donations.length === 0) return "1970-01-01";
  return donations[donations.length - 1]!.month;
}

export function meritState(input: {
  donations: readonly MeritDonation[];
  mountains: readonly MeritMountain[];
  at: number;
}) {
  const totals = meritTotals(input.donations);
  const realm = realmForMerit(totals.merit);
  const planted = new Set(input.mountains.map(entry => entry.species));
  return {
    merit: String(totals.merit),
    permanentAura: String(realm.threshold),
    displayAura: realm.level,
    totalAura: String(totals.merit),
    realm: realm.level,
    month: totals.month,
    monthCoins: String(totals.monthCoins),
    carry: totals.carry,
    mountains: Array.from({ length: MERIT_MOUNTAIN_SPECIES }, (_, index) => ({
      species: index + 1,
      displayed: planted.has(index + 1),
      held: planted.has(index + 1) ? 1 : 0,
      available: planted.has(index + 1) ? 0 : 1,
      planted: String(planted.has(index + 1) ? 1 : 0),
      perPlantMerit: realm.coins,
      perPlantAura: realm.sand,
    })),
    realms: MERIT_REALMS,
    medals: medalsForRealm(realm.level),
    furnishings: furnishingsForRealm(realm.level),
    history: [...input.donations]
      .sort((a, b) => b.occurredAt - a.occurredAt)
      .map(entry => ({
        id: entry.requestId, occurredAt: new Date(entry.occurredAt).toISOString(),
        species: null, coins: entry.coins, merit: entry.merit,
        permanentAura: entry.merit, total: String(entry.merit),
      })),
  };
}

export function quoteMeritDonation(input: {
  amount: number;
  wallet: number;
  donations: readonly MeritDonation[];
  at: number;
}) {
  const amount = whole(input.amount, "MERIT_AMOUNT_INVALID");
  const wallet = whole(input.wallet, "MERIT_WALLET_INVALID");
  if (amount < 1) throw new Error("MERIT_AMOUNT_INVALID");
  const totals = meritTotals(input.donations);
  const month = monthOf(input.at);
  return {
    amount,
    wallet,
    remaining: wallet >= amount ? wallet - amount : null,
    gain: String(amount),
    eligible: wallet >= amount,
    month,
    coins: String(amount),
    carry: totals.carry,
  };
}

export function monthOf(at: number): string {
  const date = new Date(at);
  if (!Number.isFinite(date.getTime())) throw new Error("MERIT_TIME_INVALID");
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-01`;
}

/** A donation debits the bank first, so the recorded merit never exceeds coins paid. */
export function planMeritDonation(input: {
  amount: number;
  wallet: number;
  donations: readonly MeritDonation[];
  requestId: string;
  at: number;
}) {
  const quote = quoteMeritDonation(input);
  if (!quote.eligible) throw new Error("MERIT_WALLET_INSUFFICIENT");
  const before = meritTotals(input.donations);
  const merit = before.merit + quote.amount;
  const realm = realmForMerit(merit);
  const levels = realmsCrossed(before.merit, merit);
  const crossed = MERIT_REALMS.filter(entry => levels.includes(entry.level));
  return {
    debit: quote.amount,
    entry: {
      requestId: input.requestId, coins: quote.amount, merit: quote.amount,
      month: quote.month, carry: quote.carry, occurredAt: input.at,
    } satisfies MeritDonation,
    merit,
    realm: realm.level,
    rewards: crossed.map(entry => ({
      level: entry.level, coins: entry.coins, sand: entry.sand, jade: entry.jade, crystals: entry.crystals,
    })),
  };
}

export function planMountainPlant(input: {
  species: number;
  mountains: readonly MeritMountain[];
  at: number;
}) {
  const species = input.species;
  if (!Number.isSafeInteger(species) || species < 1 || species > MERIT_MOUNTAIN_SPECIES)
    throw new Error("MERIT_SPECIES_INVALID");
  if (input.mountains.some(entry => entry.species === species)) throw new Error("MERIT_MOUNTAIN_TAKEN");
  return { species, plantedAt: input.at };
}
