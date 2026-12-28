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
- Native Windows initdb stalled during shared_buffers probe, manually stopped only that task; two-connection dblink race defined but not executed. Do not treat full integration or multi-session native PG as accepted.
- Exact prebuilt local candidate SHA256 481cfe67af8a2fc2f77f6052ba8082018e5e4373a8bc871f5617bbf2d98fc63d; insertion 3864 bytes; removing it reproduces original byte-for-byte. No production change.
