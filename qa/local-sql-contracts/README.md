# Local SQL contract checks

Runs migrations 0004 (bank, read only for the drift check), 0015–0017, 0020,
0021 and 0022 on a real PostgreSQL engine (`@electric-sql/pglite`,
WebAssembly) and asserts the transaction contracts without Neon credentials or
a Docker daemon:

    mkdir -p /tmp/pgqa && cd /tmp/pgqa && npm init -y && npm i @electric-sql/pglite @electric-sql/pglite-socket pg
    cp <repo>/qa/local-sql-contracts/*.mjs .
    FARM_MIGRATIONS=<repo>/lib/db/migrations node terrace-merit-contracts.mjs
    FARM_MIGRATIONS=<repo>/lib/db/migrations node merit-donation-concurrency.mjs

`terrace-merit-contracts.mjs` covers 仙果寶閣 order dedupe by request id,
weekly stock caps, piece ownership on order, 仙緣珍藏 slot edits, 功德殿
donation debit + merit entry, replay and conflict handling, insufficient
balance rollback, the bank ledger's own guards, 任務事件 dedupe, and what the
`authenticated` and `farm_v2_runtime` roles may reach. It also asserts that
0022 changed `farm_v2_bank.post_coin` only by adding its own debit reason.

`merit-donation-concurrency.mjs` opens two real client sessions on one engine
(`pglite-socket`) and asserts that competing donations cannot overdraw, and
that the same request id from both sessions debits once.

Not covered: the Neon-only guards in `qa/farm-friend-isolated-neon/`, and the
API layer. Add these packages to a scratch directory, never to this
repository's lockfile.
