# Preview-only test-team publication

Review only. No hosted execution has been done. Confirm Neon console breadcrumb and server metadata identify only cool-heart-51218275 / br-billowing-star-bi0jjh9p / neondb and role is owner. Never run against production. Do not copy an active roster actor, deployment audience, team, or session. The fixed new actor is 27c600af-0d47-402f-bcb8-ad34679a2acc.

## Prerequisites, in order

1. Existing canonical base Farm DB and **real first launch** for the one new test actor. The publisher checks existing initialized player and exactly six land rows; never synthesizes wallet, land access, seed, or payment.
2. Review canonical migration order (exact branch files): `terrace-grid-read-v1-up.sql`, `terrace-team-seats-v1-up.sql`, `terrace-live-counters-v1-up.sql`, `terrace-private-tap-lock-v1-up.sql` (private geometry table only), `terrace-grid-seat-authority-v1-up.sql`. Native mutation-receipt, score-transaction and write-route migrations are NOT required by this Preview.
3. `setup.sql` creates empty private template tables. Independently record owner-approved exact manifest hash and exact 40-character *new Farm Preview* build in manifest_approval. Run `import.sql` in an explicit transaction using exact UTF-8 manifest bytes and inspect counts before committing. Do not populate using old OH work or other actor data.
4. Install `read-direct-grid-v1.sql` (owner/invoker) then separately review `preview-bound-grid-gateway-v1.sql` (definer, isolated existing read-only role only). Register singleton exact verified Vercel audience, exact Farm Preview build, and fixed new actor in gateway_binding_v1 with enabled **false**. Gateway schema usage/execute pertains only to existing farm_terrace_664_preview; no underlying SELECT, direct write or route enable.
5. Start explicit transaction with lock/statement deadlines. Use SET LOCAL farm_v2.preview_terrain_console='cool-heart-51218275/br-billowing-star-bi0jjh9p/neondb', SET LOCAL farm_v2.preview_publisher_team=the new owner-selected test-team UUID, SET LOCAL farm_v2.preview_publisher_audience=exact verified Preview audience, SET LOCAL farm_v2.preview_publisher_build=exact verified new Farm SHA. Run `publish-test-team.sql`. Dry-run **ROLLBACK** first. Confirm scoped counts: 1 team and 1 seat, 12 layers, 664 tile rows and 664 geometry rows, 142860 total HP, layer1=2440, no seat-day debits or item/reward ledger, and gateway binding still disabled. Commit only after independently reviewing that same exact route and fresh team. Never rerun to refresh an existing team; the publisher refuses overwrite, including older rows. No activation is part of this procedure.

Owner-only inspection API: read_direct_grid_v1(uuid actor, text full Farm SHA). Preview SQL gateway: read_bound_direct_grid_v1(uuid actor, text exact audience, text full Farm SHA). An eventual gateway enable must be separately reviewed after validating signed Preview audience/auth/account and keeping every write feature off.

## Disposable local proof

Reuse preview-bound-grid.md paths, add GAME pointing to canonical baseline SQL, run proof-publish.cjs. Test actor row is synthetic and exists only in disposable PostgreSQL. Actual manifest bytes and semantic seal remain unchanged. Positive fixture substitutes native hosted metadata only; negative fixture rejects simulated session metadata.
