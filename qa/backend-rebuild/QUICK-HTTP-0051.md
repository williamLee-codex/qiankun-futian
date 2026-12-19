# Mixed 0051 quick-harvest HTTP compatibility
Run the isolated fixture only:
    pwsh -File artifacts/api-server/qa/run-quick-http-historical-0051.ps1 -OriginalStoppedFixture C:\Users\willi\farm-v2-dec09-double-pg -ProofNodeModules NODE_MODULES

This uses the candidate 106772cb coordinator patch, real launch identity middleware with synthetic Core assertion, the pure 0051 owner engine and original historical per-land double-harvest finish. It mounts only a loopback QA endpoint with a preselected [2,6] plan and exact QUICK:harvest:start action. No production endpoint, new DDL, mixed sow/approval behavior, or active pet history is claimed.

Second-land version-CAS failure occurs after the first update and rolls back the first land update, historical arm consumption and journal together. Retry proves one durable receipt with distinct, ordered ranking evidence for each field and unchanged replay. Field 2 is stamped; armed yields 21 (198 rank) with 48 carry, unarmed 18 (99 rank) with 48 carry. Field 6 uses legacy unstamped settlement: 18 per actor (2340 rank), no carry receipt. Cross-actor request keys are isolated. No private fields are exposed, rank importer and rewards are not run on this historical fixture.
