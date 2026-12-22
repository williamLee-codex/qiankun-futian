import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

const HOST_ID = "farm-v2-hud-layer";

/**
 * 懸浮層。fixed 定位在祖先有 transform／filter／contain 時會失效並隨內容捲動，
 * 因此把懸浮元件掛到 body 下的獨立圖層，脫離遊戲場景的捲動容器。
 */
export function FarmHudLayer({ children }: { children: ReactNode }) {
  const [host, setHost] = useState<HTMLElement | null>(null);

  useEffect(() => {
    let element = document.getElementById(HOST_ID);
    if (!element) {
      element = document.createElement("div");
      element.id = HOST_ID;
      element.className = "farm-v2-hud-layer";
      document.body.appendChild(element);
    }
    setHost(element);
    return () => {
      const current = document.getElementById(HOST_ID);
      if (current && current.childElementCount === 0) current.remove();
    };
  }, []);

  return host ? createPortal(children, host) : null;
}
