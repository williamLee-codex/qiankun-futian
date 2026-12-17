import {useEffect,useRef} from "react";

export type FarmBackLayer={name:string;open:boolean;close:()=>void | false};
const key="__qiankunFarmAndroidBackV2";

type FarmBackBrowser = {
  history: {
    state: Record<string, unknown> | null;
    pushState(data: Record<string, unknown>, unused: string): void;
    back(): void;
  };
  addEventListener(type: "popstate", handler: () => void): void;
  removeEventListener(type: "popstate", handler: () => void): void;
};
type FarmBackGlobals = { window?: FarmBackBrowser; navigator?: { userAgent?: string } };
const browserGlobals = globalThis as FarmBackGlobals;

export function isAndroidFarmClient(agent:string|undefined=browserGlobals.navigator?.userAgent){
  return typeof agent==="string" && /\bAndroid\b/i.test(agent);
}

/** The browser retains control at the Farm home. A temporary entry exists
 * only for Farm-owned layers on Android; browser back closes one at a time. */
export function useAndroidFarmBack(enabled:boolean,layers:readonly FarmBackLayer[]){
  const latest=useRef(layers);
  latest.current=layers;
  const removing=useRef(false);
  const hasLayer=layers.some(layer=>layer.open);
  function arm(browser:FarmBackBrowser){
    if(browser.history.state?.[key]===true)return;
    browser.history.pushState({...browser.history.state,[key]:true},"");
  }
  useEffect(()=>{
    const browser=browserGlobals.window;
    if(!enabled||!browser)return;
    const onPop=()=>{
      if(removing.current){
        removing.current=false;
        if(latest.current.some(layer=>layer.open))arm(browser);
        return;
      }
      // A forward traversal lands on the guard, not on the underlying entry.
      if(browser.history.state?.[key]===true)return;
      const open=latest.current.filter(layer=>layer.open);
      if(open.length===0)return;
      const closed=open.at(-1)?.close();
      if(closed===false||open.length>1)arm(browser);
    };
    browser.addEventListener("popstate",onPop);
    return ()=>browser.removeEventListener("popstate",onPop);
  },[enabled]);
  useEffect(()=>{
    const browser=browserGlobals.window;
    if(!enabled||!browser||removing.current)return;
    if(hasLayer)arm(browser);
    else if(browser.history.state?.[key]===true){
      // Close buttons still work. Remove the now-unused entry without
      // converting this cleanup into another user's back action.
      removing.current=true;
      browser.history.back();
    }
  });
}
