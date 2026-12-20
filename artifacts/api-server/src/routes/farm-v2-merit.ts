import type { IRouter } from "express";
import {
  meritState, quoteMeritDonation,
  type MeritDonation, type MeritMountain,
} from "../lib/farm-v2-merit";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const knownErrors = new Set([
  "MERIT_AMOUNT_INVALID", "MERIT_WALLET_INSUFFICIENT", "MERIT_SPECIES_INVALID",
  "MERIT_MOUNTAIN_TAKEN", "MERIT_REQUEST_CONFLICT", "MERIT_LEDGER_INVALID", "MERIT_TIME_INVALID",
]);

type Command =
  | { kind: "meritState" }
  | { kind: "quoteMeritDonation"; amount: number }
  | { kind: "plantMountain"; species: number; requestId: string }
  | { kind: "donateMerit"; amount: number; requestId: string };

function command(input: unknown): Command {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("MERIT_INPUT");
  const value = input as Record<string, unknown>;
  const amount = value.amount;
  const requestId = value.requestId;
  const keys = Object.keys(value).sort().join(",");
  if (value.kind === "meritState" && keys === "kind") return { kind: "meritState" };
  if (value.kind === "quoteMeritDonation" && keys === "amount,kind") {
    if (typeof amount !== "number") throw new Error("MERIT_INPUT");
    return { kind: "quoteMeritDonation", amount };
  }
  if (typeof requestId !== "string" || !uuid.test(requestId)) throw new Error("MERIT_INPUT");
  if (value.kind === "plantMountain" && keys === "kind,requestId,species") {
    if (typeof value.species !== "number") throw new Error("MERIT_INPUT");
    return { kind: "plantMountain", species: value.species, requestId: requestId.toLowerCase() };
  }
  if (value.kind === "donateMerit" && keys === "amount,kind,requestId") {
    if (typeof amount !== "number") throw new Error("MERIT_INPUT");
    return { kind: "donateMerit", amount, requestId: requestId.toLowerCase() };
  }
  throw new Error("MERIT_INPUT");
}

export type MeritRouteDeps = {
  wallet(actor: string): Promise<number>;
  donations(actor: string): Promise<readonly MeritDonation[]>;
  mountains(actor: string): Promise<readonly MeritMountain[]>;
  /** Bind only an independently verified debit, entitlement and receipt transaction. */
  commitMerit?(actor: string, command: Extract<Command, { kind: "plantMountain" | "donateMerit" }>): Promise<unknown>;
  ownership(actor: string): Promise<import("../lib/farm-v2-merit").MeritOwnership>;
  enabled(): boolean;
  now(): number;
};

/** Mounted only after the Farm V2 launch identity guard. */
export function mountFarmV2Merit(router: IRouter, deps: MeritRouteDeps) {
  router.all("/farm/v2/merit", async (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    const actor: unknown = res.locals.authenticatedUserId;
    if (typeof actor !== "string" || !uuid.test(actor) || res.locals.authenticatedAppId !== "qiankun-futian") {
      res.status(403).json({ error: "MERIT_FARM_IDENTITY_REQUIRED" }); return;
    }
    if (!deps.enabled()) { res.status(503).json({ error: "MERIT_CLOSED" }); return; }
    if (req.method !== "GET" && req.method !== "POST") { res.status(405).json({ error: "MERIT_METHOD" }); return; }
    try {
      const at = deps.now();
      if (req.method === "GET") {
        // The hosting rewrite can add route metadata to query. This read accepts no
        // parameters: the session alone determines whose data is returned.
        res.json(meritState({ donations: await deps.donations(actor), mountains: await deps.mountains(actor), ownership: await deps.ownership(actor), at }));
        return;
      }
      const parsed = command(req.body);
      if (parsed.kind === "plantMountain" || parsed.kind === "donateMerit") {
        if (!deps.commitMerit) {
          res.status(503).json({ error: "MERIT_TRANSACTION_UNAVAILABLE" }); return;
        }
        const receipt = await deps.commitMerit(actor, parsed);
        if (!receipt || typeof receipt !== "object" || Array.isArray(receipt) ||
            (receipt as Record<string, unknown>).status !== "committed") {
          res.status(503).json({ error: "MERIT_TRANSACTION_UNAVAILABLE" }); return;
        }
        res.json(receipt); return;
      }
      const donations = await deps.donations(actor);
      if (parsed.kind === "meritState") {
        res.json(meritState({ donations, mountains: await deps.mountains(actor), ownership: await deps.ownership(actor), at })); return;
      }
      const wallet = await deps.wallet(actor);
      res.json(quoteMeritDonation({ amount: parsed.amount, wallet, donations, at }));
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      const code = [...knownErrors].find(candidate => message.includes(candidate));
      if (code) { res.status(409).json({ error: code }); return; }
      if (message === "MERIT_INPUT") { res.status(400).json({ error: message }); return; }
      res.status(503).json({ error: "MERIT_UNAVAILABLE" });
    }
  });
}
