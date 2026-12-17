# 664 Grid Preview boundary

Staging review only; never run in the formal migration chain. Install prerequisites and import exact terrain before reviewing the two narrowly scoped SQL files. The owner-only projection remaps no tile positions and returns only fields accepted by the unchanged ordinary grid validator. It requires a complete material/coordinate/water-edge match and reads the real HP from the owner team's verified live rows. Missing seat/published data keeps the matching canonical status.

The optional Preview gateway relies on a standalone read-only runtime LOGIN, a private owner-approved binding for the exact new Preview audience and exact full build, and verification of both Neon server parameters. A fixed test actor is enforced inside the routine; the caller verifies the signed Preview request and authenticated Farm identity before invoking it. An audience string supplied by the public client is not a substitute for verification. No binding inserted or enabled by SQL. The role receives schema USAGE and only gateway EXECUTE, not SELECT or writes on owner data. Existing main/production pool and route stay unchanged.

To reproduce the disposable proof, set D to this directory, PGP to the installed PGlite 0.3.15 prefix, MANIFEST to the approved 664 JSON file, BASE to the canonical SQL migration directory, PARSER and ROUTE to the repo TypeScript paths. Run proof-direct-grid.cjs and proof-bound-grid.cjs with Node 24. The fixture overrides only the unavailable hosted metadata test for local positive checks; it also verifies spoofed hosted metadata is rejected by the guarded import. No hosted activity.

## Distinct Neon login for the next Preview

Use `preview-bound-grid-gateway-exact-edge.sql` **instead of**, not after, the generic `preview-bound-grid-gateway-v1.sql` when wiring the separate December 17 deployment. Do not rotate or alter the existing preview role. Only the tested `neondb_owner` provisioning edge granted by `cloud_admin` is accepted: ADMIN, neither INHERIT nor SET, with no other incoming or outgoing memberships. The locally proved install and runtime checks fail closed if any edge differs.

Run `proof-bound-grid-exact-edge.cjs` with the same inputs as the generic proof. The script does not provision a role, supply credentials, bind an audience, or activate the gateway.
