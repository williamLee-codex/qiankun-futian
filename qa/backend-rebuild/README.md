# Farm V2 backend reconstruction baseline

- Production reference: 0051, Vercel deployment dpl_4g81ShYviEPA1A6CqNw7EhAX85cu.
- Verified owner archive: 0051-api-candidate-dist.tar.gz, SHA-256 901f5bfb7472aedbbaf9b77408aecf5d6e5d9129cafc92e2dbfa45ae3a0b0e5b. Do not use it as maintained source or install it on production.
- Latest full source integration baseline: 72d46b23e9f45d37bc6630c9b775126bcbe56958. Audit this branch without changing the integration branch.
- Run the inventory locally: `node qa/backend-rebuild/route-inventory.mjs <extracted 0051 serverless.mjs> <rebuilt serverless.mjs> <out.json>`. Requires both packages and their sidecars. It disables sockets and fetch before loading either build; it does not listen, call handlers, or access any database.
- The 46 vs 35 counts are unique method/route-pattern pairs, not feature completion. Conditional runtime behavior, mount paths, response shapes, permission checks, side effects, readiness, and rollback need separate evidence. A matching route name is not parity.
- Readiness differences in the 0051 package include the dedicated runtime role, consumable ledger, protection and double-harvest tables, and recurring task claim/event tables. Verify the audited build and schema separately; never turn a missing dependency into a passing readiness signal.
- Preserve existing roles, asset receipts, rollback artifact and deployment, and database schema compatibility. No validation with production users or mutation credentials.
