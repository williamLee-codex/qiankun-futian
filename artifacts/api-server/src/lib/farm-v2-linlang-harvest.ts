// Adapter for the live V1 carry contract. Do not mount on the older integer-only
// candidate harvest route: it would bypass the live batch, farmer and carry rules.
// The settlement maths and the batch stamp live in the shared runtime module so
// the sow, farmer and owner paths cannot drift apart.
export {
  settleLinlangHarvestUnits,
  stampLinlangHarvestBatch,
  readLinlangHarvestBatch,
  type LinlangHarvestBatch,
} from "../../../qiankun-farm/src/game/v2/linlangYieldBonus";
