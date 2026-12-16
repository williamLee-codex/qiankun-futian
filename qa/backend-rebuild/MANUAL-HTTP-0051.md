# Disposable manual HTTP proof on combined candidate 830a23c
Run PowerShell with dependencies containing pg, express, drizzle-orm, and esbuild:

    pwsh -File artifacts/api-server/qa/run-manual-http-native-0051.ps1 -OfficialPreviewDownload PATH_TO_UNCHANGED_0025_TXT -ProofNodeModules NODE_MODULES

Runner creates a random-port, loopback-only SCRAM PostgreSQL with exact historical 0025 intake schema; the test creates only a fixture plot table. It exercises actual Express/launch middleware with synthetic Core identity, actual combined spirit/batch input and owner engine/finalizer/receipt helpers, plus original intake. Production routing, paid-access network, app Drizzle table bindings and the production idempotency helper are not mounted. The harness orchestrates the transaction through direct disposable pg; existing codec QA covers the actual idempotency helper separately.

Spirit and talisman are off. Per actor, a stamped plot credits 18 crops with 48 carry and 30 points after the 15-crop newbie exclusion. Two actors with the same request key mutate only their own plots. Repeated requests/imports do not add scores/crops; the evidence does not leak; injected failure reverses the whole mutation; a deliberate armed call without the SQL fails and rolls back. Historic recovered double-harvest SQL depends on additional authenticated pending mutation, locked land and arm tables; no verification of the exact 0051 hosted SQL is claimed here.

## Historical armed compatibility (separate test)
From the original stopped synthetic PostgreSQL fixture:

    pwsh -File artifacts/api-server/qa/run-manual-http-historical-armed-0051.ps1 -OriginalStoppedFixture C:\Users\willi\farm-v2-dec09-double-pg -ProofNodeModules NODE_MODULES

The runner copies the stopped fixture to a fresh local folder, starts only that copy on a random loopback port, and always stops it. The HTTP test pins the original finish function body fingerprint dd6f6e070f9f8ffc6b023fa8bed38256 and uses the original auth/owner/land/consumable seeding and existing public tables, with no DDL. It inserts a PENDING HARVEST:1 mutation, locks the player then land, settles, calls original finish before updating land/player, then serializes the evidence under the shared ordering fence. Forced rollback restores the armed row and removes the uncommitted receipt. Armed lands yield 21 crops and 60 private rank points; unarmed lands yield 18 and 30; both retain 48 carry. Replays do not consume or deposit again and do not expose private fields. This historical test does not install or redirect the 0025 shadow importer to public tables. It is not evidence of the exact hosted 0051 SQL/grants, nor a production route mount.
