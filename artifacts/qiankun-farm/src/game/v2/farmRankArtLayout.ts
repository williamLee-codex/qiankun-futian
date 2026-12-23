import type { CSSProperties } from "react";
import type { PeakTrack, RankBoard } from "./farmV2RankReadContract";
export type ArtRect = readonly [number,number,number,number];
type ArtLayout = {
  tabs:ArtRect[]; close:ArtRect; previous:ArtRect; page:ArtRect; next:ArtRect;
  rows:ArtRect; table:ArtRect; headings:ArtRect; columns:number[]; status:ArtRect; boards:Partial<Record<RankBoard,ArtRect>>;
  peaks:Partial<Record<PeakTrack,ArtRect>>;
};
const boards: RankBoard[] = ["harvest","income","spirit_plant","aura","social","merit","collection","practice","total"];
const peaks: PeakTrack[] = ["farm_complete","divine_plants","aura_complete","all_beasts","all_formations","collection_complete","heaven_complete"];
function bind<K extends string>(keys:K[],rects:ArtRect[]) {
  return Object.fromEntries(keys.map((key,i)=>[key,rects[i]])) as Record<K,ArtRect>;
}
const desktop = {
  tabs:[[115,60,156,41],[278,60,146,41],[432,60,144,41],[585,60,152,41]],
  close:[799,0,51,46],previous:[302,416,59,51],page:[371,423,109,30],next:[490,416,59,51],
} satisfies Partial<ArtLayout>;
const mobile = {
  close:[625,2,75,61], previous:[167,890,84,57],page:[265,891,168,52],next:[451,890,84,57],
} satisfies Partial<ArtLayout>;
// Independent coordinates measured on each supplied composition. The reference
// coordinates use proportional display sizes, not the original PNG pixel sizes.
export const rankArt: Record<"desktop"|"mobile", Record<"board"|"peak",ArtLayout>> = {
 desktop:{
  board:{...desktop,table:[65,232,723,181],headings:[65,232,723,23],rows:[65,255,723,158],columns:[72,165,172,148,166],status:[65,255,723,160],
   boards:bind(boards,[[60,109,142,54],[209,109,137,54],[351,109,136,54],[492,109,135,54],
    [60,165,142,53],[209,165,137,53],[351,165,136,53],[492,165,135,53],[631,103,163,115]]),peaks:{}},
  peak:{...desktop,table:[65,216,721,194],headings:[65,216,721,24],rows:[65,240,721,170],columns:[73,177,129,108,114,120],status:[65,240,721,172],boards:{},
   peaks:bind(peaks,[[59,110,102,91],[166,110,103,91],[274,110,99,91],[378,110,100,91],
    [484,110,98,91],[587,110,99,91],[690,106,110,97]])},
 },
 mobile:{
  board:{...mobile,tabs:[[58,77,143,65],[209,77,139,65],[356,77,140,65],[503,77,140,65]],
   table:[55,436,592,447],headings:[55,436,592,40],rows:[55,476,592,407],columns:[55,152,140,120,125],status:[55,476,592,409],
   boards:bind(boards,[[50,148,147,87],[203,148,144,87],[354,148,146,87],[507,148,145,87],
    [50,238,147,85],[203,238,144,85],[354,238,146,85],[507,238,145,85],[46,332,610,87]]),peaks:{}},
  peak:{...mobile,tabs:[[57,76,142,64],[208,76,137,64],[354,76,142,64],[503,76,143,64]],
   table:[55,481,591,400],headings:[55,481,591,35],rows:[55,516,591,365],columns:[59,146,116,90,96,84],status:[55,516,590,367],boards:{},
   peaks:bind(peaks,[[44,144,202,109],[252,144,195,109],[455,144,200,109],
    [44,255,202,111],[252,255,195,111],[455,255,200,111],[46,372,609,95]])},
 },
};
export function locate([x,y,w,h]:ArtRect, mobile:boolean): CSSProperties {
 const fw=mobile?700:850,fh=mobile?1050:478;
 return {left:`${x/fw*100}%`,top:`${y/fh*100}%`,width:`${w/fw*100}%`,height:`${h/fh*100}%`};
}
