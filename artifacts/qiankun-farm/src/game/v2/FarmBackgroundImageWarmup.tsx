import { farmArtworkPath } from "./farmArtworkAliases";
import { useEffect, useRef } from "react";
import { FARM_COIN_ART_PATH } from "./FarmCoinWalletArtLayout";
import { cancelFarmWalletArtwork, getFarmWalletArtwork } from "./farmWalletArtwork";

const MAIN_SCENE = /\/images\/farm\/farm-scene-(desktop|mobile)\.(png|webp)$/;
const LOCAL_ASSET = /^(?:images\/(?:farm|plants)\/|first-purchase\/).+\.(?:png|webp|jpe?g|svg|avif)$/i;
const UNUSED_ART = /(?:\/(?:coin-conversion-approved\.legacy|coin-conversion)\.png|\/formations\/(?:jiuxiao-zaohua\.png|xuanling-juyuan\.png|taixu-xinghe-formation\.webp))$/;
const FEATURE_ART: Array<[RegExp, RegExp | string]> = [
  [/金幣轉換/, FARM_COIN_ART_PATH],
  [/簽到/, /30-day-signin/],
  [/守護大陣|護陣/, /\/formations\/[^/]+-approved\.png$/],
  [/洞府/, /cave-scene-.*\.webp$/],
  [/福田倉庫/, /inventory\/warehouse-/],
  [/乾坤寶囊/, /inventory\/treasure-bag-/],
  [/專屬農夫/, /four-approved\/farmer(?:-mobile)?\.png$|characters\/farmer-(?:female|male)\.png$/],
  [/福田耕作/, /four-approved\/cultivation(?:-mobile)?\.(?:webp|png)$/],
  [/尋星犬|辟邪狻猊|噬時諦聽|乾坤麒麟|靈獸/, /characters\/|pet-descriptions|four-approved\/(?:pets|pet-mobile|food|[^/]+\.webp)/],
  [/盆栽/, /pot-synthesis-sign\.webp$/],
  [/新手六倍/, /newcomer-6x/],
  [/首儲獎勵/, /first-recharge-panel\.png$/],
];

