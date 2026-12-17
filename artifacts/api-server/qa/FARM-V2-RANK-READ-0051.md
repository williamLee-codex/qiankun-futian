# Farm V2 0051 ranking read reconstruction

Scope: rebuild **only** the two deployed read handlers. The verified 0051
serverless artifact locates the pure read module at `src/lib/farm-v2-rank-read.ts`
(lines 59673–59726 in the retained artifact) and mounts the preview gate and
handlers at lines 64631–64673. The original artifact is a behavior reference,
not authoritative unbundled source; this TypeScript is a reconstruction.
The known 0054 rank candidate is frontend and isolated preview tooling, not an
authentic copy of this backend module. No original 0026 schema is added here.

- Preview remains gated by `FARM_V2_RANK_READ_PREVIEW=1`. The production
  option defaults off. When explicitly enabled, both installed 0026 reader
  fingerprints and the runtime ACL must match before either read. Otherwise
  the route stays closed or returns unavailable, with `Cache-Control: private, no-store`.
- Keep the existing Farm launch identity middleware and do not accept a viewer
  ID from URL, header beyond existing auth, or request body. Peak is registered
  before the generic two-segment route.
- Bind parameters to the two original SELECT statements. Preserve validation,
  fixed UUID requirement, object projection, null-to-404 and normal error path.
  Nothing here installs, mutates or settles ranks, changes thresholds, reads
  real player data or enables the preview flag.

Independent unit checks, Node 24:
`node --test artifacts/api-server/qa/farm-v2-rank-read.test.mjs`.

HTTP proof: bundle `artifacts/api-server/qa/farm-v2-rank-read.http-proof.mts`
with esbuild for Node (platform=node, format=cjs, bundle=true), run
`node --test <output.cjs>`. It uses genuine launch-auth middleware + Express;
a pinned fake HTTPS origin is redirected in test code to a loopback authority.
Only loopback sockets are used. The read projection is a stub. Verify the
existing exact 0026 projections and grants separately in the designated test
database before calling this end-to-end; keep production flags and DB unchanged.

## Original 0026 native proof

The source SQL is kept outside this repository. Run the isolated proof with
the verified owner-provided files and already installed dependency directory:

    .\artifacts\api-server\qa\run-native-rank-0026.ps1 -OfficialPreviewDownload <FarmV2_0026_Neon_Preview_only.txt> -VerifiedSchemaArchive <FarmV2-0051-SocialRebase-20261214.zip> -ProofNodeModules <node_modules>

The runner hash-checks both archives, extracts the exact original read-install
literal and underlying backed-up schema into an isolated temporary directory,
starts a new SCRAM-protected instance on 127.0.0.1, seeds fictional test rows,
and stops the instance even on error. No migration is included here.
The wrapped installer that targets managed Neon is not executed. Test-only
Core identity is pinned locally; existing real Farm authentication middleware
still runs. The SQL connection is strictly read-only and the runner verifies
runtime grants and untouched ranking/reward fingerprints. No dedicated or
production database, credentials, player rows, publication or AI calls.

Set `FARM_RANK_0026_TEST_ATTESTED_ROUTE=1` for the same disposable proof
against the gated production **reader code**. This verifies a valid board and
peak response, rejects an incorrect installed-definition fingerprint for
both, and proves scores, rules, results and reward queues were not written.
