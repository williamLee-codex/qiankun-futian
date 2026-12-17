import React from "react";
import {createRoot} from "react-dom/client";
import {TerraceScene} from "./grid-ui/TerraceScene.tsx";
const params=new URLSearchParams(location.search);
const variant=params.get("variant")==="desktop"?"desktop":"mobile";
const sceneId=params.get("scene")??"12";
const layer=sceneId==="01"?1:Number(params.get("level")??12);
const compact=params.get("level")==="11";
const count=layer===1?16:compact?100:120;
const columns=Math.min(count,Math.ceil(Math.sqrt(3*count)));
const X=globalThis as typeof globalThis&{__lastHit?:string};
const artRoot="./art";
const tiles=Array.from({length:count},(_,i)=>{
 const material=["soil","root","rock"][i%3];
 return {slot:i+1,row:Math.floor(i/columns),col:i%columns,waterEdge:i<columns,
  hp:i===0?0:[120,250,400][i%3],canHit:i>0&&(i<columns||i===columns),
  id:"test-cell-"+(i+1),label:material==="rock"?"岩石":material==="root"?"樹根":"荒土",
  layerAsset:artRoot+"/terrain-"+(i===0?"water":material)+".webp",
  crackAsset:i>0&&i%3===1?artRoot+"/crack-light.webp":undefined
 };
});
createRoot(document.querySelector("#root")!).render(<TerraceScene variant={variant} layer={{layer,sceneId,hasSpringSource:layer===1}} assetRoot={artRoot}
 obstacles={[]} spiritBoard={tiles} onHitObstacle={id=>{X.__lastHit=id;}} />);
