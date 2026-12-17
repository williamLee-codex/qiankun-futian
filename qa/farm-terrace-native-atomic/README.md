# Isolated atomic Terrace receipt/tap proof

Use an empty `farm_terrace_atomic_fixture` database on disposable PostgreSQL 16
bound to IPv4 loopback. Create local fixture roles `anon`, `authenticated`
and `farm_v2_runtime` as NOLOGIN. With `ON_ERROR_STOP=1`, apply the checked-in
grid-read, team-seats, live-counters, private-tap-lock and mutation-receipts
v1 up SQL in that order, followed by personal-score-receipts and clock-safe-tap v1 up SQL. Apply `setup.sql` in the same disposable database;
it refuses the wrong database, host, engine major or fixture owner.

Run `node qa/farm-terrace-native-atomic/proof.mjs` with
`TERRACE_ATOMIC_FIXTURE=disposable-loopback`, `TERRACE_PG16_PSQL` set to the
local psql binary path, and `TERRACE_PG16_PORT` and `PGPASSWORD` set to the
disposable instance values. Stop/discard that instance after the run.

The driver waits for PostgreSQL itself to report Session B blocked before
committing Session A in both races. Same-key replay must wait on the receipt
advisory lock; a different key instead waits on a native row lock and must
re-check tile state. Injected failure after receipt insert rolls back debit,
damage, personal score and receipt. After moving to another team, the exact old receipt
replays but cannot authorize a new hit or a changed-scope retry. A separate contention proof verifies the authority timestamp is sampled after both the team and actor score locks, not when the request entered.

The debit and single-point damage are fixture probes only. Nothing here
defines product damage or rewards, installs a runtime route, or connects a
live service.