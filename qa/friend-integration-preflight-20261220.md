# Friend integration preflight — 2026-12-20

Read-only comparison against OH unified baseline 90aeb4dc878f581b609fecfed3afe134aefe6397:
- Unified vs friend candidate: diverged (friend +24, unified +4 at time of check; common ancestor 9680fc4748dd86e214b546093f1baef10b7d18dd).
- Unified verifier at this baseline uses the generic /api/replit/farm-v2/identity endpoint and has no scopedTransport parameter. Actual isolated deployed Farm source f4ce4e154c6b365062068d65c12c579083762c2e has scopedTransport and the scoped /api/replit/farm-v2/friends/fixed664-qa/identity endpoint. The actual Core candidate source c217545a1fd7be53ce33538fc7aff2ebf7d66afd contains the isolated scoped handler.
- The diagnostic-only 8309af9 hunk cannot be applied directly to the unified baseline. It depends on the scoped transaction transport and candidate routing/provenance controls. Do not substitute the generic route or overwrite unified vercel.json with the candidate's special preview build/rewrite configuration.
- This is a concrete integration compatibility issue, NOT proof of the historical Core 403. No authenticated request was sent; Chrome opened the existing candidate but an extension popup blocked further interaction.
- Keep OH's integration branch untouched pending its delivery. Port the scoped verifier/composition/routing as a coherent, narrowly scoped set after legitimate isolated login and paired logs; rerun only new integration-specific checks.
