import { useEffect, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";

const HOST_ID = "farm-v2-hud-layer";

/**
 * 懸浮層。fixed 定位在祖先有 transform／filter／contain 時會失效並隨內容捲動，
 * 因此把懸浮元件掛到 body 下的獨立圖層，脫離遊戲場景的捲動容器。
 */
export function FarmHudLayer({ children, sceneRef }: {
  children: ReactNode;
  sceneRef?: RefObject<HTMLElement | null>;
}) {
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

  useEffect(() => {
    const anchor = sceneRef?.current;
    const scene = anchor?.querySelector<HTMLElement>(".farm-v2-canvas.exterior") ?? anchor;
    if (!host || !scene) return;

    const measure = () => {
      const bounds = scene.getBoundingClientRect();
      // Use the visible iframe viewport, not the outer site or a guessed max width.
      const viewport = window.visualViewport;
      const width = document.documentElement.clientWidth || window.innerWidth;
      const visibleLeft = viewport?.offsetLeft ?? 0;
      const visibleRight = Math.min(width, visibleLeft + (viewport?.width ?? width));
      host.style.setProperty("--farm-hud-scene-left", `${Math.max(bounds.left, visibleLeft, 0)}px`);
      host.style.setProperty("--farm-hud-scene-right", `${Math.max(0, width - Math.min(bounds.right, visibleRight))}px`);
      // Keep both controls on the same line without following vertical document scroll.
      host.style.setProperty("--farm-hud-scene-top", `${Math.max(0, bounds.top + window.scrollY)}px`);
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(scene);
    if (anchor && anchor !== scene) observer?.observe(anchor);
    window.addEventListener("resize", measure);
    window.visualViewport?.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
      window.visualViewport?.removeEventListener("resize", measure);
      for (const edge of ["left", "right", "top"]) host.style.removeProperty(`--farm-hud-scene-${edge}`);
    };
  }, [host, sceneRef]);

  return host ? createPortal(children, host) : null;
}
