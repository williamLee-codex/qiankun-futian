-- Superseded: production and candidate HTTP must use the same canonical native
-- create_ordinary_team_v1 / join_direct_friend_team_v1 weekly seat ledger.
-- This review draft assumed week_runs/law_seats, a separate synthetic model.
-- PostgreSQL reproduced first-create SQLSTATE 23502 (missing scenes); adding a
-- default would make existing-team requests charge again and leave seat 7.
-- Do not provision an alternate wallet source or a synthetic live queue here.
DO $retired$
BEGIN
  RAISE EXCEPTION 'TERRACE_0012_RETIRED_USE_CANONICAL_TEAM_AUTHORITY';
END
$retired$;
