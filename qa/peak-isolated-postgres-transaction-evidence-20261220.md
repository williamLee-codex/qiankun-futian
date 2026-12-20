# Peak reward isolated PostgreSQL execution evidence — 2026-12-20

Scope: original source SQL, isolated in-memory PostgreSQL 19.0/PGlite 0.6.3, no connection to any live database during execution. The source catalog was inspected read-only, not modified. Only synthetic UUIDs and synthetic player records were inserted locally. No product migration, release switches, or service configuration changed.

- Original capture function source SHA-256 previously verified against the candidate: `2867bc16641e92362c74ca75832f4d630b5cc015818411449e813ffe47c88f26`.
- Schema: 35 target tables reconstructed from catalog columns; 181 constraint catalog entries (one deferred trigger entry not installed as a constraint); five additional dependency tables; minimal synthetic auth.users/core.subjects and JWT-sub fixture. Source functions were installed unchanged, including actual `inbox_action`, `rank_inbox_grant`, `core_wallet_apply_transaction`, `core_crystal_policy_guard`, frozen mail queue, bank guards and rank append-only triggers. Only relevant available triggers were installed, with unrelated feature configs inactive in the fixture. No remote auth session or HTTP endpoint was emulated as a successful login.
- Executed seven permanent rank tracks through `public.farm_v2_note_peak_state` with valid synthetic dual permits and explicit test eligibility. Queue separately called with each eligible delivery key (not cron runner).
- Auth context for claims: PostgreSQL session JWT subject from synthetic accounts A/B; actual auth.uid SQL, actual inbox feed and ownership checks. No real OAuth browser/session test.

Actual process output:
```
PASS original schema initialized
PASS seven ranks recorded from genuine source function
PASS capture replay
PASS seven actual Core messages; replay produces same ids
PASS other account cannot claim
PASS forced crystal overflow rolls back coin, grant and claim marker 22003
CLAIM { failed: 0, status: 'claimed', claimed: 7, pendingCount: 0 }
PASS actual grants: 2100 coins, 35 free crystals, 70 sand, 70 jade, 7 badges, 7 decorations
PASS replay no repeat credit
PASS test transaction rolled back
```

Overflow failure was induced in isolated wallet only by placing free crystal balance at int32 max. Failure left zero Farm ledger entries, Core ledger entries, grants and claimed markers. Restoring the synthetic balance allowed all seven claims. Final outer rollback yielded zero messages and zero wallet ledger entries. Replay left coin balance and Core ledger count unchanged (7).

Artifact SHA-256 (local fixture only; do not use as production migration):
- fixture.json: b79162296cfc3e884c3b3ffa8ab1c2b5c9388af1d609b865fc1e6ef0bb8e0886
- verify.mjs: 378acee7d4cb80946c15843030c5948938ae28a652662a9f570669924ba8f5bc
- isolated execution log: c3ae0adf7f1b2575917cbe94f3f165009303c0eea811f8b15ad24e2256231ebc

Remaining gates: multi-connection concurrent claims in standalone Postgres, exact full trigger/RLS/grant parity, maintenance scheduling, authenticated candidate browser HTTP claim, environment and temporary credential cleanup. This is real SQL transaction verification, not a release authorization. No formal deployment or production database mutation performed.
