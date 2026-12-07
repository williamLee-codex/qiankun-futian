import { useState } from "react";
import {
  FORMATION_DEFINITIONS,
  formationPurchaseCost,
  highestOwnedFormation,
} from "./formationCatalog";
import { FORMATION_NAMES } from "./formationSourcesRuntime";
import { formationArtwork } from "./formationArtwork";
import "./farmFormationPanel.css";

export type FormationRow = { id: string; expiresAt: number | null };

const percent = (ratio: { numerator: number; denominator: number }) =>
  Math.round((ratio.numerator / ratio.denominator - 1) * 100);

/**
 * Artwork-first 護陣 panel: the approved illustration is the panel, the three
 * formations are its selectable plates, and every state comes from the server
 * snapshot (owned / equipped / purchasable).
 */
export function FarmFormationPanel(props: {
  formations: readonly FormationRow[];
  activeFormation: string | null;
  clock: number;
  busy: boolean;
  onSwitch: (formationId: string | null) => void;
  onPurchase: (input: { id: string; cost: number; upgradeFrom: string | null }) => void;
}) {
  const [chosenId, setChosenId] = useState<string | null>(null);
  const owned = (id: string) =>
    props.formations.some(
      (row) => row.id === id && (row.expiresAt === null || row.expiresAt > props.clock),
    );
  const highest = highestOwnedFormation(props.formations, props.clock);
  const equippedDefinition =
    FORMATION_DEFINITIONS.find((d) => d.id === props.activeFormation && owned(d.id)) ?? null;
  const selected =
    FORMATION_DEFINITIONS.find((d) => d.id === chosenId) ??
    equippedDefinition ??
    FORMATION_DEFINITIONS[0];
  const selectedOwned = owned(selected.id);
  const equipped = props.activeFormation === selected.id;
  const cost = formationPurchaseCost(selected, highest);
  const upgrade =
    !selectedOwned && highest !== null && highest.priceCrystals < selected.priceCrystals;
  const art = formationArtwork(selected.id);
  const expiresAt = props.formations.find((row) => row.id === selected.id)?.expiresAt ?? null;

  return (
    <section className="farm-formation-panel" aria-label="洞府護陣管理">
      <div className="farm-formation-stage">
        {art && (
          <img
            className="farm-formation-hero"
            src={art}
            alt={`${selected.name}核定美術`}
            draggable={false}
          />
        )}
        <div className="farm-formation-plate">
          <h3>{selected.name}</h3>
          <p>
            {equipped
              ? "運作中・洞府入口與洞府內皆可見護陣光影"
              : selectedOwned
                ? "已持有・可隨時裝備"
                : upgrade
                  ? `可升級補差額 ${cost} 水晶`
                  : `永久持有・${selected.priceCrystals} 水晶`}
            {expiresAt !== null && `・有效至 ${new Date(expiresAt).toLocaleString("zh-TW")}`}
          </p>
          <ul className="farm-formation-bonus">
            <li>生長 +{percent(selected.bonusRatios.growthSpeed)}%</li>
            <li>收成 +{percent(selected.bonusRatios.harvestYield)}%</li>
            <li>金幣 +{percent(selected.bonusRatios.coinReward)}%</li>
            <li>靈寵 +{percent(selected.bonusRatios.petAssist)}%</li>
          </ul>
          <div className="farm-formation-actions">
            {selectedOwned ? (
              <button
                type="button"
                disabled={props.busy}
                onClick={() => props.onSwitch(equipped ? null : selected.id)}
              >
                {equipped ? "卸下護陣" : "裝備護陣"}
              </button>
            ) : (
              <button
                type="button"
                disabled={props.busy || (highest !== null && highest.priceCrystals >= selected.priceCrystals)}
                onClick={() =>
                  props.onPurchase({
                    id: selected.id,
                    cost,
                    upgradeFrom: upgrade ? highest!.id : null,
                  })
                }
              >
                {upgrade ? `升級補差額 ${cost} 水晶` : `購買 ${selected.priceCrystals} 水晶`}
              </button>
            )}
          </div>
        </div>
      </div>
      <div className="farm-formation-strip" role="list" aria-label="可選護陣">
        {FORMATION_DEFINITIONS.map((definition) => {
          const isOwned = owned(definition.id);
          const isEquipped = props.activeFormation === definition.id;
          const artwork = formationArtwork(definition.id);
          return (
            <button
              key={definition.id}
              type="button"
              role="listitem"
              aria-pressed={selected.id === definition.id}
              className={
                "farm-formation-card" +
                (isEquipped ? " is-active" : "") +
                (isOwned ? " is-owned" : "")
              }
              onClick={() => setChosenId(definition.id)}
            >
              {artwork && <img src={artwork} alt="" aria-hidden="true" draggable={false} />}
              <span className="farm-formation-card-name">
                {FORMATION_NAMES[definition.id] ?? definition.name}
              </span>
              <span className="farm-formation-card-state">
                {isEquipped ? "運作中" : isOwned ? "已持有" : `${definition.priceCrystals} 水晶`}
              </span>
            </button>
          );
        })}
      </div>
      <div role="list" aria-label="持有護陣道具" className="farm-formation-owned">
        {props.formations.map((row) => {
          const active = props.activeFormation === row.id;
          const expired = row.expiresAt !== null && row.expiresAt <= props.clock;
          if (expired) return null;
          return (
            <div role="listitem" key={row.id} className={active ? "is-active" : undefined}>
              <strong>{FORMATION_NAMES[row.id] ?? "洞府護陣"}</strong>
              <span>{row.expiresAt === null ? "永久有效" : `有效至 ${new Date(row.expiresAt).toLocaleString("zh-TW")}`}</span>
              <span>{active ? "裝備中" : "未裝備"}</span>
              <button
                type="button"
                disabled={props.busy}
                onClick={() => props.onSwitch(active ? null : row.id)}
              >
                {active ? "卸下" : "裝備"}
              </button>
            </div>
          );
        })}
        {props.formations.filter((row) => row.expiresAt === null || row.expiresAt > props.clock).length === 0 && (
          <p>目前沒有持有任何護陣道具。</p>
        )}
      </div>
    </section>
  );
}
