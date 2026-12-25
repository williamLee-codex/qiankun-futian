# Recovery sweep on Vercel Cron

The recovery sweep moves from the GitHub Actions schedule to the existing
`qiankun-farm-v2-api` project (`prj_0QZ4HyWNmMYkb1pgB4QJnTTDjmLL`). No new
project, no new paid service, no change to the recovery mechanism itself.

## 1. What changed

| File | Change |
| --- | --- |
| `vercel.json` | one cron entry, `3,33 * * * *` → `/api/farm/v2/recovery/sweep`. The daily `0 3 * * *` entry and all other entries are untouched |
| `artifacts/api-server/src/routes/farm-v2.ts` | the sweep handler authorizes through the shared policy instead of comparing one environment variable with `!==` |
| `artifacts/api-server/src/lib/farm-v2-recovery-sweep-auth.ts` | new: `CRON_SECRET` and `FARM_V2_RECOVERY_CRON_SECRET`, constant-time, fail closed |

`runFarmV2RecoverySweep({ limit: 20 })` is called exactly as before. The task
table, the lease, the retry backoff and the compensation claim row are not
touched.

## 2. Why the schedule is safe

Vercel documents cron delivery as best effort: a run can be missed, and the same
scheduled run can be invoked more than once. Vercel asks for idempotent,
reconciliation-based handlers with unique IDs and a lock. The sweep already is
that:

| Vercel's requirement | Where it is satisfied |
| --- | --- |
| Reprocess outstanding work since the last run | every run claims whatever `farm_v2_recovery_task` rows are due |
| Unique IDs for work already handled | `UNIQUE (user_id, request_id)` on `farm_v2_recovery_task` |
| A lock against concurrent runs | `farm_v2_claim_recovery_tasks` uses `FOR UPDATE SKIP LOCKED` plus a lease; `farm_v2_finish_recovery_task` requires `lease_expires_at > now()` |
| Duplicate runs must not double-credit | `farm_v2_coin_compensation` holds one claim row per `(user_id, request_id, wallet_scope)`; a second caller reads the first row and returns `duplicate` |
| Missed runs must not lose work | the next tick is 30 minutes away, the daily `0 3 * * *` entry remains, and `POST` with `x-farm-recovery-key` still repairs on demand |

Vercel does not retry a failed invocation. That is why the retry policy stays in
the queue (`max_attempts=8`, backoff `30s·2ⁿ`, capped at `3600s`) and not in the
trigger.

Cadence trade-off, worst case when every attempt fails:

| | 10 min tick | 30 min tick |
| --- | --- | --- |
| first retry | ≤ 10 min | ≤ 30 min |
| attempts exhausted | 110 min | 240 min |

No numeric recovery deadline exists in the schema, the queue or the runbook; the
only bound is `max_attempts = 8`. Player-visible recovery never waits for a
sweep: a charge whose answer was lost is compensated inside the request, and a
player retry reuses the original idempotency key and is served from the journal.

## 3. Cost

Vercel Pro has no included per-resource allowance; usage draws on the $20 monthly
credit, then on-demand. Rates for the project's region, `sin1`:

| Resource | Rate |
| --- | --- |
| Invocations | $0.60 per 1,000,000 |
| Active CPU | $0.16 per CPU-hour |
| Provisioned Memory | $0.0133 per GB-hour |

| Calls/month | Duration | Active CPU | Monthly cost |
| --- | --- | --- | --- |
| 1,440 (48/day, the 30-minute entry) | 0.3 s | 10 % | $0.006 |
| 1,440 | 0.6 s | 25 % | $0.017 |
| 1,440 | 1.0 s | 25 % | $0.028 |
| 1,470 (adds the daily `0 3 * * *`) | 0.6 s | 25 % | $0.017 |

The whole project's cron load — chaos mail 8,928, recovery 1,470, rank 30,
terrace 26 — is about **$0.12/month**, so the recovery sweep is roughly 14 % of a
figure that is already inside the credit. Nothing new is purchased and no budget
line changes.

