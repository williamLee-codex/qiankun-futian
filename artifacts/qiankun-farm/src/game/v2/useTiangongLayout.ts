import { useEffect, useState } from "react";
import type { TiangongLayout } from "./tiangongScenes";

/** The only layout breakpoint in 天工仙境: phones get the mobile line, everything wider the desktop line. */
export const TIANGGONG_LAYOUT_QUERY = "(min-width: 768px)";

function currentLayout(): TiangongLayout {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return "desktop";
  return window.matchMedia(TIANGGONG_LAYOUT_QUERY).matches ? "desktop" : "mobile";
}

/** Follows the viewport, including rotation and window resizing, so nobody switches device by hand. */
export function useTiangongLayout(): TiangongLayout {
  const [layout, setLayout] = useState<TiangongLayout>(currentLayout);
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const query = window.matchMedia(TIANGGONG_LAYOUT_QUERY);
    const sync = () => setLayout(query.matches ? "desktop" : "mobile");
    sync();
    query.addEventListener?.("change", sync);
    return () => query.removeEventListener?.("change", sync);
  }, []);
  return layout;
}
