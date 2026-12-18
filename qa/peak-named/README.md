# Named Peak opt-in rollback proof

This is a loopback acceptance harness, not an application endpoint or schema migration.
Run the test as bootstrap owner in a fresh disposable PostgreSQL 16 database
named farm_peak_named_rollback_qa, over 127.0.0.1. Supply original_source
to psql with the preserved SQL at
ff01fc72:qa/terrace-664-server/original-peak-capture.pg16.sql.

The owner preauthorizes one exact synthetic actor, achievement, decision, and
request. The named NOLOGIN test principal can only call the constrained entry
function. The native eligibility operation runs against an already-qualified
synthetic fact, independent of Workshop. No source capture, live authentication,
mail, payout, or production gateway is claimed. Production requires a separately
verified source authority and named-operator binding; do not copy this stand-in.
The fixture has both explicit ROLLBACK and a deferred commit refusal.
