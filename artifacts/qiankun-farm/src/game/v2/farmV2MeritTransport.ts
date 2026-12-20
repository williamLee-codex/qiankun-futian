import { FarmV2ApiError } from "./farmV2ApiClient.ts";
import type {
  MeritCandidateTransport, MeritCommitResult, MeritWorkshopQuote, MeritWorkshopSnapshot,
} from "./farmV2MeritContract";

const messages: Record<string, string> = {
  MERIT_WALLET_INSUFFICIENT: "仙幣不足，無法捐獻",
  MERIT_AMOUNT_INVALID: "捐獻數量不正確",
  MERIT_SPECIES_INVALID: "山脈種類不正確",
  MERIT_MOUNTAIN_TAKEN: "此山脈已種植",
  MERIT_CLOSED: "功德殿尚未開放",
  MERIT_FARM_IDENTITY_REQUIRED: "請先由農場入口登入",
  MERIT_UNAVAILABLE: "功德殿暫時無法使用",
};
export function meritErrorText(error: unknown): string {
  const code = error instanceof FarmV2ApiError ? error.code : error instanceof Error ? error.message : "";
  return messages[code] ?? "操作失敗，請稍後再試";
}

export function meritTransport(
  request: (path: string, method: "GET" | "POST", body?: unknown) => Promise<unknown>,
  newRequestId: () => string,
): MeritCandidateTransport {
  const invalid = () => new Error("MERIT_RESPONSE_INVALID");
  const snapshot = (raw: unknown): MeritWorkshopSnapshot => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw invalid();
    const value = raw as Record<string, unknown>;
    if (typeof value.merit !== "string" || typeof value.realm !== "number" ||
        !Array.isArray(value.realms) || !Array.isArray(value.history) || !Array.isArray(value.mountains))
      throw invalid();
    return value as unknown as MeritWorkshopSnapshot;
  };
  return {
    state: async () => snapshot(await request("farm/v2/merit", "GET")),
    quote: async (amount: number): Promise<MeritWorkshopQuote> => {
      const raw = await request("farm/v2/merit", "POST", { kind: "quoteMeritDonation", amount });
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw invalid();
      const value = raw as Record<string, unknown>;
      if (value.amount !== amount || typeof value.eligible !== "boolean") throw invalid();
      return value as unknown as MeritWorkshopQuote;
    },
    commit: async (command: Parameters<MeritCandidateTransport["commit"]>[0]): Promise<MeritCommitResult> => {
      const raw = await request("farm/v2/merit", "POST",
        command.kind === "plantMountain"
          ? { kind: "plantMountain", species: command.species, requestId: newRequestId() }
          : { kind: "donateMerit", amount: command.amount, requestId: newRequestId() });
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw invalid();
      const value = raw as Record<string, unknown>;
      if (value.status !== "committed") throw invalid();
      return {
        status: "committed",
        meritGain: typeof value.meritGain === "number" ? value.meritGain : undefined,
        newRealms: Array.isArray(value.newRealms) ? value.newRealms as number[] : undefined,
      };
    },
  };
}
