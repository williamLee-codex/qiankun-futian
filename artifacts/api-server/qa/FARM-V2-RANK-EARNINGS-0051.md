# Farm V2 0051 rank earnings reconstruction
Reference: 0051 rollback serverless.mjs SHA-256 8fa63af1b44611d412145131a77bf8979f4e70b63be1fd59fc346535689a2167; original functions also match 0026 and 0030 compiler outputs. This is maintainable equivalent source, not the recovered original Git object.

Run: tsx artifacts/api-server/qa/farm-v2-rank-earnings-parity-0051.mts PATH_TO_SERVERLESS_MJS

The default-off calculation and private symbol tagging are separate from DB ingestion. Once a transaction has private evidence, the original transaction acquires shared advisory lock (1712211002,17408) before storing all private receipt keys. HTTP return is the original response; completed replay strips all three internal keys. Keep the write and lock in the same transaction. Do not wire just manual harvest: the original captures manual/quick, farmer settlement, assist, instant harvest and coin exchange. No call sites, migrations, roles, threshold, payout or cron are changed here.

Independent native PostgreSQL 18 proof used the exact 0025 owner-only drain and passed pause, pending, pre-finalization fence, malformed duplicate evidence, single import, replay, ACL, and post-import finalization. The 0024 canonical role revocation is broader than the 0025 preview role substitution. This proof and the source parity tests cover separate boundaries, not yet the combined route/transaction-to-drain lifecycle. Backout of this helper-only commit needs no database cleanup.
