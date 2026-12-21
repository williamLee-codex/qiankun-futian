import { createOrdinaryChaosMailbox } from "./farm-v2-chaos-mail-0051";

type Mailbox = ReturnType<typeof createOrdinaryChaosMailbox>;

/** Release 0051: once mail is selected NEVER fall back to inventory credit. */
export async function ordinaryChaosClaim<T>(
  mailEnabled: boolean, userId: string, queue: Mailbox["queue"], legacyClaim: () => Promise<T>,
) {
  if (!mailEnabled) return { status: 200, body: await legacyClaim() };
  let result: Awaited<ReturnType<Mailbox["queue"]>>;
  try { result = await queue(userId); }
  catch { return { status: 503, body: {error:"FARM_ORDINARY_CHAOS_MAIL_UNAVAILABLE"} }; }
  if (result.status === "ineligible" || result.status === "unverified_identity")
    return {status:403, body:{error:"LAND_NOT_ACCESSIBLE"}};
  if (result.status === "busy")
    return {status:409, body:{error:"CONCURRENT_WALLET_OPERATION"}};
  if (result.status === "legacy")
    return {status:503, body:{error:"FARM_ORDINARY_CHAOS_MAIL_UNAVAILABLE"}};
  return {status:200, body:result};
}

export async function ordinaryChaosSnapshotFeatures(input: {
  localCoins: boolean; chaosCrystalMail: boolean; alreadyTracked: boolean; readMode: Mailbox["mode"];
}) {
  const ordinaryChaosDelivery = input.alreadyTracked && input.chaosCrystalMail
    ? await input.readMode().catch(() => "unavailable" as const)
    : undefined;
  if (!input.localCoins && !input.chaosCrystalMail && ordinaryChaosDelivery === undefined) return undefined;
  return {
    ...(input.localCoins ? {localCoins:true as const} : {}),
    ...(input.chaosCrystalMail ? {chaosCrystalMail:true as const} : {}),
    ...(ordinaryChaosDelivery === undefined ? {} : {ordinaryChaosDelivery}),
  };
}
