type ArtRect = readonly [number, number, number, number];
const tabs=["ranking","donation","realm","rewards","history","rules"] as const;
type Layout={reference:readonly [number,number]; tabs:Record<typeof tabs[number],ArtRect>;
 close:ArtRect; meritTotal:ArtRect; currentRealm:ArtRect; content:ArtRect};
function tabBoxes(rects:ArtRect[]): Layout["tabs"] {
 return Object.fromEntries(tabs.map((id,i)=>[id,rects[i]])) as Layout["tabs"];
}
// Coordinates only. No feature enablement, storage, networking, or actions.
export const farmMeritDashboardArtLayout = {
 desktop:{reference:[850,478],close:[798,1,52,45],
  tabs:tabBoxes([[59,74,119,68],[183,74,119,68],[306,74,118,68],[429,74,118,68],[552,74,118,68],[674,74,119,68]]),
  meritTotal:[269,182,111,21],currentRealm:[634,182,116,21],content:[70,235,709,163]},
 mobile:{reference:[700,1050],close:[632,3,68,70],
  tabs:tabBoxes([[53,133,193,100],[253,133,194,100],[454,133,193,100],[53,242,193,100],[253,242,194,100],[454,242,193,100]]),
  meritTotal:[378,393,193,33],currentRealm:[379,495,192,32],content:[66,575,571,285]},
} satisfies Record<"desktop"|"mobile",Layout>;
