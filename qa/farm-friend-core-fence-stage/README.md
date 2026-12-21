# Disposable Core membership fence

This is an opt-in SQL rehearsal, not a Core migration, a route, or an activation. It only installs in `farm_core_friend_fence_stage` over IPv4 loopback, using an explicit per-session marker, and it exposes a single private function to a NOLOGIN staging service role. The application never calls it. The proof reads the original Core SQL directly from reviewed commit `0b617d2e`: the 0022 friendship definition and complete migrations 0125, 0126, 0127, 0131. Other identity/wallet/session table shapes in the proof are synthetic prerequisites with no external services or players.

The private BEGIN selects exactly 30 ASSIST or 50 BORROW distinct, active mutual members at the current Taipei farm day, including the target. It takes 0131's existing canonical pair keys in a stable order, then ordered paid identity keys, using nonblocking transaction locks. It rechecks every chosen edge and active identity under those locks. Same-actor staged operations do not overlap. It creates the original two-party grant and private witness records in the same transaction. Relationship/identity changes consult the witness only while the original Core grant is OPEN. They share the same keys, and neither the claim nor sidecar writes wait on new keys. They fail closed outside READ COMMITTED because a fixed old transaction snapshot could miss a newly installed witness. Existing ordinary pair BEGIN/END and strict Core request schema are untouched.

A witness removal that would leave the batch without proof returns PostgreSQL `55P03` until the protected child finishes; unrelated non-witness edges can still change. After a committed drop below the threshold, the next new child BEGIN fails. Counting alone before a write is never treated as a fence. An expired app request or age of the grant never releases an OPEN witness. The original 0131 trigger releases it logically only when both original paid authorization rows are settled (normal End or existing recovery). The proof verifies one-half settlement remains fenced, both halves release, old OPEN stays fenced, and ordinary operations retain pair-only behavior.

Run `node qa/farm-friend-core-fence-stage/proof.cjs` with `MODS` pointing to local dependencies, `CORE_FENCE_SOURCE` to the preexisting Core checkout, `CORE_FENCE_STAGE_PORT` in 56000–56999, and `CORE_FENCE_FIXTURE=disposable-loopback` on a fresh stopped synthetic PostgreSQL copy started only on loopback. Supply only a disposable postgres login. This proof deliberately does not authorize a future Core cutover: a reviewed route-side flag, protected identity binding, real settlement/reconciliation audit and agreed handling of witness disability/removal contention would still be required.

## Crash release, without time-based expiry

`crash-release.mts` runs two genuine loopback PostgreSQL databases. It uses the original full Core authority SQL above alongside the actual Farm `runFarmV2IdempotentMutation`, `assertFarmAuthorityFence` and operator `fenceFarmAuthorization`, without changing their logic. The domain test writes a single synthetic marker and exact durable receipt in the same Farm transaction. This is proof of cross-service ordering, not a hosted service run.

1. An in-flight child holds Farm authorization rows FOR SHARE. Operator reconciliation cannot fence the rows or reach Core until that transaction settles. If it commits, the exact COMPLETED receipt and one write survive. If the End acknowledgement is lost, retry the same audited case. Re-read the receipt for user-visible outcome; never reissue the child.
2. With no receipt, first commit the local Farm FENCED state for the actual operation. Only then call the existing Core End for that half. One half never releases witness membership. Fencing both halves leaves no new Farm mutation possible, and the original Core trigger releases the witness logically after both paid permits settle. A delayed Core Begin after prior End tombstones also fails.
3. A separate disposable negative control shows why age-based Core cleanup is unsafe: direct Core End releases the witness, but a delayed Farm transaction can still commit while the Farm pair remains OPEN. An empty receipt query by itself does not prove that no Farm write can arrive later.

Old records may be reconciled with the existing operator primitive, not expired by the database. There is no checked-in paired operator job/route consuming the witness claims. Until an audited operator run can reach the trusted Farm database and confirm the precise operation IDs (or the live child finishes normally), both friendship removal and identity moderation for a selected witness must be kept fail-closed. Least-risk future operational integration requires paired discovery and retry on the exact IDs, verifiable Farm fence before each Core End, audit records, and explicit escalation if either store is unavailable; no TTL can substitute for this ordering.

To run the crash proof use the same PostgreSQL loopback harness as above, also set `FRIEND_STAGE_ROOT` to this checkout, bundle `crash-release.mts` with esbuild (Node CJS, `@workspace/db` alias to `lib/db/src/index.ts` and local dependency path), then run with Node. The synthetic fixture creates fresh disposable Core and Farm databases; do not run against a live instance.

## Explicit saved-pair private recovery proof

`recover-staged-pair.ts` is invoked only by the local proof. No worker, route, or scheduled expiry is installed. It requires the explicit stage opt-in, all three isolated database names on IPv4 loopback, a private operator label/evidence, and an already-persisted Core claim. It cross-checks the actor, target, both permits, action, day, parent ID and deterministic child ID against the durable Core claim, staged Farm plan and both native Farm attempts. Missing/uncertain/mismatched evidence refuses release.

It locks both matching Farm users in the original order, locks the exact attempt rows and atomically commits both local fences. Inside that transaction it classifies only an exact completed public receipt as replay; absence is a no-write outcome after fencing, not evidence before fencing. It then calls the existing audited operator primitive for each exact participant, with Core End authenticated via the existing Core service role on the isolated DB. A failed/lost End remains unconfirmed and is retried with the same case ID in the next explicit invocation; an acknowledged half is not submitted again. It does not declare success until native Core shows both original paid permits settled and the original friend operation settled. This does not discover old pairs, authorize public moderation, or guarantee recovery during an outage of either store.

## Unmounted batch gateway contract

The gateway authenticates the trusted Farm service and qiankun-futian actor,
then binds the deterministic child key, parent, target, operation IDs and farm
day. The SQL fixture acknowledges a held membership witness in the same
transaction that writes the claim. A pair-only reply is not authority. A lost
acknowledgement never triggers End; use existing saved-pair recovery after
committing the Farm-side fence.

Existing Core 0127 makes core.users.auth_user_id immutable. Core 0126 and the
staged hooks account for active edges, Auth ban/delete and Core status/delete.
An actual release still requires the administrative maintenance audit, dedicated
bridge wiring and paired operator recovery. Run Vitest with
staged-batch-membership-gateway; route I/O there is injected, not hosted.