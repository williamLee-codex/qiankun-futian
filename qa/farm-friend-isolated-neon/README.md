# New isolated Neon Free friend trading QA (synthetic only)

Exact target: project sweet-rain-50764830, branch br-red-pond-bidf0s14,
PostgreSQL 18, owner neondb_owner. The branch named "production" is the
default branch of this new QA project only, not the production app database.

## Observed state after guarded application

- farm_friend_trade_qa: owner-only canonical player, land and mutation tables;
  held-operation and request journal tables are present. Zero player and batch
  rows. The native target check returned true.
- core_friend_trade_qa: older canonical friendship contract, the candidate
  child witness and guarded pull-End functions; zero users, friendships and
  challenges. Both pull-End functions are invoker-only and not granted to
  the candidate Core role.
- Three scoped roles exist as NOLOGIN and without privileged flags or inbound
  role memberships. No PUBLIC CONNECT/TEMP remains on any of the three
  named QA databases. No runtime permissions or credentials were added.

SQL SHA-256 (LF): Farm 092182e05f6a992c2a5300281cf7af0fe858596d419d5e495babb70c5004d8a4;
Core c861889aa69acb4215728b1285e0232872e8fff46c367950b2bd7c833b33ad3e.
Run neither script twice. Each script rejects a non-pristine/incorrect target.

## Still required before representative QA login

- Build the server-only operation gateway for the non-owner runtime: spend
  no authorization on a plain session parameter. The current locked native
  helper is owner-only and must stay private. Bind narrowly to verified Core
  held proof and actual database transaction membership; do not grant tables
  globally or use an owner DSN. Add matching per-operation access for the
  verifier and Core witness; enable login only after those grants are verified.
- Pin the independently attested deployment IDs/SHA/host of only the approved
  Farm and Core fixed664-qa targets. Supply only synthetic dedicated-auth
  users and authorized counterpart graph. No production or OH data.
- Use the real fvs1 launch, prove both membership boundaries, committed credits
  and exactly-once retry with the same ID before production consideration.

The tracked Core file trims one trailing space; normalized tracked SHA-256: 17e76f237155bc886e799fd79a81547c75c6dc2cff5f068be074ec27d6890a75.
