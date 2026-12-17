# Private candidate pair commit fence

Requires the authoritative Farm authorization and mutation tables and the
reviewed private pair journal at
`qa/farm-friend-core-fence-stage/farm-batch-pair-discovery.review.sql`.
No hosted setup has been performed. No role has been granted
the lock/receipt capability here. Active OH and older trial actors are denied.

Per-operation data flow:
1. Before a Core call, the existing writer records the exact two OPEN attempts
   and the full Farm actor/target/parent/kind/day/child pair.
2. Independently verify the exact signed, held Core grant using the actual
   new, owner-approved private Farm/Core deployment authorities. Commit the
   verified digest and its exact scope/expiry to the private hold table using
   a separate trusted writer. A local OPEN row cannot substitute for this.
3. During the Farm asset mutation transaction, call the private lock ABI;
   boolean true reserves one commit guard, never ends/release Core. The same
   transaction must complete the existing exact Farm mutation receipt. The
   deferred guard rechecks database time/05:00 before accepting commit.
4. Take the existing coordinated Core End/receipt recovery path only after
   commit/rollback. Do not auto-release on an expired marker or hold.

Target gates: designated Native Neon metadata must be postmaster
configuration; no GUC fallback. An enabled private marker has an independent owner-maintained roster of exact ordered actor/target pairs; multiple approved peers may share that marker. The marker needs both new
immutable project/env/deployment/source/host pins. Each allowed actor/target must be a fresh explicitly enabled test pair. Disable a member without deleting its history; End/recovery may still resolve an exact old permit.
Missing source/hold, mismatched pair or asset receipt, and expired/day-crossed
transactions fail closed. This patch includes no production or hosted
attestation writer, signature issuer, actual scope records, or ACL activation.

For a disposable PG16 IPv4 loopback cluster, create an empty DB named
`farm_friend_pair_candidate_fixture`, set `PAIR_PG16_PSQL`, `PAIR_PG16_PORT`,
`PAIR_PG16_FIXTURE=disposable-loopback`, and the disposable password in
`PGPASSWORD`. Run `node qa/farm-friend-batch-pair-candidate/proof.mjs`.
The runner checks exact host/db/major before installation; the real target
check denies fabricated session GUC metadata, then the disposable proof
overrides only that target reader to require the isolated loopback fixture.
Everything else, including PostgreSQL waits and deferred receipt+expiry,
uses the checked-in implementation.

## Verified owner-only hold sink appendix

Apply the separate `farm-friend-batch-held-owner-sink-v1-up.sql` only after
the multi-target private gate. It refuses any pre-sink hold data, rather
than silently converting unverified old witnesses. Source and native
database release protections stay intact. An independently pinned verifier
record stores only the approved Ed25519 SPKI SHA-256 fingerprint for each
marker. After a hold exists a key change needs a new marker; disable the
previous marker to revoke, never rewrite past evidence.

`held-owner-sink.mjs` composes the reviewed
`makeVerifyAndBindHeldGrant` (Core held-transcript reference commit
`97e9334`). It passes only minimal verified fields and the SHA-256 digest
into an isolated owner connection. It returns a committed receipt only
after the connection reports COMMIT; loss of acknowledgement fails closed
and an exact active retry returns the same already-persisted digest. Signature
bytes, nonce, key material, paid balances and configuration secrets are
not stored by this sink. Use no browser/API-reader credential for the pool.
Native SQL needs exact designated cluster settings, owner session, release
pins, approved target, unexpired signed witness and both actual OPEN permits.

Proof command: set `CANDIDATE_HELD_FIXTURE=pglite-disposable`,
`CANDIDATE_PGLITE_MODULE` to the local PGlite ESM entry, and
`CANDIDATE_HELD_TRANSCRIPT_MODULE` to the audited local
`qa/operator-recovery/held-transcript.mjs` file. Then run
`node qa/farm-friend-batch-pair-candidate/proof-held-owner-sink.mjs`.
The synthetic fixture uses actual Node Ed25519 and in-memory PostgreSQL;
only the provider-native cluster attestation is substituted for local success.
No authored production route or credential exists in this patch.
