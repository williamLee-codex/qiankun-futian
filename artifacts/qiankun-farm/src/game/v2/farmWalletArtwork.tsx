// One public, approved Farm V2 panel image per page. Retaining the actual
// image node avoids a repeat transfer if the browser evicts its HTTP cache.
let retained: HTMLImageElement | undefined;

export function getFarmWalletArtwork(src: string, priority: "low" | "high") {
  const url = new URL(src, window.location.href).href;
  if (retained?.src === url && (!retained.complete || retained.naturalWidth > 0)) {
    if (priority === "high") retained.fetchPriority = "high";
    return retained;
  }
  const img = new Image();
  img.fetchPriority = priority;
  retained = img;
  return img;
}

export function cancelFarmWalletArtwork(img: HTMLImageElement) {
  if (retained !== img || img.fetchPriority === "high" || img.naturalWidth > 0) return;
  retained = undefined;
  img.removeAttribute("src");
}
