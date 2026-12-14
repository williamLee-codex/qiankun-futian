// View-only tour destinations calibrated independently to each painted exterior.
export type FarmExpansionEntry = "heaven"|"merit"|"mountain"|"terrace";
export type FarmExpansionOpen = (entry:FarmExpansionEntry, source:HTMLButtonElement)=>void;
export const expansionEntryNames:Record<FarmExpansionEntry,string> = {
  heaven:"天道殿", merit:"功德殿", mountain:"乾元靈境", terrace:"天工仙境",
};
type Anchor = Readonly<{x:number;y:number;w:number;h:number}>;
export const expansionEntryAnchors:Readonly<Record<"desktop"|"mobile",Record<FarmExpansionEntry,Anchor>>> = {
  desktop: {
    heaven:{x:8.8,y:4.35,w:8.1,h:6.6},
    merit:{x:19.65,y:5.1,w:6.3,h:6.2},
    mountain:{x:16.6,y:88.4,w:9.6,h:5.3},
    terrace:{x:33.8,y:83.5,w:10.0,h:5.9},
  },
  mobile: {
    heaven:{x:17.1,y:9.9,w:10.8,h:6.2},
    merit:{x:9.5,y:21.25,w:10.8,h:7.2},
    mountain:{x:18.0,y:91.0,w:11.7,h:4.6},
    terrace:{x:37.5,y:83.5,w:13.5,h:5.5},
  },
};

// Rectangles are in the exact original exterior pixel coordinate space. Only
// the terrace sprite is overlaid; the base artwork and all other sites stay fixed.
const patch = (x:number,y:number,w:number,h:number,imageW:number,imageH:number):Anchor => ({
  x:x/imageW*100,y:y/imageH*100,w:w/imageW*100,h:h/imageH*100,
});
export const mountainTerraceRegions = {
  desktop:patch(250,925,350,330,1215,1295),
  mobile:patch(208,1180,278,380,941,1672),
} as const;
