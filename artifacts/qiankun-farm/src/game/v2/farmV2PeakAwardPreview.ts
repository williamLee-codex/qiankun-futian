import generated from "./farmV2PeakAwardPreview.data.json";
import type {PeakTrack} from "./farmV2RankReadContract";

type PeakAward = {
 start:number;
 title:string;
 decoration:{rarity:string;label:string}|null;
 resources:{coins:number;spiritSand:number;jade:number;crystals:number};
};
/** Read-only view of the exact 0024 SQL award rule, not a grant or claim receipt. */
export function describePeakRank(track:PeakTrack,rank:string):PeakAward|null{
 if(!Object.hasOwn(generated,track)||!(/^[1-9][0-9]{0,18}$/).test(rank))return null;
 const place=BigInt(rank);
 if(place>9223372036854775807n)return null;
 return generated[track].slice().reverse().find(row=>place>=BigInt(row.start))??null;
}
export function peakRewardResources(award:PeakAward){
 const {coins,spiritSand,jade,crystals}=award.resources;
 return ([["金幣",coins],["蘊靈砂",spiritSand],["九霄玉髓",jade],["水晶",crystals]] as const)
  .filter(([,quantity])=>quantity>0);
}
