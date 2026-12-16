# B10 scoped transaction contract (PostgreSQL 16)

Baseline: `035648d1` on `codex/farm-v2-final-parallel-20261216`. The three scoped migrations are byte-equivalent between `ba889f0` and this baseline; the latter changes mail and the platform map, not these ledgers.

Run `psql -X -f qa/farm-contract-pg16/contracts.sql` as owner on a **new disposable** PostgreSQL 16 database named `farm_contract_pg16`, listening only on 127.0.0.1. The script validates its connection before creating the fixture role; its transactions make rollback and denial cases explicit. Run without the flag to reproduce the baseline receipt mismatch (TREASURE_REPLAY_SHAPE); run with -v candidate=1 against a fresh database and fixture role to verify the forward-only review SQL. Stop/discard the cluster after the test. The review SQL is unregistered; migration 0016 remains untouched.

* Fruit: catalog, balance, cap, isolation, and replay for the order ledger. No approved reward-fulfillment bridge is provided by migration 0015: it records spending but does not grant inventory, nor does purchase of a piece populate migration 0016 ownership.
* Treasure: ownership, duplicate slot rules, removal, and identical replay response. The fix changes the persisted snapshot rather than widening ACLs.
* Merit: ledger replay and isolation, and rejection when the bank balance provider is absent. Debit, merit record, and realm reward issuance are not proven as one real transaction. Do not activate the payment path without approved wallet and reward contracts.
* All three runtime paths remain gated by the existing RLS contract: the migrations enable RLS and have no row policies for the ordinary runtime role. The test refuses to treat owner execution as a runtime pass. No role bypass, fake wallet, fake reward grants, or production connection is used.
## Treasure RPC execute fence

On a fresh disposable loopback PostgreSQL 16 database, run
`psql -X -v candidate=1 -f qa/farm-contract-pg16/treasure-execute-acl.test.sql`.
Without `candidate`, the preexisting PUBLIC / fixture direct grants reproduce
`TREASURE_UNAUTHORIZED_EXECUTE`. With it, the external roles are denied while
the original runtime execute grants and RLS remain unchanged. The forward-only
SQL refuses authority or inherited-grant drift and does not grant or enable
runtime writes.

The route derives the actor from authenticated server state, but the database
RPC arguments are UUIDs passed by one shared runtime role. No per-actor
database context is established by this route. Introducing a SECURITY DEFINER
RPC that trusts those arguments, or giving the shared role broad row policies,
would replace an enforced denial with an unproven actor boundary. The review
therefore deliberately leaves runtime ownership reads/writes blocked; wiring a
verifiable actor context belongs to the transaction-authority owner.