/**
 * The 自動開荒 schedule pass.
 *
 * One pass per day, driven by the existing scheduler: the candidates are players
 * the authority already considers entitled, opted in and still a member. Every
 * strike still goes through runAutoDaily -> auto_hit_run_at, which re-checks the
 * entitlement, the opt-in, the membership and the remaining quota inside the
 * transaction and refuses a second run of the same day.
 */
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const day = /^\d{4}-\d{2}-\d{2}$/;

export type AutoHitPlanStep = { layer: number; slot: number };
export type AutoHitCandidate = {
  teamId: string;
  actorId: string;
  day: string;
  plan: readonly AutoHitPlanStep[];
};
export type AutoHitRun = (candidate: AutoHitCandidate) => Promise<unknown>;

const obj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** A candidate is only usable when the whole plan is already approved data. */
export function parseCandidate(value: unknown): AutoHitCandidate | undefined {
  if (!obj(value)) return;
  const { teamId, actorId, day: dayKey, plan } = value;
  if (typeof teamId !== "string" || !uuid.test(teamId)) return;
  if (typeof actorId !== "string" || !uuid.test(actorId)) return;
  if (typeof dayKey !== "string" || !day.test(dayKey)) return;
  if (!Array.isArray(plan) || plan.length === 0 || plan.length > 64) return;
  const steps: AutoHitPlanStep[] = [];
  for (const step of plan) {
    if (!obj(step)) return;
    const { layer, slot } = step;
    if (typeof layer !== "number" || !Number.isInteger(layer) || layer < 1) return;
    if (typeof slot !== "number" || !Number.isInteger(slot) || slot < 1) return;
    steps.push({ layer, slot });
  }
  return { teamId: teamId.toLowerCase(), actorId: actorId.toLowerCase(), day: dayKey, plan: steps };
}

const statusOf = (value: unknown) => {
  if (!obj(value)) return "unconfirmed";
  const status = value.status;
  return typeof status === "string" && status.length > 0 && status.length <= 40 ? status : "unconfirmed";
};

export type AutoHitPass = {
  disabled?: true;
  ran: number;
  skipped: number;
  results: { teamId: string; actorId: string; status: string }[];
};

/**
 * `stillEligible` is asked again immediately before each run, so a player who
 * turns the switch off mid-pass is not struck. A failure for one player never
 * stops the rest of the pass.
 */
export async function runAutoHitSchedule(deps: {
  enabled: () => boolean;
  candidates: () => Promise<unknown>;
  run: AutoHitRun;
  stillEligible?: (candidate: AutoHitCandidate) => Promise<boolean>;
}): Promise<AutoHitPass> {
  if (!deps.enabled()) return { disabled: true, ran: 0, skipped: 0, results: [] };
  const listed = await deps.candidates();
  if (!Array.isArray(listed)) return { ran: 0, skipped: 0, results: [] };
  const results: AutoHitPass["results"] = [];
  let ran = 0;
  let skipped = 0;
  for (const raw of listed) {
    const candidate = parseCandidate(raw);
    if (!candidate) { skipped++; continue; }
    try {
      if (deps.stillEligible && !(await deps.stillEligible(candidate))) { skipped++; continue; }
      const status = statusOf(await deps.run(candidate));
      if (status === "ok" || status === "already_ran") ran++;
      else skipped++;
      results.push({ teamId: candidate.teamId, actorId: candidate.actorId, status });
    } catch {
      skipped++;
      results.push({ teamId: candidate.teamId, actorId: candidate.actorId, status: "unconfirmed" });
    }
  }
  return { ran, skipped, results };
}
