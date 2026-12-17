import {useEffect,useRef} from "react";

export type FarmBackLayer={name:string;open:boolean;close:()=>void | false};
const key="__qiankunFarmAndroidBackV2";

export function isAndroidFarmClient(agent:string|undefined=globalThis.navigator?.userAgent){
  return typeof agent==="string" && /\bAndroid\b/i.test(agent);
}

/** The browser retains control at the Farm home. A temporary entry exists
 * only for Farm-owned layers on Android; browser back closes one at a time. */
export function useAndroidFarmBack(enabled:boolean,layers:readonly FarmBackLayer[]){
  const latest=useRef(layers);
  latest.current=layers;
  const removing=useRef(false);
  const hasLayer=layers.some(layer=>layer.open);
  function arm(){
    if(window.history.state?.[key]===true)return;
    window.history.pushState({...window.history.state,[key]:true},"");
  }
  useEffect(()=>{
    if(!enabled)return;
    function onPop(){
      if(removing.current){
        removing.current=false;
        if(latest.current.some(layer=>layer.open))arm();
        return;
      }
      // A forward traversal lands on the guard, not on the underlying entry.
      if(window.history.state?.[key]===true)return;
      const open=latest.current.filter(layer=>layer.open);
      if(open.length===0)return;
      const closed=open.at(-1)?.close();
      if(closed===false||open.length>1)arm();
    }
    window.addEventListener("popstate",onPop);
    return ()=>window.removeEventListener("popstate",onPop);
  },[enabled]);
  useEffect(()=>{
    if(!enabled||removing.current)return;
    if(hasLayer)arm();
    else if(window.history.state?.[key]===true){
      // Close buttons still work. Remove the now-unused entry without
      // converting this cleanup into another user's back action.
      removing.current=true;
      window.history.back();
    }
  });
}
