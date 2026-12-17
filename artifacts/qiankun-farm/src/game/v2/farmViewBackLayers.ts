import type { BackLayer } from "./farmAndroidBack";

export type FarmBackLayerInput = { name: string; open: boolean; close: () => void };

/**
 * Android back walks the farm's surfaces from the background forward, so the
 * caller lists them bottom first and a dialog that sits above a panel closes
 * before it. A surface that is not open is never closed, even if a later one
 * already handled the press.
 */
export function farmBackLayers(inputs: readonly FarmBackLayerInput[]): {
  layers: readonly BackLayer[];
  isOpen: (name: string) => boolean;
} {
  const open = new Map(inputs.map((input) => [input.name, input.open]));
  return {
    layers: inputs.map(({ name, close }) => ({ name, close })),
    isOpen: (name) => open.get(name) ?? false,
  };
}
