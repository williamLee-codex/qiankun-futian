# Local SQL contract checks

Runs migrations 0015–0017, 0020 and 0021 on a real PostgreSQL engine
(`@electric-sql/pglite`, WebAssembly) and asserts the transaction contracts
without Neon credentials or a Docker daemon:

    mkdir -p /tmp/pgqa && cd /tmp/pgqa && npm init -y && npm i @electric-sql/pglite
    cp <repo>/qa/local-sql-contracts/terrace-merit-contracts.mjs .
    FARM_MIGRATIONS=<repo>/lib/db/migrations node terrace-merit-contracts.mjs

Covered: 仙果寶閣 order dedupe by request id, weekly stock caps, piece
ownership on order, 仙緣珍藏 slot edits, 功德殿 ledger replay, 任務事件
dedupe, and `authenticated` having no access to the merit ledger.

Not covered: the Neon-only guards in `qa/farm-friend-isolated-neon/`, wallet
debits (the merit ledger records merit only; a debit needs the bank line), and
the API layer. Add `@electric-sql/pglite` to a scratch directory, never to this
repository's lockfile.
