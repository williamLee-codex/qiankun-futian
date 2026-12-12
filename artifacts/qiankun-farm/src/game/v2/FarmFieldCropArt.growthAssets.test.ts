import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { expect,it } from "vitest";
import { FarmFieldCropArt,getFarmCropStage,getFarmCropVisibleHeight,type FarmCropStage } from "./FarmFieldCropArt";
import { SCENE_LAYOUTS } from "./sceneInteractionRuntime";
const stages=[0,25,50,75,100] as const;
function htmlFor(i:number,stage:FarmCropStage,quantity:number){
  const layout=SCENE_LAYOUTS.mobile;const land=layout.lands[i-1];
  return renderToStaticMarkup(createElement(FarmFieldCropArt,{landId:i,stage,quantity,
    soil:layout.plotSoil[i-1],center:layout.plotArtCenters[i-1],sceneSize:layout.plotArtSize,
    box:[land.w*941/100,land.h*1672/100],
  }));
}
it("uses stage-specific measured art for six fields without substituting mature artwork",()=>{
  for(let id=1;id<=6;id++)for(const stage of stages){
    const m=htmlFor(id,stage,1);
    const expected=stage===100?`${id}-0.webp`:`field-growth/${id}-${stage}.webp`;
    expect(m).toContain(`images/plants/${expected}`);
    expect(m.match(/<img\s/g)).toHaveLength(1);
  }
});
it("uses a single natural seed sprite per planted point and reduces field six seed size",()=>{
  for(let id=1;id<=6;id++)expect(htmlFor(id,0,2).match(/<img\s/g)).toHaveLength(2);
  expect(getFarmCropVisibleHeight(0,6)).toBeLessThan(getFarmCropVisibleHeight(0,1));
  expect(getFarmCropVisibleHeight(0,1)).toBeLessThan(getFarmCropVisibleHeight(25));
});
it("keeps all farm clocks and stages, applies 10/30/60/100% only to visible heights",()=>{
  expect([0,.2499,.25,.4999,.5,.7499,.75,1].map(p=>getFarmCropStage(p,false))).toEqual([0,0,25,25,50,50,75,75]);
  expect(getFarmCropStage(1,true)).toBe(100);
  const max=getFarmCropVisibleHeight(100);
  expect(getFarmCropVisibleHeight(25)).toBeCloseTo(max*.1);
  expect(getFarmCropVisibleHeight(50)).toBeCloseTo(max*.3);
  expect(getFarmCropVisibleHeight(75)).toBeCloseTo(max*.6);
  for(const layout of Object.values(SCENE_LAYOUTS))
    expect(max).toBeGreaterThanOrEqual(Math.max(...layout.lands.map(l=>l.h*.01*layout.plotArtSize[1]))/2);
});
it("keeps the exact same root positions at all five stages",()=>{
  for(let id=1;id<=6;id++){
    const roots=(stage:FarmCropStage)=>[...htmlFor(id,stage,3).matchAll(/class="farm-v2-crop-unit"[^>]*style="([^"]+)"/g)].map(m=>m[1]);
    const expected=roots(100);expect(expected).toHaveLength(3);
    for(const stage of stages)expect(roots(stage)).toEqual(expected);
  }
});
it("keeps crop art behind label text with no new background or label style",()=>{
   const css=readFileSync(new URL("./farmSceneInteraction.css",import.meta.url),"utf8");
   expect(css).toMatch(/\.farm-v2-land-label-layer\s*\{[^}]*z-index\s*:\s*7/);
   expect(css).toContain("pointer-events:none; filter:none; isolation:isolate");
   expect(css).toMatch(/\.farm-v2-land-label-layer > \.farm-v2-land-caption \{[^}]*background:none/);
});
