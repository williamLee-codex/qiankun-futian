# Farm V2 0026 rank read preflight (no production writes)

Official isolated source: FarmV2_0026_Neon_Preview_only.txt, SHA256
EBDDC6BDDC648C7368E44A9D4025551DC01716145A904FDF2F57193A7CB57219.
The native proof verifies the source archive and official historical extracted
reader, installs only the exact reviewed read-function literal against original
rank schema on disposable loopback PostgreSQL; it never runs the outer hosted
installer. Before fixture seeding, use the same instance and capture
the SHA256 of pg_get_functiondef(oid) encoded as UTF-8, for the two exact
regprocedure signatures in the inventory. Use SET LOCAL search_path=pg_catalog
and the same PostgreSQL major as the target. The authored SQL text checksum is
not the deparsed definition hash; do not copy the latter from production into
the trusted environment configuration. Keep the raw files as provenance.

Independently verify the mapped production API project's database project,
branch, endpoint hostname, database and runtime role from provider provisioning
metadata/owner-approved mapping. The Vercel project ID is not the Neon project
ID. Do not discover the mapping by displaying a credential or DSN. A generic
PostgreSQL connection cannot attest a Neon project ID; that check is external.
The catalog inventory intentionally accepts only the externally attested single
hostname and TLS runtime connection. It never accesses ranking tables/player
rows, calls reader functions, installs SQL, or changes permissions. Stop if
approval/mapping, TLS pinning, hashes or privilege/guard checks are not verified.

Release order after matching authoritative evidence: deploy narrow backend
adapter with production rank read still off, verify original closed response
and unrelated API health, preview-prove authentic read contract against
designated test database, then enable only FARM_V2_RANK_READ_PRODUCTION with the
two original isolated definition hashes. Verify no-cache anonymous denial and
authenticated authorized projection; do not activate scoring, cron or rewards.
Emergency backout: disable that one flag/redeploy prior verified backend;
preserve frontend, API domain, all tables/ACLs and original 0026 functions.
