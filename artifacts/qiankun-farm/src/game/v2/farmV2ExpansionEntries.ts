// View-only tour destinations, anchored to the unchanged painted Farm exterior.
export type FarmExpansionEntry = "heaven"|"merit"|"mountain";
export type FarmExpansionOpen = (entry:FarmExpansionEntry, source:HTMLButtonElement)=>void;
export const expansionEntryNames:Record<FarmExpansionEntry,string> = {
  heaven:"天道殿", merit:"功德殿", mountain:"靈山",
};
type Anchor = Readonly<{x:number;y:number;w:number;h:number}>;
export const expansionEntryAnchors:Readonly<Record<"desktop"|"mobile",Record<FarmExpansionEntry,Anchor>>> = {
  desktop: {
    heaven:{x:8.8,y:4.35,w:8.1,h:6.6},
    merit:{x:19.65,y:5.1,w:6.3,h:6.2},
    mountain:{x:10.3,y:28.1,w:13.6,h:8.1},
  },
  mobile: {
    heaven:{x:17.1,y:9.9,w:10.8,h:6.2},
    merit:{x:9.5,y:21.25,w:10.8,h:7.2},
    mountain:{x:9.15,y:34.2,w:11.2,h:5.8},
  },
};
