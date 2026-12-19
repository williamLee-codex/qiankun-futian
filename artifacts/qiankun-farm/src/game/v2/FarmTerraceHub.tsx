import { useState, type RefObject } from "react";
import "./farmTerracePanels.css";
import { FarmTerraceChestBag } from "./FarmTerraceChestBag";
import { FarmFruitShopPanel } from "./FarmFruitShopPanel";
import { FarmTreasureDisplayPanel } from "./FarmTreasureDisplayPanel";
import type { FarmTerraceChestTransport } from "./farmTerraceChestTransport";
import type { FarmFruitShopTransport } from "./farmTerraceFruitShopTransport";
import type { FarmTreasureTransport } from "./farmTerraceTreasureTransport";
import type { TerraceTransport } from "./terrace664/terrace664Transport";
import { FarmTerrace664 } from "./terrace664/FarmTerrace664";
import { TiangongSceneBackdrop } from "./TiangongSceneBackdrop";
import type { TiangongSceneCode } from "./tiangongScenes";

type Tab = "chests" | "fruit" | "treasure" | "grid";

const sceneByTab: Record<Tab, TiangongSceneCode> = {
  chests: "TG-08", fruit: "TG-10", treasure: "TG-11", grid: "TG-02",
};

/**
 * One terrace surface: the released chest bag plus the two shops that are only
 * offered when the server reports their capability.
 */
export function FarmTerraceHub(props: {
  pending?: RefObject<import("./farmTerraceChestTransport").FarmTerraceChestCommand | null>;
  assetBase: string;
  chests?: { transport: FarmTerraceChestTransport; artwork?: boolean };
  fruitShop?: FarmFruitShopTransport;
  treasure?: FarmTreasureTransport;
  /** 664 grid; only bound while the server reports the capability. */
  grid664?: TerraceTransport;
  sceneBackRef?: { current: (() => boolean) | null };
}) {
  const tabs: { id: Tab; label: string }[] = [
    ...(props.chests ? [{ id: "chests" as const, label: "寶箱" }] : []),
    ...(props.fruitShop ? [{ id: "fruit" as const, label: "仙果寶閣" }] : []),
    ...(props.treasure ? [{ id: "treasure" as const, label: "仙緣珍藏" }] : []),
    ...(props.grid664 ? [{ id: "grid" as const, label: "仙緣梯田" }] : []),
  ];
  const [tab, setTab] = useState<Tab>(tabs[0]?.id ?? "chests");
  if (tabs.length === 0) return null;

  return (
    <div className="terrace-hub">
      <TiangongSceneBackdrop scene={sceneByTab[tab]} className="terrace-hub__scene">
        {tabs.length > 1 && (
          <div className="terrace-hub__tabs" role="tablist" aria-label="天工仙境">
            {tabs.map(entry => (
              <button key={entry.id} type="button" role="tab" aria-selected={tab === entry.id}
                className={tab === entry.id ? "is-active" : undefined} onClick={() => setTab(entry.id)}>
                {entry.label}
              </button>
            ))}
          </div>
        )}
        {tab === "chests" && props.chests && (
          <FarmTerraceChestBag pending={props.pending} assetBase={props.assetBase} {...props.chests} />
        )}
        {tab === "fruit" && props.fruitShop && <FarmFruitShopPanel transport={props.fruitShop} />}
        {tab === "treasure" && props.treasure && <FarmTreasureDisplayPanel transport={props.treasure} />}
        {tab === "grid" && props.grid664 && <FarmTerrace664 transport={props.grid664} assetBase={props.assetBase}
          sceneBackRef={props.sceneBackRef} />}
      </TiangongSceneBackdrop>
    </div>
  );
}
