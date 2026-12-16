# B10 review and rehearsal

- Combines B10 `ba889f0e` with the single, shared-inbox correction `375610bb`. The second mailbox and the old smoke SQL that replaces warehouse routines are archived only.
- For formal **read-only review**, use an authorized checkout of `williamLee-codex/imperial-compass-platform` at `ed36ef2a80a2ac58ad5f5cb2130221f7865c5ba8`. Current main reuses the numeric migration slots. Original SQL, journal versions and statement checks remain required; the review tool cannot apply migrations.
- `node scripts/farm-v2-production-authority.mjs --platform-checkout PATH --plan`
- `node scripts/farm-v2-production-authority.mjs --platform-checkout PATH --migration 0010 --emit-preflight`
- `node scripts/farm-v2-batch-dryrun.mjs --dry-run --migration 0020 --prove-task-events-owner` emits SQL only. Run as one batch in the designated Neon SQL editor. It checks the target before DDL, tests the receipt functions and grants, and rolls back. If any statement errors, explicitly roll back. The owner proof is not a hosted runtime login proof; `--prove-task-events` verifies runtime behavior where assuming that role is permitted.
- Each production batch still needs live identity, source/journal, runtime permissions, and application-flow acceptance checks.
