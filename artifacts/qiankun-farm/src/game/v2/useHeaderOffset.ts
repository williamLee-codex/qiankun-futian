import { useEffect } from "react";

/**
 * 以共用 Header 的實際高度設定 --farm-header-offset。
 * 只讀取既有 Header 的位置，不修改 Header 本身；找不到時保留 CSS 預設值。
 */
export function useHeaderOffset(): void {
  useEffect(() => {
    if (typeof window === "undefined") return;
    const root = document.documentElement;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const header = document.querySelector("header");
      const height = header instanceof HTMLElement ? header.getBoundingClientRect().bottom : 0;
      if (height > 0) root.style.setProperty("--farm-header-offset", `${Math.round(height)}px`);
    };
    const schedule = () => { if (!frame) frame = window.requestAnimationFrame(measure); };
    schedule();
    window.addEventListener("resize", schedule);
    window.addEventListener("scroll", schedule, { passive: true });
    return () => {
      window.removeEventListener("resize", schedule);
      window.removeEventListener("scroll", schedule);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, []);
}
