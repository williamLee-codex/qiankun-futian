import { useEffect, useRef } from "react";

export type BackLayer = { name: string; close: () => void };

/** Closes the topmost open layer; returns false when nothing was open. */
export function closeTopLayer(layers: readonly BackLayer[], isOpen: (name: string) => boolean): string | null {
  const open = layers.filter(layer => isOpen(layer.name));
  const top = open.at(-1);
  if (!top) return null;
  top.close();
  return top.name;
}

/**
 * Android back walks the farm's own layers first: a dialog, then a panel, then
 * the hall visit. Only when nothing is open does the press fall through to the
 * host, which owns leaving the farm for 御策羅盤.
 */
export function useAndroidBack(input: {
  enabled: boolean;
  layers: readonly BackLayer[];
  isOpen: (name: string) => boolean;
}) {
  const latest = useRef(input);
  latest.current = input;

  useEffect(() => {
    const view = (globalThis as {
      window?: {
        history: { pushState(state: unknown, title: string): void };
        addEventListener(type: "popstate", listener: () => void): void;
        removeEventListener(type: "popstate", listener: () => void): void;
      };
    }).window;
    if (!input.enabled || !view) return;
    const onPop = () => {
      const { layers, isOpen } = latest.current;
      const closed = closeTopLayer(layers, isOpen);
      // Keep one sentinel in front of the farm while a layer is open, so a
      // second press closes the next layer instead of leaving the farm.
      if (closed) view.history.pushState({ farmBack: true }, "");
    };
    view.addEventListener("popstate", onPop);
    view.history.pushState({ farmBack: true }, "");
    return () => { view.removeEventListener("popstate", onPop); };
  }, [input.enabled]);
}
