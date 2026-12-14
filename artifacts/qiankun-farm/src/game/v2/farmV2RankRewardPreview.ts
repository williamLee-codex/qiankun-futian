import recipes from "./farmV2RankRewardPreview.data.json";
import seasonalArt from "./farmV2SeasonLimitedArt.data.json";
import {rankBoardLabels,type RankBoard,type RankBoardRead,type RankKind} from "./farmV2RankReadContract";

const labels = {
  spiritSand:"蘊靈砂", jade:"九霄玉髓", crystals:"水晶", chaosSeed:"混沌種子",
  doubleHarvest:"收成雙倍符", instantHarvest:"靈田瞬收符", farmProtection:"護田符",
  randomMysticPotVoucher:"隨機玄級盆栽符", randomEarthPotVoucher:"隨機地級盆栽符",
  randomHeavenPotVoucher:"隨機天級盆栽符",
} as const;
type Item = keyof typeof labels;
export type RewardPreview = {coins:number; items:Partial<Record<Item,number>>; limited:"神"|"仙"|"珍"|null};
const canonical = recipes as Record<RankKind,Partial<Record<RankBoard,readonly RewardPreview[]>>>;
const units=/^[0-9]{1,40}$/;

// This projection has no player identity, publication or claim capability.
export function lookupRankRewardPreview(kind:RankKind,board:RankBoard,place:number):RewardPreview|null {
  if ((kind!=="week"&&kind!=="season") || !Number.isInteger(place) || place<1) return null;
  if (!Object.hasOwn(canonical[kind],board)) return null;
  return canonical[kind][board]?.[place-1]??null;
}

/** A reward bracket is public ranking information, not a payment receipt. */
export function previewForQualifiedSeat(board:RankBoardRead, place:number):RewardPreview|null {
  if (!board.period || board.period.settled) return null;
  const seat=board.slots.find(row=>row.place===place);
  if (!seat || seat.vacant || seat.score===null || !units.test(seat.score) || !units.test(seat.minimum) ||
      BigInt(seat.score)<BigInt(seat.minimum)) return null;
  return lookupRankRewardPreview(board.kind,board.board,place);
}

export function previewForCurrentStanding(board:RankBoardRead):RewardPreview|null {
  if (!board.period || board.period.settled || !board.personal || board.personal.place===null) return null;
  const seat=board.slots.find(s=>s.place===board.personal.place&&s.mine&&!s.vacant);
  if (!seat || seat.score===null || board.personal.score===null ||
      !units.test(seat.score) || !units.test(board.personal.score) ||
      BigInt(seat.score)!==BigInt(board.personal.score)) return null;
  return previewForQualifiedSeat(board,seat.place);
}

export function previewForDisplaySeat(board:RankBoardRead,seat:RankBoardRead["slots"][number]) {
  return seat.mine?previewForCurrentStanding(board):previewForQualifiedSeat(board,seat.place);
}

type EditionContext=Pick<RankBoardRead,"kind"|"board"|"period">;
export function rankRewardPreviewDisplay(reward:RewardPreview,context?:EditionContext) {
  const rows=[{name:"金幣",quantity:reward.coins}];
  for(const key of Object.keys(labels) as Item[]) {
    const quantity=reward.items[key];
    if (quantity) rows.push({name:labels[key],quantity});
  }
  if (reward.limited) {
    const label=`${reward.limited}品限定陳設`;
    // The existing Spring catalog ties permanent identities to the exact
    // season key, board and grade. Never deduce it from the system date.
    const established=context?.kind==="season"&&context.period?.settled===false
      ? seasonalArt.filter(a=>a.edition==="2027-spring"&&a.period===context.period?.key&&a.board===rankBoardLabels[context.board]&&a.rarity===reward.limited)
      : [];
    rows.push({name:established.length===1?`2027.春・${established[0]!.name}（${label}）`:label,quantity:1});
  }
  return rows;
}