The same 1,470 runs on GitHub Actions cost **$8.82/month** once the repository is
private, and the old 10-minute cadence had a ceiling of **$25.92/month**. This
migration removes that exposure instead of reducing it.

`3,33 * * * *` needs Pro or Enterprise. A Hobby team cannot deploy it: Vercel
rejects any cron that runs more than once a day with
`Hobby accounts are limited to daily cron jobs`. The project already ships
`*/5 * * * *` for chaos mail, which only a Pro team can deploy, so the existing
plan already covers this entry.

## 4. Before the deployment that carries this

1. Confirm `CRON_SECRET` exists in the production environment variables of
   `qiankun-farm-v2-api` and is at least 16 characters. A deployment keeps the
   value it was built with, so set it first; editing it later changes nothing
   until the next deployment.
2. Confirm it without printing the value. Every cron endpoint already reads
   `CRON_SECRET`, so one status code answers the question:

   ```bash
   curl -s -o /dev/null -w '%{http_code}\n' \
     -H "Authorization: Bearer $CRON_SECRET" \
     https://qiankun-farm-v2-api.vercel.app/api/farm/v2/chaos/mail/sweep
   ```

   `200` means the variable is set and matches the deployed build; `403` means it
   is missing or different. This runs one chaos-mail sweep, which is idempotent
   and runs every five minutes anyway. The recovery sweep answers the same
   question only after the deployment that carries this change, because the old
   build compares `FARM_V2_RECOVERY_CRON_SECRET` instead.
3. Keep `FARM_V2_RECOVERY_CRON_SECRET` set; it still authorizes the manual entry.
4. Deploy with the normal release path. Do not add a separate deployment for this
   change.

## 5. Acceptance

Run these against the production deployment that carries the change.

1. **Trigger record.** Open the project's Cron Jobs tab under Schedules and
   confirm `/api/farm/v2/recovery/sweep` lists `3,33 * * * *` next to the daily
   `0 3 * * *`, then confirm an invocation appears at the next `:03` or `:33`.
   `View Logs` shows the response body of each run.

   The tab must list **six** entries in total. A `fix/*` branch carries a
   narrowed `vercel.json` with only the daily recovery entry, so a deployment cut
   from one of those drops rank settlement, chaos mail and both terrace hunts.
   If the tab shows fewer than six, stop and redeploy from the release line.
2. **Authorization.** Without a credential the endpoint must answer
   `403 {"error":"RECOVERY_SWEEP_FORBIDDEN"}`:

   ```bash
   curl -s -o /dev/null -w '%{http_code}\n' \
     https://qiankun-farm-v2-api.vercel.app/api/farm/v2/recovery/sweep
   ```

   With the bearer it must answer `200` and a sweep result:

   ```bash
   curl -s -H "Authorization: Bearer $CRON_SECRET" \
     https://qiankun-farm-v2-api.vercel.app/api/farm/v2/recovery/sweep
   ```

   A wrong secret must still answer `403`.
3. **Execution result.** The body of a healthy run is
   `{"claimed":n,"done":n,"retried":n,"abandoned":n,"failed":n}`. `claimed` is the
   number of due tasks the run took, so a quiet period legitimately reports all
   zeros.
4. **No duplicate credit.** After the first scheduled runs:

   ```sql
   SELECT count(*) FROM farm_v2_coin_compensation
    WHERE status = 'claimed' AND claimed_at < now() - interval '10 minutes';
   ```

   must be `0`, and no `(user_id, request_id, wallet_scope)` may hold two rows.
5. **Lease release.** `SELECT count(*) FROM farm_v2_recovery_task WHERE lease_expires_at IS NOT NULL`
   returns to the number of tasks a run is actually holding, not a growing pile.

## 6. Removing the GitHub Actions schedule

Only after step 5 passes. The workflow keeps `workflow_dispatch` so the manual
repair entry survives; the `schedule:` block and the 30-minute cron from PR #33
are deleted at that point. Do not delete it earlier: it is the only automatic
trigger until the Vercel entry is proven.
