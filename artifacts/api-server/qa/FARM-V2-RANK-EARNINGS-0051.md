# Farm V2 0051 rank earnings reconstruction
Reference: 0051 rollback serverless.mjs SHA-256 8fa63af1b44611d412145131a77bf8979f4e70b63be1fd59fc346535689a2167; original functions also match 0026 and 0030 compiler outputs. This is maintainable equivalent source, not the recovered original Git object.

Run: tsx artifacts/api-server/qa/farm-v2-rank-earnings-parity-0051.mts PATH_TO_SERVERLESS_MJS

The default-off calculation and private symbol tagging are separate from DB ingestion. Once a transaction has private evidence, the original transaction acquires shared advisory lock (1712211002,17408) before storing all private receipt keys. HTTP return is the original response; completed replay strips all three internal keys. Keep the write and lock in the same transaction. Do not wire just manual harvest: the original captures manual/quick, farmer settlement, assist, instant harvest and coin exchange. No call sites, migrations, roles, threshold, payout or cron are changed here.

Independent native PostgreSQL 18 proof used the exact 0025 owner-only drain and passed pause, pending, pre-finalization fence, malformed duplicate evidence, single import, replay, ACL, and post-import finalization. The 0024 canonical role revocation is broader than the 0025 preview role substitution. This proof and the source parity tests cover separate boundaries, not yet the combined route/transaction-to-drain lifecycle. Backout of this helper-only commit needs no database cleanup.

Combined boundary proof (synthetic route-equivalent transaction, not a deployed or full Farm route):

    pwsh -File artifacts/api-server/qa/run-native-rank-earnings-0051.ps1 -OfficialPreviewDownload PATH_TO_UNCHANGED_0025_TXT -ProofNodeModules PATH_TO_INSTALLED_NODE_MODULES

Runner pins the source hash, extracts only the original 0025 shadow rank DDL and owner-only intake, and creates a randomly isolated, SCRAM-authenticated, loopback-only PostgreSQL database using synthetic data. Node pg verifies that the receipt/fence use the same transaction, rollbacks leave nothing, another connection cannot see incomplete evidence, and the original importer records exactly one 495-point event across retries. It also checks gate-off, the exclusive-close conflict, pending guard, replay sanitation, post-import closure, and zero payout outbox rows. The database shuts down even on failure.

## Exact 0051 capture call sites (read-only audit)
Artifact SHA above; line references are to its serverless.mjs. Scoring gates and quantities below are the original, not proposed rules.

| Artifact | Handler / route | Evidence part and attribution |
| --- | --- | --- |
| 60471 | useFarmV2Talisman / POST /farm/v2/consumables/use | instant:<land>, actor, credited amount plus armed bonus, less newcomer extra |
| 60635 | runFarmV2QuickAction / POST /farm/v2/quick-actions | quick:<land>, actor, each actual harvest only, includes armed bonus, excludes newcomer extra |
| 61655 | mutateFarmV2Friend / POST /farm/v2/friends/:targetId/actions | assist:<actor>:<land>, credited to target owner only after successful assist, includes armed bonus, excludes owner newcomer extra; borrow does not emit harvest proof |
| 63359 | settleFarmV2Farmer / called by entry and farmer paths | farmer:<land>:<occurredAt>, actor, each actual batch and its own historical timestamp |
| 63383 | settleFarmV2Farmer | farmer:talisman:<land>, actor, positive armed bonus extra segment, zero newcomer amount |
| 63523 | harvestFarmV2Land / POST /farm/v2/lands/:landId/harvest | manual:<land>, actor, credited amount plus armed bonus, less newcomer extra |
| 64116 | exchangeFarmV2Crops / POST /farm/v2/crops/:landId/exchange | crop-exchange, actor, normal and durable-recovery paths; requires actual coin credit, matching settlement currency and farm_crop_reward |

### First uncovered receipt mismatch; live wiring intentionally withheld
The base checkout's runFarmV2IdempotentMutation writes the bare response for both initial completion (farm-v2-idempotency.ts:185) and durable-wallet recovery (:135), losing non-enumerable evidence. It does not take the shared ordering fence and returns the raw completed response on replay (:163). Wrapping only crop exchange is ineffective; making underscore keys enumerable instead would expose them. 0051 uses writeFarmReceipt plus shared 1712211002/17408 in both branches and readPublicFarmReceipt on completed replay; the refreshCompleted path is a separate operation, not an earnings capture insertion point.

The rebuilt coin wallet saga already stores direction, currency, amount, command and result for both the atomic local branch and the wallet command branch. 0024 intake additionally validates credit, farm_crop_reward reason and reference type, matching payload amount and receipt currency, actual crops consumed within the request, and one event. Current crop exchange also supports gated Linlang sale modifiers; the 0051 artifact used formation-only pricing. A representative QA-only endpoint proof would need preserved pricing flags and both mutation completion/recovery states against the genuine Farm database adapter, not just the passing synthetic transaction, before asserting endpoint parity. No runtime files, production grants, migrations, rewards or thresholds changed in this audit.

Optional idempotency protocol: no existing caller receives it, and no environment flag implicitly activates it. If explicitly supplied by a trusted future caller, only the normal and durable-recovery completion branches invoke encode with the active transaction's shared ordering fence; ordinary stored replay invokes decode. The unrelated refreshCompleted branch stays untouched and is not a rank capture route. Encoding failures are deliberately outside the recover/domain compensation catch. This does not change decisions about permanent wallet failures or retry economics.

    node artifacts/api-server/qa/run-rank-idempotency-protocol-qa.mjs PATH_TO_INSTALLED_NODE_MODULES

That focused synthetic adapter runs the actual idempotency module, including failure and compensation branches. The separately runnable native PostgreSQL receipt/owner-intake proof is not evidence of a wired Farm route.

Manual harvest gate audit (no endpoint wiring):

    node artifacts/api-server/qa/farm-v2-manual-harvest-gap-0051.mjs PATH_TO_SERVERLESS_MJS

Runs the hash-pinned released manual harvest function with fixture adapters and checks both route source contracts (identity from the authorized middleware, request ID, launch token, actor/request key, no body issuer). It proves the release resolves fixed spirit evidence and the stamped/additive harvest branch after locking player and land, then redeems the armed double and persists amended totals before rank capture. The rebuilt handler calls the older settlement contract without these inputs or redemption; an optional rank codec alone cannot restore the economics. In the controlled adapter case 18 credits + 2 redeemed credits yields 20, passing newcomer extra 3 unchanged into rank scoring; these are fixture values, not production harvest rates. Route authentication and cross-user behavior were checked as source contracts, not a connected endpoint. No test altered live balances or attached the protocol to any route.
