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
};

const enabled = (value: unknown) => value === "1";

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
  };
}
