import { useState, type RefObject } from "react";
import "./farmTerracePanels.css";
import { FarmTerraceChestBag } from "./FarmTerraceChestBag";
import { FarmFruitShopPanel } from "./FarmFruitShopPanel";
import { FarmTreasureDisplayPanel } from "./FarmTreasureDisplayPanel";
import type { FarmTerraceChestTransport } from "./farmTerraceChestTransport";
import type { FarmFruitShopTransport } from "./farmTerraceFruitShopTransport";
import type { FarmTreasureTransport } from "./farmTerraceTreasureTransport";

type Tab = "chests" | "fruit" | "treasure";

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
}) {
  const tabs: { id: Tab; label: string }[] = [
    ...(props.chests ? [{ id: "chests" as const, label: "寶箱" }] : []),
    ...(props.fruitShop ? [{ id: "fruit" as const, label: "仙果寶閣" }] : []),
    ...(props.treasure ? [{ id: "treasure" as const, label: "仙緣珍藏" }] : []),
  ];
  const [tab, setTab] = useState<Tab>(tabs[0]?.id ?? "chests");
  if (tabs.length === 0) return null;

  return (
    <div className="terrace-hub">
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
    </div>
  );
}
