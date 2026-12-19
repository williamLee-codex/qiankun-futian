# Farm side: 30/50 friend E2E fixture (rollback only)

This package provisions nothing online. It does not add an Auth shadow,
activate a Core friend, create a login, seed a wallet, insert an OPEN hold,
grant a role, or use a real database URL. Only the disposable in-memory
proof may add synthetic crop inputs. It uses the actual maintained first
entry, sow and harvest code and the original B10 rollback method (one
transaction, trusted target and full rollback, canonical sow/harvest before
replay). It independently applies the multi-target and owner sink schemas
from the candidate; does not claim Core service E2E or signed-in hosted
acceptance. Use the separately tested, authentic Core-held provider for that.

## Disposable proof

Set `FRIEND_E2E_FIXTURE=in-memory-rollback`, `PGLITE_ENTRY` to the installed
PGlite `dist/index.js` (CJS sibling required), and `REPO_DEPS` to a local
checkout with the Farm TypeScript/Drizzle dependencies installed. Then run
`node qa/farm-friend-candidate-e2e-fixture/proof.mjs`. No DATABASE_URL or
remote connector is read. The canonical Drizzle DB is injected with the
native isolated transaction; only the hosted catalog predicate is replaced
by no-socket local identity, and the exact original native predicate is
tested to refuse this environment before the local exercise.

Inside that transaction use only three fresh random identifiers. Canonical
first entry initializes six lands each. One actor runs one reference sow
and 120-crop newcomer harvest/replay. Only both targets get prepared plants:
each field 1 uses 20 seeds and field 2 uses the current canonical 10 seeds;
field 2 is at least one hour mature for borrow. Test-only field-2 access is
projected through the canonical domain with synthetic budget; this is not
wallet settlement or authority certification. No qualification-only roster
members get a player, wallet, or fields. The source never issues a permissive
synthetic signed hold. The outer rollback leaves player, land, receipts,
marker/allowlist and hold tables unchanged.

## Future hosted handoff: no execution or authorization included

1. Independently verify exact Farm and Core candidate deployment IDs, SHAs,
   their approved custom environment IDs and hosts, owner-approved marker and
   Core Ed25519 public key fingerprint. Owner scope must contain the exact
   ordered actor and two asset-target pairs and share the verified marker.
   The designated Farm native target is
   `cool-heart-51218275 / br-billowing-star-bi0jjh9p / neondb`, owner
   `neondb_owner`. Do not repurpose a production/OH/runtime role. If the same
   test branch cannot provide a scoped candidate-only service identity, stop
   here and rehearse in a separate disposable branch; never broaden grants.
2. Run read-only owner preflight with exact, independently approved parameters
   set locally: `farm_v2.friend_e2e_{marker,actor,target_a,target_b,phase,console,
   farm_deployment,core_deployment,farm_source,core_source,core_kid}`.
   Console is the exact slash-separated target, phase initially `fresh`.
   No synthetic authority is created by preflight. It rejects stale or
   cross-day marker, immutable pin mismatch, missing exact target pair,
   existing Farm files/receipts, existing holds and both prior OH actors.
3. Use the real approved Core launch to initialize only the three selected
   users. Rerun with phase `entered`; it tolerates only settled normal
   first-state auth and committed canonical login receipts, and requires all
   six lands per actor and no existing planted assets. Use only real
   approved coins/seed purchase and field entitlement through the candidate
   operations; do not transplant the synthetic fixture or backdate live
   plants. Allow normal maturity and at least the canonical borrow delay.
4. Core separately owns the actual effective mutual 30/50 roster. Its extra
   members confer eligibility only; they are not assigned Farm assets and
   may not enter these two private target pairs. If a roster peer lacks an
   authentic held claim or Farm candidate permission, do not substitute a
   synthesized transaction. Verify per-child signed expiry and marker stay
   within the same Taipei 05:00 window, both exact holds are retained through
   commit, and replay yields canonical receipts without duplicate effects.
   Use the coordinated Core End/recovery only after durable settlement; an
   expired hold alone does not authorize release.

No part of this package should be installed as a route, run on OH or
production, treated as hosted test execution, or used to activate candidate
permissions.
