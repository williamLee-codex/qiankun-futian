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
  meritDonation: boolean;
  rankRead: boolean;
  terrace: { fruitShop: boolean; treasureDisplay: boolean; teamCreate: boolean; teamJoin: boolean; grid664: boolean; manualGrid: boolean; eventLive: boolean; talismanLive: boolean; chestLive: boolean; gonggongLive: boolean; autoHuntLive: boolean; randomMatchLive: boolean; nameDeedLive: boolean; boardsLive: boolean; breakMedalsLive: boolean };
  harvest: { manual0051: boolean; quick0051: boolean };
};

const enabled = (value: unknown) => value === "1";

const ordinaryActor = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
export function farmTerraceOrdinaryCreateEnabled(env: Readonly<Record<string, string | undefined>>, actor?: unknown): boolean {
  if (typeof actor !== "string" || !ordinaryActor.test(actor)) return false;
  if (enabled(env.FARM_V2_TERRACE_TEAM_ORDINARY_CREATE_ENABLED)) return true;
  const qaActor=env.FARM_V2_TERRACE_TEAM_ORDINARY_CREATE_QA_ACTOR;
  return typeof qaActor==="string" && ordinaryActor.test(qaActor) && actor===qaActor;
}

export function guardFarmTerraceOrdinaryCreate(env: Readonly<Record<string, string | undefined>>,
  identity: { actor?: unknown; app?: unknown }, onAllowed: () => void): boolean {
  if(identity.app!=="qiankun-futian" || !farmTerraceOrdinaryCreateEnabled(env,identity.actor)) return false;
  onAllowed();return true;
}

export function farmTerraceGonggongEnabled(env:Readonly<Record<string,string|undefined>>):boolean {
 return enabled(env.FARM_V2_TERRACE_GRID_664_ENABLED) &&
 enabled(env.FARM_V2_TERRACE_GRID_READ_V1_ENABLED) && enabled(env.FARM_V2_TERRACE_GRID_WRITES_V1_ENABLED) &&
 enabled(env.FARM_V2_TERRACE_NATIVE_GONGGONG_ENABLED) && enabled(env.FARM_V2_TERRACE_NATIVE_GONGGONG_PANEL_RELEASED);
}
// Keep the control surface available after purchase/run gates are turned off,
 // so an already-enabled seat can be disabled without purchasing again.
export function farmTerraceAutoControlEnabled(env:Readonly<Record<string,string|undefined>>):boolean {
 return enabled(env.FARM_V2_TERRACE_NATIVE_AUTO_CONTROL_RELEASED) &&
 enabled(env.FARM_V2_TERRACE_GRID_664_ENABLED) && enabled(env.FARM_V2_TERRACE_GRID_READ_V1_ENABLED);
}
export function readFarmV2Capabilities(
  env: Readonly<Record<string, string | undefined>>,
  actor?: unknown,
  breakMedalsAttested = false,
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
    meritDonation: enabled(env.FARM_V2_MERIT_ENABLED) && enabled(env.FARM_V2_MERIT_DONATION_ENABLED),
    rankRead: env.VERCEL_ENV === "production" && enabled(env.FARM_V2_RANK_READ_PRODUCTION),
    terrace: {
      fruitShop: enabled(env.FARM_V2_TERRACE_FRUIT_SHOP_ENABLED),
      treasureDisplay: enabled(env.FARM_V2_TERRACE_TREASURE_DISPLAY_ENABLED),
      grid664: enabled(env.FARM_V2_TERRACE_GRID_664_ENABLED),
      gonggongLive: typeof actor==="string" && ordinaryActor.test(actor) && farmTerraceGonggongEnabled(env),
      autoHuntLive: typeof actor==="string" && ordinaryActor.test(actor) && farmTerraceAutoControlEnabled(env),
      randomMatchLive: typeof actor === "string" && ordinaryActor.test(actor) && enabled(env.FARM_V2_TERRACE_RANDOM_MATCH_ENABLED) && enabled(env.FARM_V2_TERRACE_NATIVE_RANDOM_COLOCATED_RELEASED),
      nameDeedLive: typeof actor === "string" && ordinaryActor.test(actor) && enabled(env.FARM_V2_TERRACE_NAME_DEED_ENABLED) && enabled(env.FARM_V2_TERRACE_NAME_DEED_NATIVE_RELEASED),
      breakMedalsLive: breakMedalsAttested === true && typeof actor === "string" && ordinaryActor.test(actor) && enabled(env.FARM_V2_TERRACE_GRID_664_ENABLED) && enabled(env.FARM_V2_TERRACE_BREAK_MEDALS_READ_V1) && /^[a-f0-9]{64}$/.test(env.FARM_V2_TERRACE_BREAK_MEDALS_SHA256 ?? ""),
      boardsLive: enabled(env.FARM_V2_TERRACE_NATIVE_BOARDS_ENABLED) && /^[a-f0-9]{64}$/.test(env.FARM_V2_TERRACE_NATIVE_BOARDS_SHA256 ?? ""),
      chestLive: enabled(env.FARM_V2_TERRACE_CHEST_ENABLED) && (env.VERCEL_ENV === "production" || enabled(env.FARM_V2_TERRACE_CHEST_NATIVE_ONLY)) && /^[a-f0-9]{64}$/.test(env.FARM_V2_TERRACE_CHEST_NATIVE_SHA256 ?? ""),
      talismanLive: enabled(env.FARM_V2_TERRACE_GRID_664_ENABLED) && enabled(env.FARM_V2_TERRACE_GRID_READ_V1_ENABLED) && enabled(env.FARM_V2_TERRACE_GRID_WRITES_V1_ENABLED) && enabled(env.FARM_V2_TERRACE_NATIVE_TALISMAN_ENABLED),
      eventLive: enabled(env.FARM_V2_TERRACE_GRID_664_ENABLED) && enabled(env.FARM_V2_TERRACE_GRID_READ_V1_ENABLED) && enabled(env.FARM_V2_TERRACE_NATIVE_EVENT_ENABLED),
      manualGrid: enabled(env.FARM_V2_TERRACE_GRID_664_ENABLED) && enabled(env.FARM_V2_TERRACE_GRID_READ_V1_ENABLED) && enabled(env.FARM_V2_TERRACE_GRID_WRITES_V1_ENABLED) && enabled(env.FARM_V2_TERRACE_MANUAL_PRIMARY_ENABLED),
      teamCreate: farmTerraceOrdinaryCreateEnabled(env, actor),
      teamJoin: typeof actor === "string" && ordinaryActor.test(actor) && enabled(env.FARM_V2_TERRACE_TEAM_DIRECT_JOIN_ENABLED),
    },
    harvest: {
      manual0051: enabled(env.FARM_V2_MANUAL_HARVEST_0051),
      quick0051: enabled(env.FARM_V2_QUICK_HARVEST_0051),
    },
  };
}
