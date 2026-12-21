# 天工仙境：尋寶與勳章讀取

GET /api/farm/v2/terrace/grid/quests matches the OH 36035a3 parser:
treasure_hunt is an empty array (per-hit treasure drops are not missions);
medals reports permanent honor at 1, 3 and 10 eligible and settled weekly
individual 破障榜 wins. Progress is capped per milestone. claimed is always
false because there is no claim action; earned is the display truth.

Mount after the existing Farm launch-session middleware. Enable only after
the injected provider can authoritatively return distinct, completed and
award-eligible first-place weeks for the same actor. An attested zero is a
valid response; missing/external/preview-only evidence is not zero. Do not
infer wins from this week's provisional board, effective damage, a rank
snapshot with awards_enabled=false, another actor, a chest, or a simulated
threshold. A provider returning null or no configured provider fails closed
with 503. No schema, role or production mount is added by this change.

Verify from the workspace root:
    pnpm exec tsx --test artifacts/api-server/qa/farm-v2-terrace-grid-quests.verify.mts
