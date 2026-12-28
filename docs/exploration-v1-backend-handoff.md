# Exploration V1 isolated engineering candidate

- Source base c60d1f75623065b36f7e00106d0fc2cddb7859a8. Source tree from earlier unified safe candidate; NOT claimed to be full exact deployed source.
- Exact current prebuilt serverless SHA1 e1a7e822f3470e237d4ad42ee898f7820f180cc6; local additive generated overlay is attested separately. No old route or function replacement.
- Routes are registered under /farm/v2 and existing app mount supplies /api. Identity is verified by existing launch guard plus handler app/actor check, strict body and matching request UUID. No client-supplied actor/reward amount.
- New private schema with stable IDs and immutable receipts (runtime receives EXECUTE only, no direct table access), no cron. Existing consumable ledger and wallet local table used; choice stock isolated because earlier table has fixed item ID CHECK, projected via authoritative GET exploration and consumed atomically with existing warehouse.
- PostgreSQL row lock and pending asset plan checks follow existing released rank/earth voucher routine. The legacy workshop path checks reservation equality and refuses stale state; the atomic workshop uses same row lock. Exact production concurrency proof is still needed before release.
- Core crystal grant calls the existing same-database core_wallet_apply_transaction routine, whose result must explicitly report free amount and zero paid. If routine, topology, permission, receipt or any write is invalid, the database transaction aborts; no assumption of a cross-DB atomic transaction. Deploy/promotion requires confirming the actual current authoritative topology and migration compatibility in isolation; no fallback to approximate grant.
- Migration only creates new schema/tables/functions/grants, does not replace prior tables or routines; no rollback that deletes real claimed rights. Never execute against production without user authorization. If later used, forward fix or separately approved ledger-preserving reconciliation is required.
- Test fixture uses local disposable PostgreSQL/PGlite only; Core mock proves guard and transaction rollback but is not live proof. Native multi-session dblink section needs disposable PostgreSQL on local port 55439; do not run against an existing or production database.
- Reproduce route tests: node --experimental-strip-types --test artifacts/api-server/src/routes/farm-v2-exploration.node-test.mjs. Additive overlay: node build-exploration-overlay.cjs <worktree> <exact-base-serverless-file>, node --check exploration-serverless.local-candidate.mjs, node --test exploration-overlay.test.cjs.


## Verified local results
- HTTP module mock-router tests 4/4 pass, all 48 guides, 12 chests, 18 choices; exact prebuilt VM mount tests 2/2 pass; node --check passes.
- PGlite PostgreSQL engine in fresh in-memory instance: fixture, migration and assertions all PASS, 48 collection/replay, 12 claim/replay, 18 choice/replay/conflict, 730 gold/8 free/0 paid crystals/5 vouchers/6 talismans/10+10 materials, failure rollback, actor/ACL checks. No production data or live Core access.
- Initial sandboxed initdb stalled, then approved isolated native PostgreSQL 18 execution passed (see follow-up results). Production remains untested.
- Exact prebuilt local candidate SHA256 481cfe67af8a2fc2f77f6052ba8082018e5e4373a8bc871f5617bbf2d98fc63d; insertion 3864 bytes; removing it reproduces original byte-for-byte. No production change.

## Native multi-session proof (2026-12-28)
- Two fresh disposable native PostgreSQL 18 clusters, local-only 127.0.0.1:55439, fixture data only. Both completed and stopped; no external DB or service installation.
- Full fixture, migration, and SQL assertions rerun in second cluster: all PASS, including 48 collections/replays, 12 exact chest rewards/replays, 18 choice combinations/replays/conflicts, Core failure rollback, actor isolation and ACL.
- Two independent dblink requests for the same chest, different UUIDs: one claimed, one already_claimed, exactly one 10-coin credit.
- Two independent dblink same-guide requests with different UUIDs: pg_stat_activity observed both simultaneously waiting on the actual per-actor advisory lock before release; both return collected, exactly one persisted collection record.
- Two independent dblink choice requests using species 1 and 6 and one earth token: both observed waiting concurrently before release; exactly one redeemed, one missing_item, zero stock, one spend receipt, one warehouse pot equal to winning receipt.
- All native assertions passed under ON_ERROR_STOP=1; the temporary server shut down cleanly. This is real multi-session isolated proof, not production proof. No production behavior changed in this follow-up; only tests and evidence documentation.