export function farmWarmupPaths(files: object, wide: boolean) {
  const opposite = wide ? "mobile" : "desktop";
  return [...new Set(Object.keys(files).map(farmArtworkPath))].filter((path) =>
    LOCAL_ASSET.test(path) &&
    !path.split("/").some((part) => !part || part === "." || part === "..") &&
    !/[\\?#:%]/.test(path) &&
    !MAIN_SCENE.test("/" + path) &&
    !UNUSED_ART.test(path) &&
    // These large scene and dashboard images are requested only when opened.
    !/^images\/farm\/(?:halls|bonus-board|mountain-terrace|task-dashboard)\//.test(path) &&
    !path.includes("-" + opposite + ".") &&
    !(!wide && /\/(?:cultivation|farmer|pets)\.png$/.test(path)) &&
    !(/cave-scene-.*\.png$/.test(path) && (path.replace(/\.png$/, ".webp") in files)),
  );
}

/** Farm-only network queue, mounted only after the authenticated state exists. */
export function FarmBackgroundImageWarmup({ blocked }: { blocked: boolean }) {
  const isBlocked = useRef(blocked);
  const interrupt = useRef<() => void>(() => {});
  useEffect(() => {
    isBlocked.current = blocked;
    interrupt.current();
  }, [blocked]);
  useEffect(() => {
    const base = import.meta.env.BASE_URL ?? "/";
    // Standalone development/legacy Farm mounts have no release inventory.
    if (base !== "/farm-v2/") return;
    const life = new AbortController();
    let phaseReady = false;
    let loadingList = false;
    let timer = 0;
    let waitingUntil = 0;
    let featured: RegExp | string | undefined;
    const isFeatured = (path: string) => typeof featured === "string" ? path === featured : Boolean(featured?.test(path));
    let sceneUnderTest = "";
    let paths: string[] = [];
    let active: { img: HTMLImageElement; path: string; priority: boolean; deadline: number } | null = null;
    const complete = new Set<string>();
    const stats = (path: string) => performance.getEntriesByName(new URL(base + path, location.origin).href)
      .some((e) => e.entryType === "resource" && (e as PerformanceResourceTiming).responseEnd > 0 &&
        ((e as PerformanceResourceTiming).decodedBodySize > 0 || (e as PerformanceResourceTiming).encodedBodySize > 0));
    function cancelActive() {
      if (!active) return;
      clearTimeout(active.deadline);
      active.img.onload = null;
      active.img.onerror = null;
      if (active.path === FARM_COIN_ART_PATH) cancelFarmWalletArtwork(active.img);
      else active.img.removeAttribute("src");
      active = null;
    }
    function schedule(delay = 120) {
      clearTimeout(timer);
      if (!life.signal.aborted && phaseReady) timer = window.setTimeout(pump, delay);
    }
    function pump() {
      if (life.signal.aborted || active || document.hidden || isBlocked.current) return;
      const pending = paths.filter((path) => {
        if (!complete.has(path) && stats(path)) complete.add(path);
        return !complete.has(path);
      });
      const priorityPath = featured ? pending.find(isFeatured) : undefined;
      if (!priorityPath && Date.now() < waitingUntil) return schedule(waitingUntil - Date.now());
      const path = priorityPath ?? pending[0];
      if (priorityPath) featured = undefined;
      if (!path) return;
      const priority = priorityPath ? "high" : "low";
      const img = path === FARM_COIN_ART_PATH ? getFarmWalletArtwork(base + path, priority) : new Image();
      if (path !== FARM_COIN_ART_PATH) img.fetchPriority = priority;
      const settle = () => {
        if (active?.img !== img) return;
        clearTimeout(active.deadline);
        complete.add(path);
        active = null;
        schedule();
      };
      img.onload = settle;
      img.onerror = settle;
      active = { img, path, priority: Boolean(priorityPath), deadline: window.setTimeout(() => {
        if (active?.img !== img) return;
        cancelActive();
        complete.add(path);
        schedule();
      }, 25000) };
      if (!img.getAttribute("src")) img.src = base + path;
      if (img.complete && img.naturalWidth > 0) settle();
    }
    function waitAroundInput(e: Event) {
      waitingUntil = Date.now() + 850;
      const element = e.target instanceof Element ? e.target.closest("button,[role=button],a") : null;
      const caption = element ? [element.getAttribute("aria-label"), element.getAttribute("title"), element.textContent].join(" ") : "";
      featured = FEATURE_ART.find(([control]) => control.test(caption))?.[1];
      if (active && isFeatured(active.path)) {
        active.img.fetchPriority = "high";
        active.priority = true;
        featured = undefined;
      } else if (active && (!active.priority || featured)) {
        cancelActive();
      }
      // Start the requested artwork in capture, before the panel mounts its own image.
      if (featured && phaseReady) {
        clearTimeout(timer);
        pump();
      } else {
        schedule(850);
      }
    }
    function pauseOrResume() {
      if (isBlocked.current || document.hidden) {
        cancelActive();
        clearTimeout(timer);
      } else {
        schedule();
      }
    }
    interrupt.current = pauseOrResume;
    function afterScene() {
      if (phaseReady || loadingList || life.signal.aborted) return;
      const img = Array.from(document.querySelectorAll<HTMLImageElement>(".farm-v2-scene-original"))
        .find((candidate) => MAIN_SCENE.test(new URL(candidate.currentSrc || candidate.src, location.origin).pathname));
      if (!img?.complete || !img.naturalWidth || img.currentSrc === sceneUnderTest) return;
      sceneUnderTest = img.currentSrc;
      void img.decode().catch(() => undefined).then(() => {
        requestAnimationFrame(() => requestAnimationFrame(() => {
          if (life.signal.aborted || loadingList || phaseReady || !img.isConnected || !img.naturalWidth) return;
          loadingList = true;
          void fetch(base + "farm-release.json", { signal: life.signal, priority: "low" })
            .then((res) => res.ok ? res.json() : null)
            .then((manifest: { schema?: number; files?: object } | null) => {
              if (life.signal.aborted || manifest?.schema !== 1 || !manifest.files || typeof manifest.files !== "object") return;
              const wide = matchMedia("(min-width:768px)").matches;
              paths = farmWarmupPaths(manifest.files, wide);
              phaseReady = true;
              schedule();
            }).catch(() => {});
        }));
      });
    }
    const observer = new MutationObserver(afterScene);
    observer.observe(document.body, { childList: true, subtree: true });
    document.addEventListener("load", afterScene, true);
    document.addEventListener("click", waitAroundInput, true);
    document.addEventListener("keydown", waitAroundInput, true);
    document.addEventListener("visibilitychange", pauseOrResume);
    afterScene();
    return () => {
      life.abort();
      cancelActive();
      clearTimeout(timer);
      observer.disconnect();
      document.removeEventListener("load", afterScene, true);
      document.removeEventListener("click", waitAroundInput, true);
      document.removeEventListener("keydown", waitAroundInput, true);
      document.removeEventListener("visibilitychange", pauseOrResume);
      interrupt.current = () => {};
    };
  }, []);
  return null;
}
