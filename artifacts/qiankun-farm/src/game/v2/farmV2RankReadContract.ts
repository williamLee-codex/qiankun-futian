export const rankBoardLabels = {
  total:"天道總榜", harvest:"福田收成", income:"福田收入", spirit_plant:"靈植", aura:"靈韻",
  social:"仙緣活躍", merit:"功德", collection:"珍藏", practice:"勤修",
} as const;
export const peakLabels = {
  farm_complete:"福田圓滿", divine_plants:"六植封神", aura_complete:"靈韻圓滿",
  all_beasts:"四獸齊聚", all_formations:"三陣歸元", collection_complete:"琳琅滿閣", heaven_complete:"天道圓滿",
} as const;
export type RankKind = "week"|"season";
export type RankBoard = keyof typeof rankBoardLabels;
export type PeakTrack = keyof typeof peakLabels;
type RankCycle = { key:string; startsAt:string; endsAt:string };
export type RankBoardRead = {
  kind:RankKind; board:RankBoard; scale:1|1440000;
  period:(RankCycle & {settled:boolean})|null;
  history:RankCycle[];
  slots:{place:number;minimum:string;score:string|null;vacant:boolean;mine:boolean}[];
  personal:{place:number|null;score:string|null;toMinimum:string|null;toPrevious:string|null;toFirst:string|null;remainingSeconds:number|null};
};
export type PeakBoardRead = {
  achievement:PeakTrack; label:string;
  entries:{place:string;mine:boolean}[]; mine:{place:string;earnedAt:string}|null; next:string|null;
};
export type RankPanelTransport = {
  board:(kind:RankKind,board:RankBoard,cycle:string|null)=>Promise<RankBoardRead>;
  peak:(track:PeakTrack,after:string|null)=>Promise<PeakBoardRead>;
};

const display = new Intl.NumberFormat("zh-TW");
export function displayRankUnits(units:string|null, scale:RankBoardRead["scale"]):string {
  if (units===null || !/^[0-9]{1,40}$/.test(units)) return "—";
  const n=BigInt(units), unit=BigInt(scale);
  const tail=n%unit;
  return display.format(n/unit)+(tail===0n?"":` + ${tail}/${unit}`);
}
