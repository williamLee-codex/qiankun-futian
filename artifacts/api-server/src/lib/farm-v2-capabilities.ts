/**
 * Runtime capability authority for the farm. The deployment's server flags are
 * final: the client renders the approved Linlang surfaces only when this says
 * so, so a build-time switch can never re-enable a disabled feature.
 */
export type FarmV2Capabilities = {
  linlang: {
    commerce: boolean;
    display: boolean;
    growth: boolean;
    sale: boolean;
    purchase: boolean;
  };
  friends: { oneClick: boolean; batch: boolean };
  talisman: boolean;
  merit: boolean;
  rankRead: boolean;
  terrace: { fruitShop: boolean; treasureDisplay: boolean; grid664: boolean; grid664LiveRead: boolean; grid664Writes: boolean; chestOpen: boolean; eventLive: boolean; teamCreate: boolean };
  harvest: { manual0051: boolean; quick0051: boolean };
};

const enabled = (value: unknown) => value === "1";

export function farmTerraceOrdinaryCreateEnabled(env: Readonly<Record<string, string | undefined>>): boolean {
  return enabled(env.FARM_V2_TERRACE_TEAM_ORDINARY_CREATE_ENABLED);
}

export function farmTerraceGridWritePin(env: Readonly<Record<string, string | undefined>>): string | undefined {
  const pin = env.FARM_V2_TERRACE_GRID_WRITE_AUTHORITY_SHA256;
  return enabled(env.FARM_V2_TERRACE_GRID_664_ENABLED) && enabled(env.FARM_V2_TERRACE_GRID_WRITES_V1_ENABLED) &&
    (env.VERCEL_ENV === "preview" || env.VERCEL_ENV === "production") &&
    pin && /^[0-9a-f]{64}$/.test(pin) ? pin : undefined;
}

export function readFarmV2Capabilities(
  env: Readonly<Record<string, string | undefined>>,
): FarmV2Capabilities {
  return {
    linlang: {
      commerce: enabled(env.FARM_V2_LINLANG_COMMERCE_ENABLED),
      display: enabled(env.FARM_V2_LINLANG_DISPLAY_ENABLED),
      growth: enabled(env.FARM_V2_LINLANG_GROWTH_BONUS_ENABLED),
      sale: enabled(env.FARM_V2_LINLANG_SALE_BONUS_ENABLED),
      purchase: enabled(env.FARM_V2_LINLANG_EXPANDED_PURCHASE_ENABLED),
    },
    friends: {
      oneClick: enabled(env.FARM_V2_ONE_CLICK_FRIEND_PROOF),
      batch: enabled(env.FARM_V2_FRIEND_SOCIAL_PROOF),
    },
    talisman: enabled(env.FARM_V2_TALISMAN_ENABLED),
    merit: enabled(env.FARM_V2_MERIT_ENABLED),
    rankRead: env.VERCEL_ENV === "production" && enabled(env.FARM_V2_RANK_READ_PRODUCTION),
    terrace: {
      fruitShop: enabled(env.FARM_V2_TERRACE_FRUIT_SHOP_ENABLED),
      treasureDisplay: enabled(env.FARM_V2_TERRACE_TREASURE_DISPLAY_ENABLED),
      grid664: enabled(env.FARM_V2_TERRACE_GRID_664_ENABLED),
      teamCreate: farmTerraceOrdinaryCreateEnabled(env),
      grid664LiveRead: enabled(env.FARM_V2_TERRACE_GRID_664_ENABLED) && enabled(env.FARM_V2_TERRACE_GRID_READ_V1_ENABLED),
      eventLive: enabled(env.FARM_V2_TERRACE_GRID_664_ENABLED) && enabled(env.FARM_V2_TERRACE_GRID_READ_V1_ENABLED) && enabled(env.FARM_V2_TERRACE_NATIVE_EVENT_ENABLED),
      grid664Writes: enabled(env.FARM_V2_TERRACE_GRID_READ_V1_ENABLED) && farmTerraceGridWritePin(env) !== undefined,
      chestOpen: enabled(env.FARM_V2_TERRACE_CHEST_ENABLED) &&
        (env.VERCEL_ENV === "production" || (env.VERCEL_ENV === "preview" && enabled(env.FARM_V2_TERRACE_CHEST_NATIVE_ONLY))) &&
        /^[0-9a-f]{64}$/.test(env.FARM_V2_TERRACE_CHEST_NATIVE_SHA256 ?? ""),
    },
    harvest: {
      manual0051: enabled(env.FARM_V2_MANUAL_HARVEST_0051),
      quick0051: enabled(env.FARM_V2_QUICK_HARVEST_0051),
    },
  };
}
