import { useEffect, useState } from "react";

/**
 * Runtime capability contract for the farm. The deployment's server flags are
 * authoritative: a build-time switch can never re-enable a feature the server
 * has turned off, and an unreadable answer keeps every new surface closed.
 */
export type FarmV2Capabilities = {
  linlang: { commerce: boolean; display: boolean; growth: boolean; sale: boolean; purchase: boolean };
  friends: { oneClick: boolean; batch: boolean };
  talisman: boolean;
  merit: boolean;
  meritDonation?: boolean;
  terrace: { fruitShop: boolean; treasureDisplay: boolean; grid664: boolean };
  harvest: { manual0051: boolean; quick0051: boolean };
};

export const CLOSED_FARM_V2_CAPABILITIES: FarmV2Capabilities = {
  linlang: { commerce: false, display: false, growth: false, sale: false, purchase: false },
  friends: { oneClick: false, batch: false },
  talisman: false,
  merit: false,
  terrace: { fruitShop: false, treasureDisplay: false, grid664: false },
  harvest: { manual0051: false, quick0051: false },
};

export function parseFarmV2Capabilities(value: unknown): FarmV2Capabilities {
  if (!value || typeof value !== "object" || Array.isArray(value)) return CLOSED_FARM_V2_CAPABILITIES;
  const linlang = (value as { linlang?: unknown }).linlang;
  if (!linlang || typeof linlang !== "object" || Array.isArray(linlang)) return CLOSED_FARM_V2_CAPABILITIES;
  const flag = (key: string) => (linlang as Record<string, unknown>)[key] === true;
  const group = (value: unknown) => (value && typeof value === "object" && !Array.isArray(value)
    ? (key: string) => (value as Record<string, unknown>)[key] === true
    : () => false);
  const friends = group((value as { friends?: unknown }).friends);
  const harvest = group((value as { harvest?: unknown }).harvest);
  return {
    linlang: {
      commerce: flag("commerce"),
      display: flag("display"),
      growth: flag("growth"),
      sale: flag("sale"),
      purchase: flag("purchase"),
    },
    friends: { oneClick: friends("oneClick"), batch: friends("batch") },
    talisman: (value as { talisman?: unknown }).talisman === true,
    merit: (value as { merit?: unknown }).merit === true,
    ...((value as { merit?: unknown; meritDonation?: unknown }).merit === true &&
      (value as { meritDonation?: unknown }).meritDonation === true ? { meritDonation: true } : {}),
    terrace: {
      fruitShop: group((value as { terrace?: unknown }).terrace)("fruitShop"),
      treasureDisplay: group((value as { terrace?: unknown }).terrace)("treasureDisplay"),
      grid664: group((value as { terrace?: unknown }).terrace)("grid664"),
    },
    harvest: { manual0051: harvest("manual0051"), quick0051: harvest("quick0051") },
  };
}

export async function readFarmV2Capabilities(input: {
  baseUrl: string;
  launchToken: string;
  fetchImpl?: typeof fetch;
}): Promise<FarmV2Capabilities> {
  const doFetch = input.fetchImpl ?? (typeof fetch === "function" ? fetch : null);
  if (!doFetch) return CLOSED_FARM_V2_CAPABILITIES;
  const base = input.baseUrl.endsWith("/") ? input.baseUrl : `${input.baseUrl}/`;
  try {
    const response = await doFetch(`${base}farm/v2/capabilities`, {
      headers: { authorization: `Bearer ${input.launchToken}` },
      cache: "no-store",
    });
    if (!response.ok) return CLOSED_FARM_V2_CAPABILITIES;
    return parseFarmV2Capabilities(await response.json());
  } catch {
    return CLOSED_FARM_V2_CAPABILITIES;
  }
}

export function useFarmV2Capabilities(input: { baseUrl: string; launchToken: string }): FarmV2Capabilities {
  const [capabilities, setCapabilities] = useState<FarmV2Capabilities>(CLOSED_FARM_V2_CAPABILITIES);
  useEffect(() => {
    let live = true;
    void readFarmV2Capabilities(input).then(next => {
      if (live) setCapabilities(next);
    });
    return () => {
      live = false;
    };
  }, [input.baseUrl, input.launchToken]);
  return capabilities;
}
