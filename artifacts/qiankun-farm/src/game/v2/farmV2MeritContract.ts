export type MeritWorkshopCommand =
  | { kind: "meritState" }
  | { kind: "quoteMeritDonation"; amount: number }
  | { kind: "plantMountain"; species: number }
  | { kind: "donateMerit"; amount: number; month: string; coins: string; carry: number };

const kinds = ["meritState","quoteMeritDonation","plantMountain","donateMerit"] as const;
export const isMeritWorkshopKind = (kind: unknown): boolean => kinds.some(k => k === kind);

export function workshopReadFailure(error:unknown):"access"|"temporary"|"unknown" {
  const status=error&&typeof error==="object"&&"status" in error?error.status:null;
  if(status===401||status===403)return "access";
  if(status===502||status===503||status===504)return "temporary";
  if(error instanceof TypeError||
     error instanceof Error&&(error.name==="TimeoutError"||error.name==="AbortError"))return "temporary";
  return "unknown";
}

export function decodeMeritWorkshopCommand(input: unknown): MeritWorkshopCommand {
  const invalid = () => { throw new Error("INVALID_MERIT_COMMAND"); };
  if (!input || typeof input !== "object" || Array.isArray(input)) return invalid();
  const r = input as Record<string, unknown>;
  const exactly = (...keys: string[]) => Object.keys(r).length === keys.length && keys.every(k => Object.hasOwn(r,k));
  const amount = r.amount;
  if (r.kind === "meritState" && exactly("kind")) return { kind: r.kind };
  if (r.kind === "plantMountain" && exactly("kind","species") && typeof r.species === "number"
      && Number.isInteger(r.species) && r.species >= 1 && r.species <= 6) return { kind:r.kind,species:r.species };
  if (typeof amount !== "number" || !Number.isInteger(amount) || amount < 1 || amount > 2147483647) return invalid();
  if (r.kind === "quoteMeritDonation" && exactly("kind","amount")) return {kind:r.kind,amount};
  if (r.kind === "donateMerit" && exactly("kind","amount","month","coins","carry")
      && typeof r.month === "string" && /^[0-9]{4}-(0[1-9]|1[0-2])-01$/.test(r.month)
      && typeof r.coins === "string" && /^(0|[1-9][0-9]*)$/.test(r.coins)
      && typeof r.carry === "number" && Number.isInteger(r.carry) && r.carry >= 0 && r.carry < 100)
    return {kind:r.kind,amount,month:r.month,coins:r.coins,carry:r.carry};
  return invalid();
}


/** The API client has already matched the native receipt's request ID and amount.
 * Notify the caller only for a committed receipt. A failed read/notification
 * after settlement must not turn a successful donation into a retry prompt. */
export function notifyCommittedMeritDonation(receipt: unknown, onCommitted?: () => unknown): void {
  if (!receipt || typeof receipt !== "object" || Array.isArray(receipt) ||
      (receipt as { status?: unknown }).status !== "committed")
    throw new Error("FARM_MERIT_RECEIPT_INVALID");
  if (onCommitted) void Promise.resolve().then(onCommitted).catch(() => undefined);
}
export const MERIT_QUICK_DONATION_COINS = [100,500,1000,5000,10000] as const;
export type MeritLocation =
  | {screen:"farm"|"mountain"}
  | {screen:"merit";returnTo:"farm"|"mountain"};

export function openMeritLocation(current: MeritLocation): MeritLocation {
  return current.screen === "merit" ? current : {screen:"merit",returnTo:current.screen};
}

export function returnFromMeritLocation(current: MeritLocation): MeritLocation {
  return current.screen === "merit" ? {screen:current.returnTo} : current;
}

export type MeritWorkshopSnapshot = {
  merit:string; permanentAura:string; displayAura:number; totalAura:string;
  realm:number; month:string; monthCoins:string; carry:number;
  mountains:{
    species:number; displayed:boolean; held:number; available:number; planted:string;
    perPlantMerit:number; perPlantAura:number;
  }[];
  realms:{level:number;name:string;threshold:number;coins:number;sand:number;jade:number;crystals:number;glow:string;limited_preview?:string|null}[];
  history:{id:string;occurredAt:string;species:number|null;coins:number;merit:number;permanentAura:number;total:string}[];
};

export type MeritWorkshopQuote = {
  amount:number; wallet:number; remaining:number|null; gain:string; eligible:boolean;
  month:string; coins:string; carry:number;
};
export type MeritCommit = Extract<MeritWorkshopCommand,{kind:"plantMountain"|"donateMerit"}>;
export type MeritCommitResult = {status:"committed";meritGain?:number;auraGain?:number;newRealms?:number[]};
export type MeritCandidateTransport = {
  state:()=>Promise<MeritWorkshopSnapshot>;
  pendingPlantSpecies?:()=>readonly number[];
  pendingDonation?:()=>Extract<MeritCommit,{kind:"donateMerit"}>|undefined;
  quote:(amount:number)=>Promise<MeritWorkshopQuote>;
  commit:(command:MeritCommit)=>Promise<MeritCommitResult>;
};
