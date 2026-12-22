import { farmArtworkUrl } from "./farmArtworkAliases";
import { verifiedArt, artBox, PanelArtwork } from "./FarmFourApprovedPanels";
import { activeFarmSpirit, confirmedFarmSpiritBorrowProtection, resolveFarmSpiritPresence, type FarmSpiritOverview } from "./farmSpiritOverview";
import { PotSynthesisGrid } from "./PotSynthesisGrid";
const unavailableWallet = async (): Promise<{ coins: number }> => { throw new Error("WALLET_UNAVAILABLE"); };
import { FORMATION_NAMES } from "./formationSourcesRuntime";
import { formationArtwork as formationArt } from "./formationArtwork";
import {
  FORMATION_DEFINITIONS,
  formationPurchaseCost,
  getFormationDefinition,
  highestOwnedFormation,
} from "./formationCatalog";
import { nextFarmMonthReset } from "./timeRuntime";
import { useEffect, useState, type ComponentProps, type ReactNode } from "react";
import {
  workshopState,
  workshopPublicState,
  type WorkshopWarehouse,
} from "./workshopRuntime";
import { FARM_V2_MISSIONS, rollMissionPeriods, type MissionState } from "./missionRuntime";
import { FARM_V2_PETS } from "./petRuntime";
import { RELEASED_DECOR } from "./decorCatalog";
import { LINLANG_ORDINARY_SLOT_LINGYUN } from "./linlangSeriesRules";
import { ownedLinlangArtwork,linlangOwnedEntry } from "./linlangCatalog";
function formationPercent(ratio: { numerator: number; denominator: number }): number {
  return Math.round((ratio.numerator / ratio.denominator - 1) * 100);
}
const BAG_CATEGORIES = ["材料", "碎片", "傢俱", "外型", "盆栽", "大陣", "其他"] as const;
type BagSlot = { key: string; name: string; count: number; icon: string | null };
const slotStyle = { minHeight: 96, border: "1px solid #a98c52", borderRadius: 10, background: "linear-gradient(150deg,#284336,#152c23)", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "space-between", padding: 6 } as const;
function BagGrid({ slots, label }: { slots: readonly BagSlot[]; label: string }) {
  return (
    <div role="list" aria-label={label} style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(92px,1fr))", gap: 10, padding: "12px 0" }}>
      {slots.map((slot) => (
        <div role="listitem" key={slot.key} style={slotStyle}>
          {slot.icon
            ? <img src={slot.icon} alt="" width="56" height="56" loading="lazy" style={{ objectFit: "contain", height: 56 }} />
            : <span aria-hidden="true" style={{ fontSize: 30, lineHeight: "56px" }}>◆</span>}
          <span style={{ fontSize: 12, color: "#f1dca4", textAlign: "center", lineHeight: 1.25 }}>{slot.name}</span>
          <strong style={{ alignSelf: "flex-end", color: "#fff1c2" }}>×{slot.count}</strong>
        </div>
      ))}
      {slots.length === 0 && <p style={{ gridColumn: "1/-1", margin: 0, color: "#b3c2b4" }}>此分類目前沒有物品。</p>}
    </div>
  );
}
export function FarmWorkshopPanel(props: {
  tab?: string;
  petId?: string | null;
  onTabChange?: (tab: string) => void;
  initialFriends?: { id: string }[];
  readFriends?: () => Promise<{ friends: { id: string }[] }>;
  visitFriend?: (id: string, destination: "cave" | "BORROW" | "ASSIST") => Promise<void>;
  readWallet?: () => Promise<{ coins: number }>;
  warehouse: WorkshopWarehouse;
  linlangCommerceEnabled?:boolean;
  linlangDisplayEnabled?:boolean;
  missions?: MissionState;
  dailyActivity?: ReactNode;
  weeklyOnly?: boolean;
  pets?: {
    owned: string[];
    activePetId: string | null;
    activeUntil: number | null;
  };
  busy: boolean;
  transact: ComponentProps<typeof PotSynthesisGrid>["transact"];
  refreshPotInventory?: () => Promise<boolean>;
  planterUpgrade?: ComponentProps<typeof PotSynthesisGrid>["upgrade"];
  chaosCrystalCycle?: ComponentProps<typeof PotSynthesisGrid>["chaosCrystalCycle"];
  spiritOverview?: FarmSpiritOverview | null;
}) {
  const [friends, setFriends] = useState<{ id: string }[]>(props.initialFriends ?? []),
    [friendLoading, setFriendLoading] = useState(false),
    [friendError, setFriendError] = useState("");
  const [localTab, setLocalTab] = useState("盆栽");
  const [decorPage,setDecorPage]=useState(0);
  const decorCataloguePageSize=6;
  const lastDecorPage=Math.ceil(RELEASED_DECOR.length/decorCataloguePageSize)-1;
  const [festivalCode, setFestivalCode] = useState("");
  const [formationView, setFormationView] = useState<"裝備" | "玄天陣典" | "領取與兌換">("裝備");
  const [previewOwned, setPreviewOwned] = useState("");
  const [previewCatalog, setPreviewCatalog] = useState<string>(FORMATION_DEFINITIONS[0].id);
  const [foodQuantity, setFoodQuantity] = useState(1);
  const [selectedPet, setSelectedPet] = useState<string>(() => props.petId ?? props.pets?.activePetId ?? props.pets?.owned[0] ?? FARM_V2_PETS[0].id);
  const [formationPurchase, setFormationPurchase] = useState<{
    id: string;
    cost: number;
    upgradeFrom: string | null;
  } | null>(null);
  const [bagCategory, setBagCategory] = useState<(typeof BAG_CATEGORIES)[number]>("材料");
  const tab = props.tab ?? localTab;
  const [clock, setClock] = useState(Date.now);
  useEffect(() => {
    if (tab !== "靈寵" && tab !== "護陣") return;
    setClock(Date.now());
    const timer = setInterval(() => setClock(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [tab]);
  const state = workshopState(props.warehouse), summary = workshopPublicState(props.warehouse);
  const bagInventoryAvailable = props.warehouse.workshop !== undefined;
  const linlangOwnedEnabled = props.linlangDisplayEnabled === true || props.linlangCommerceEnabled === true;
  const unlockedOrdinarySlots = props.linlangDisplayEnabled
    ? LINLANG_ORDINARY_SLOT_LINGYUN.filter(threshold => summary.lingyun >= threshold).length
    : summary.unlockedSlots;
  // A server snapshot may belong to the previous 05:00 period. Never offer
  // expired rewards while the server correctly rejects their claim.
  const missions = props.missions ? rollMissionPeriods(props.missions, Date.now()) : undefined;
  return (
    <section aria-label="福田倉庫與洞府管理" className={tab === "護陣" ? "farm-formation-workshop" : undefined}>
      {tab !== "乾坤寶囊" && tab !== "盆栽" && tab !== "護陣" && <nav>
        {["盆栽", "洞府", "任務", "靈寵", "好友"].map((t) => (
          <button
            key={t}
            onClick={() => (props.onTabChange ?? setLocalTab)(t)}
            aria-pressed={tab === t}
          >
            {t}
          </button>
        ))}
      </nav>}
      {tab === "乾坤寶囊" && (
        <nav aria-label="乾坤寶囊分類" style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          {BAG_CATEGORIES.map((category) => (
            <button key={category} type="button" aria-pressed={bagCategory === category} onClick={() => setBagCategory(category)}>
              {category}
            </button>
          ))}
        </nav>
      )}
      <fieldset disabled={props.busy}>
        {tab === "乾坤寶囊" && (
          <section aria-label="乾坤寶囊分類物品">
            {!bagInventoryAvailable && <p role="alert">伺服器尚未提供乾坤寶囊庫存，無法確認物品數量；已停止寶囊操作。</p>}
            {bagInventoryAvailable && bagCategory === "材料" && (
              <BagGrid label="材料背包格子" slots={[
                { key: "蘊靈砂", name: "蘊靈砂", count: state.materials.蘊靈砂 ?? 0, icon: farmArtworkUrl("images/farm/items/蘊靈砂.png") },
                { key: "九霄玉髓", name: "九霄玉髓", count: state.materials.九霄玉髓 ?? 0, icon: farmArtworkUrl("images/farm/items/九霄玉髓.png") },
              ]} />
            )}
            {bagInventoryAvailable && bagCategory === "碎片" && <p>碎片庫存尚未接入。</p>}
            {bagInventoryAvailable && bagCategory === "傢俱" && (
              <BagGrid label="傢俱背包格子" slots={state.decor.map(d => ({
                key: d.id,
                name: linlangOwnedEntry(props.warehouse,d.catalogId,linlangOwnedEnabled)?.name ?? "陳設",
                count: 1,
                icon: null,
              }))} />
            )}
            {bagInventoryAvailable && bagCategory === "外型" && <p>外型與稱號庫存尚未接入。</p>}
            {bagCategory === "盆栽" && <p>36 種盆栽的持有數量與合成操作統一在「盆栽合成」介面查看，不另設寶囊盆栽庫存。<button type="button" onClick={() => (props.onTabChange ?? setLocalTab)("盆栽")}>前往盆栽合成</button></p>}
            {bagCategory === "大陣" && (
              <>
                <BagGrid label="大陣道具格子" slots={(state.formations ?? []).map(f => ({
                  key: f.id,
                  name: FORMATION_NAMES[f.id] ?? "洞府靈陣",
                  count: 1,
                  icon: `${import.meta.env.BASE_URL ?? "/"}images/farm/formations/taixu-xinghe-formation.webp`,
                }))} />
                <p>
                  裝備、卸下或購買大陣，請進入洞府點選「靈陣」。
                </p>
              </>
            )}
            {bagInventoryAvailable && bagCategory === "其他" && (
              <BagGrid label="其他物品格子" slots={[
                { key: "petFood", name: "靈獸百味糧", count: state.petFood ?? 0, icon: null },
              ]} />
            )}
          </section>
        )}
        {tab === "盆栽" && <PotSynthesisGrid warehouse={props.warehouse} busy={props.busy} readWallet={props.readWallet ?? unavailableWallet} transact={props.transact} refreshFarm={props.refreshPotInventory} upgrade={props.planterUpgrade} chaosCrystalCycle={props.chaosCrystalCycle} />}
        {tab === "洞府" && (
          <>
            <h3>洞府陳設管理</h3>
            {props.linlangDisplayEnabled && <div role="group" aria-label="琳琅閣陳設模式">
              {([["auto", "自動陳設"], ["manual", "自行陳設"], ["none", "不陳設"]] as const)
                .map(([mode, label]) => (
                  <button key={mode} type="button" aria-pressed={state.decorMode === mode}
                    disabled={props.busy || state.decorMode === mode}
                    onClick={() => void props.transact({ kind: "setDecorMode", mode })}>{label}</button>
                ))}
            </div>}
            <p>
              靈韻 {summary.lingyun}・{props.linlangDisplayEnabled ? `可用普通陳設位 ${unlockedOrdinarySlots}/5` : `可用陳設位 ${summary.unlockedSlots}/6`}
            </p>
            {state.decor.map((d) => (
              <article key={d.id}>
                {linlangOwnedEntry(props.warehouse,d.catalogId,linlangOwnedEnabled)?.name}
                <label htmlFor={`decor-slot-${d.id}`}>位置</label>
                <select
                  id={`decor-slot-${d.id}`}
                  value={d.slot ?? ""}
                  onChange={(e) =>
                    void props.transact({
                      kind: "placeDecor",
                      decorId: d.id,
                      slot:
                        e.target.value === "" ? null : Number(e.target.value),
                    })
                  }
                >
                  <option value="">福田倉庫</option>
                  {Array.from({ length: 6 }, (_, i) => (
                    <option
                      key={i}
                      value={i + 1}
                      disabled={
                        i === 5 || i >= unlockedOrdinarySlots ||
                        !linlangOwnedEntry(props.warehouse,d.catalogId,linlangOwnedEnabled)
                      }
                    >
                      陳設位 {i + 1}（靈韻 {(props.linlangDisplayEnabled ? LINLANG_ORDINARY_SLOT_LINGYUN[i] : undefined) ?? i * 20}）
                    </option>
                  ))}
                </select>
              </article>
            ))}
            <details>
              <summary>陳設商店（V2）</summary>
              <section aria-label="原有陳設商品" className="farm-linlang-legacy-shop">
                <div className="farm-linlang-legacy-pieces">
                {RELEASED_DECOR.slice(decorPage*decorCataloguePageSize,(decorPage+1)*decorCataloguePageSize).map((c) => {
                  const artwork=ownedLinlangArtwork(c.id,import.meta.env.BASE_URL);
                  return <article key={c.id}>
                    {artwork?<><img src={artwork.path} alt="" width={1024} height={1024} loading="lazy" /><span>{c.name}</span></>:<span>{c.name}</span>}
                    <span>{c.price} 金幣</span>
                    <button type="button" aria-label={`購買${c.name}`}
                      onClick={() => {
                        if (
                          window.confirm(
                            `購買${c.name}，成本${c.price}金幣；首次圖鑑獎勵30金幣。`,
                          )
                        )
                          void props.transact({
                            kind: "buyDecor",
                            catalogId: c.id,
                          });
                      }}
                    >
                      購買入倉
                    </button>
                  </article>;
                })}
                </div>
                <nav className="farm-linlang-pages" aria-label="原有商品翻頁">
                  <button type="button" disabled={decorPage===0} aria-label="上一頁商品" onClick={()=>setDecorPage(decorPage-1)}>上一頁</button>
                  <span>{decorPage+1}／{lastDecorPage+1}</span>
                  <button type="button" disabled={decorPage===lastDecorPage} aria-label="下一頁商品" onClick={()=>setDecorPage(decorPage+1)}>下一頁</button>
                </nav>
              </section>
            </details>
          </>
        )}
        {tab === "任務" && (
          <>
            {props.dailyActivity}
            <h3>{props.dailyActivity || props.weeklyOnly ? "每週任務・主動領取" : "任務・主動領取"}</h3>
            {FARM_V2_MISSIONS.filter(m => (!props.dailyActivity && !props.weeklyOnly) || m.period === "WEEKLY").map((m) => (
              <article key={m.id}>
                {
                  (
                    {
                      MISSION_D01: "播種",
                      MISSION_D02: "收成",
                      MISSION_D03: "福田交易",
                      MISSION_D04: "每日全勤",
                      MISSION_W01: "每週播種",
                      MISSION_W02: "每週收成",
                      MISSION_W03: "每週交易",
                      MISSION_W04: "每週全勤",
                    } as Record<string, string>
                  )[m.id]
                }
                ・{missions?.progress[m.id]?.progress ?? 0}/{m.target}・
                {m.reward.coins}金幣＋{m.reward.materialId}
                {m.reward.materialQuantity}
                <button
                  disabled={
                    !missions?.progress[m.id]?.completed ||
                    missions.progress[m.id]?.claimed
                  }
                  onClick={() =>
                    void props.transact({
                      kind: "claimMission",
                      missionId: m.id,
                    })
                  }
                >
                  {missions?.progress[m.id]?.claimed ? "已領取" : "領取"}
                </button>
              </article>
            ))}
          </>
        )}
        {tab === "靈寵" && (() => {
          const petIndex = Math.max(0, FARM_V2_PETS.findIndex(candidate => candidate.id === selectedPet));
          const pet = FARM_V2_PETS[petIndex];
          const movePet = (step: -1 | 1) => setSelectedPet(current => {
            const index = Math.max(0, FARM_V2_PETS.findIndex(candidate => candidate.id === current));
            return FARM_V2_PETS[(index + step + FARM_V2_PETS.length) % FARM_V2_PETS.length].id;
          });
          const presence = resolveFarmSpiritPresence(props.pets, props.spiritOverview);
          const owned = presence?.owned.includes(pet.id) ?? false;
          const remaining = presence?.activePetId === pet.id ? Math.max(0, (presence.activeUntil ?? 0) - clock) : 0;
          const minutes = Math.ceil(remaining / 60_000);
          const cost = pet.acquisition.amount;
          const directId = pet.id === "尋星犬" || pet.id === "辟邪狻猊" ? pet.id : null;
          const requirement = pet.acquisition.kind === "coins" ? `${cost} 金幣` :
            pet.acquisition.kind === "crystals" ? `${cost} 水晶` : `累積儲值滿 ${cost} 水晶`;
          const confirmed = activeFarmSpirit(props.spiritOverview, clock);
          const fixed = props.spiritOverview?.fixedYieldEnabled ? (confirmed?.id === pet.id ? "生效中" : "上陣時生效") : "尚未啟用";
          const confirmedChance = props.spiritOverview?.revisedChanceEnabled === true
            ? confirmed?.id === pet.id ? "生效中" : "上陣時生效"
            : "尚未啟用";
          const abilities = {
            尋星犬: [{name:"前五田收成 +10%",status:fixed},{name:"播種時 10% 機率不扣種子",status:"尚未啟用"}],
            辟邪狻猊: [{name:"被好友借運時，作物損失減少 30%",status:confirmedFarmSpiritBorrowProtection(props.spiritOverview, clock) ? "生效中" :
              confirmed?.id===pet.id ? "生效未確認" : "上陣時生效"}],
            噬時諦聽: [{name:"主動借運有 50% 機率取得 2 倍作物",status:confirmedChance}],
            乾坤麒麟: [{name:"前五田收成 +15%",status:fixed},{name:"黃至天級盆栽合成有 10% 機率多得 1 盆",status:confirmedChance}],
          }[pet.id];
          return <div className="farm-four-stage farm-four-pets" role="list" aria-label="靈獸圖鑑">
            <div role="listitem">
            <PanelArtwork desktop="pets.png" mobile="pet-mobile.png" pet />
            <div className="farm-four-pet-options">{FARM_V2_PETS.map((entry, i) => <button type="button" key={entry.id} className="farm-four-control farm-four-pet-choice"
              style={artBox(12.5 + i * 8.8, 11.1, 8.5, 11.4)} aria-label={entry.id} aria-pressed={pet.id === entry.id}
              onClick={() => setSelectedPet(entry.id)}><img src={farmArtworkUrl(`images/farm/four-approved/${entry.id}.webp`)} alt="" /></button>)}</div>
            <div className="farm-four-pet-info">
            <output className="farm-four-pet-value" style={artBox(27,27.8,17.5,4.3)}>{pet.id}</output>
            <output className="farm-four-pet-value" style={artBox(28,32.4,15.5,4.2)}>{!owned ? "尚未取得" : remaining ? "守護中" : "休息中"}</output>
            <output className="farm-four-pet-value" style={artBox(28,36.3,15.5,4)}>{remaining ? `${Math.floor(minutes / 60)} 時 ${minutes % 60} 分` : "—"}</output>
            </div>
            <div className="farm-four-pet-food-row"><img className="farm-four-pet-food-art" style={artBox(14.5,43,8,10)} src={verifiedArt + "food.png"} alt="" />
            <output className="farm-four-pet-value" style={artBox(31,46,4,4)}><span className="farm-four-mobile-label">百味糧：</span>{state.petFood ?? 0}</output>
            <output className="farm-four-pet-value" style={artBox(38,50,7,3)} aria-label="每包價格 2 金幣"><span>2<span className="farm-four-pet-unit-currency"> 金幣</span></span></output></div>
            <div className="farm-four-pet-buy-row">{[1, 10, 100].map((n,i) => <button type="button" key={n} className="farm-four-control farm-four-pack"
              style={artBox(15.4+i*10.4,58.2,10.2,5)} aria-pressed={foodQuantity===n} disabled={props.busy}
              onClick={() => setFoodQuantity(n)}><span className="farm-four-pet-label">{n} 份</span></button>)}
            <output className="farm-four-pet-value" style={artBox(35.6,62.7,12,4)}>{foodQuantity * 2} 金幣</output>
            <button type="button" className="farm-four-control" style={artBox(17,67,26.5,6)} disabled={props.busy}
              onClick={() => void props.transact({kind:"buyFood",quantity:foodQuantity})}><span className="farm-four-pet-label">購買 {foodQuantity} 份</span></button></div>
            <div className="farm-four-pet-feed-row"><output className="farm-four-pet-value" style={artBox(31,74.2,5,4)}><span className="farm-four-mobile-label">每次餵食：</span>{pet.foodPerActivation}<span className="farm-four-mobile-label"> 份／24 小時</span></output>
            {owned ? <button type="button" className="farm-four-control farm-four-pet-feed" style={artBox(17,78.7,26.5,6)}
              disabled={props.busy || (state.petFood ?? 0) < pet.foodPerActivation}
              onClick={() => void props.transact({kind:"feedPet",petId:pet.id})}><span className="farm-four-pet-label">餵食</span></button> :
              directId ? <button type="button" className="farm-four-control farm-four-pet-acquire" style={artBox(17,78.7,26.5,6)} disabled={props.busy}
                onClick={() => { if (window.confirm(`取得${pet.id}，支付${requirement}。`)) void props.transact({kind:"buyPet",petId:directId}); }}><span className="farm-four-pet-label">取得・{requirement}</span></button> :
                <span className="farm-four-pet-value" style={artBox(17,78.7,26.5,6)}>{requirement}</span>}</div>
            <aside className="farm-spirit-profile" aria-label={pet.id + "靈獸新版能力"}>
              <img src={farmArtworkUrl(`images/farm/four-approved/${pet.id}.webp`)} alt={pet.id + "立繪"} />
              <div className="farm-spirit-profile-copy">
                <h3>{pet.id}</h3><p>{requirement}取得</p>
                <ul>{abilities.map(item => <li key={item.name}><strong>{item.name}</strong><small>{item.status}</small></li>)}</ul>
              </div>
            </aside>
            <div className="farm-four-pet-pager" role="group" aria-label="切換靈獸">
              <button type="button" className="farm-four-pet-arrow is-prev" aria-label="上一隻靈獸" onClick={() => movePet(-1)}>
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5-7 7 7 7" /></svg>
              </button>
              <button type="button" className="farm-four-pet-arrow is-next" aria-label="下一隻靈獸" onClick={() => movePet(1)}>
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7" /></svg>
              </button>
            </div>
            </div>
          </div>;
        })()}
        {tab === "護陣" && (() => {
          const stored = (state.formations ?? []).filter(f => f.expiresAt === null || f.expiresAt > clock);
          const current = stored.find(f => f.id === previewOwned) ?? stored.find(f => f.id === state.activeFormation) ?? stored[0];
          const currentDefinition = current ? getFormationDefinition(current.id) : undefined;
          return <div className="farm-formation-panel" data-formation-view={formationView}>
            <div className="farm-formation-switches" role="group" aria-label="靈陣分頁">
              {(["裝備", "玄天陣典", "領取與兌換"] as const).map(view => <button key={view} type="button" aria-pressed={formationView === view} onClick={() => setFormationView(view)}>{view}</button>)}
            </div>
            {formationView === "領取與兌換" && <section className="farm-formation-claim">
            <p>
              當月登入 {state.attendance?.days.length ?? 0} 天・門檻{" "}
              {state.attendance
                ? Math.ceil(
                    Math.round(
                      (nextFarmMonthReset(state.attendance.monthStart) -
                        state.attendance.monthStart) /
                        86400000,
                    ) * 0.9,
                  )
                : "依月份計算"}{" "}
              天；達標後次月可手動啟用天道酬勤。
            </p>
            <label>
              官方節慶碼
              <input
                value={festivalCode}
                maxLength={128}
                autoComplete="off"
                onChange={(e) => setFestivalCode(e.target.value)}
              />
            </label>
            <button
              disabled={props.busy || !festivalCode.trim()}
              onClick={() => {
                const code = festivalCode.trim();
                setFestivalCode("");
                void crypto.subtle
                  .digest("SHA-256", new TextEncoder().encode(code))
                  .then((hash) =>
                    props.transact({
                      kind: "redeemFormationCode",
                      codeHash: Array.from(new Uint8Array(hash))
                        .map((b) => b.toString(16).padStart(2, "0"))
                        .join(""),
                    }),
                  );
              }}
            >
              兌換節慶靈陣
            </button>
            <button
              disabled={props.busy}
              onClick={() =>
                void props.transact({ kind: "claimAchievementFormations" })
              }
            >
              領取已達成的成就靈陣
            </button>
            </section>}
            {formationView === "裝備" && <section className="farm-formation-owned">
              <label className="farm-formation-picker">
                <select aria-label="選擇持有靈陣" disabled={props.busy || stored.length < 2}
                  value={current?.id ?? ""} onChange={event => setPreviewOwned(event.target.value)}>
                  {!current && <option value="">尚未持有靈陣</option>}
                  {stored.map(f => <option value={f.id} key={f.id}>{getFormationDefinition(f.id)?.name ?? FORMATION_NAMES[f.id] ?? "洞府靈陣"}</option>)}
                </select>
              </label>
              <div role="list" aria-label="持有靈陣">
                <div role="listitem" className="farm-formation-card farm-formation-art-slots">
                  <div className="farm-formation-art-image">
                    {current && formationArt(current.id) ? <img className="farm-formation-thumb" src={formationArt(current.id) ?? undefined} alt="" />
                      : <span>{current ? "此靈陣尚無展示圖片" : "目前沒有持有靈陣。"}</span>}
                  </div>
                  <strong className="farm-formation-art-name">{current ? currentDefinition?.name ?? FORMATION_NAMES[current.id] ?? "洞府靈陣" : "未選擇靈陣"}</strong>
                  <span className="farm-formation-art-status">{current && state.activeFormation === current.id ? "裝備中" : "未裝備"}</span>
                  <span className="farm-formation-art-expiry">{!current ? "無" : current.expiresAt === null ? "永久有效" : "有效至 " + new Date(current.expiresAt).toLocaleString("zh-TW", { timeZone: "Asia/Taipei", hour12: false }) + "（台灣時間）"}</span>
                  <span className="farm-formation-art-effects">{currentDefinition ?
                    <>
                      <span className="farm-formation-effect">生長 +{formationPercent(currentDefinition.bonusRatios.growthSpeed)}%</span>
                      <span className="farm-formation-effect">收成 +{formationPercent(currentDefinition.bonusRatios.harvestYield)}%</span>
                      <span className="farm-formation-effect">金幣 +{formationPercent(currentDefinition.bonusRatios.coinReward)}%</span>
                      <span className="farm-formation-effect">靈寵 +{formationPercent(currentDefinition.bonusRatios.petAssist)}%</span>
                    </>
                    : "無可顯示的能力加成"}</span>
                  <span className="farm-formation-art-source">{currentDefinition ? "玄天陣典取得，永久持有" :
                    current?.id.startsWith("FORMATION_FESTIVAL_") ? "官方節慶碼兌換" :
                    current?.id === "FORMATION_ATTEND" ? "每月登入達標" :
                    current ? "既有成就或活動資格" : "可由玄天陣典或領取與兌換查看"}</span>
                  <button className="farm-formation-art-equip" type="button" disabled={props.busy || !current}
                    data-equipped={Boolean(current && state.activeFormation === current.id)}
                    onClick={() => current && void props.transact({ kind: "switchFormation", formationId: state.activeFormation === current.id ? null : current.id })}>
                    <span className="farm-formation-equip-caption">{current && state.activeFormation === current.id ? "卸下護陣" : "裝備護陣"}</span>
                  </button>
                </div>
              </div>
            </section>}
            {formationView === "玄天陣典" && <section className="farm-formation-catalog">

            <p>同時只能啟用一座靈陣；已購買靈陣永久保留，已擁有靈陣之間切換免費，升級只支付價格差額。</p>
            <label>選擇靈陣<select value={previewCatalog} onChange={(event) => setPreviewCatalog(event.target.value)}>
              {FORMATION_DEFINITIONS.map(definition => <option value={definition.id} key={definition.id}>{definition.name}</option>)}
            </select></label>
            <div role="list" aria-label="玄天陣典靈陣">
              {FORMATION_DEFINITIONS.filter(definition => definition.id === previewCatalog).map((definition) => {
                const owned = (state.formations ?? []).some(
                  (f) => f.id === definition.id && (f.expiresAt === null || f.expiresAt > clock),
                );
                const equipped = owned && state.activeFormation === definition.id;
                const highest = highestOwnedFormation(state.formations, clock);
                const cost = formationPurchaseCost(definition, highest);
                const upgrade = !owned && highest !== null && highest.priceCrystals < definition.priceCrystals;
                return (
                  <div role="listitem" key={definition.id} className="farm-formation-card">
                    <img className="farm-formation-thumb" src={formationArt(definition.id) ?? undefined} alt={`${definition.name}核定美術`} />
                    <strong>{definition.name}</strong>
                    <span style={{ fontSize: 12, color: "#c6d3c9" }}>永久持有・{definition.priceCrystals} 水晶</span>
                    <span style={{ fontSize: 12, color: "#c6d3c9" }}>生長 +{formationPercent(definition.bonusRatios.growthSpeed)}%・收成 +{formationPercent(definition.bonusRatios.harvestYield)}%・金幣 +{formationPercent(definition.bonusRatios.coinReward)}%・靈寵 +{formationPercent(definition.bonusRatios.petAssist)}%</span>
                    <span style={{ fontSize: 12, color: equipped ? "#ffd76a" : "#9fb2a6" }}>{equipped ? "裝備中" : owned ? "已持有（於裝備頁切換）" : "尚未持有"}</span>
                    {owned ? null : upgrade ? (
                      <button type="button" disabled={props.busy} onClick={() => setFormationPurchase({ id: definition.id, cost, upgradeFrom: highest.id })}>
                        升級補差額 {cost} 水晶
                      </button>
                    ) : highest && highest.priceCrystals >= definition.priceCrystals ? (
                      <span style={{ fontSize: 12, color: "#9fb2a6" }}>已持有更高階靈陣，無需購買</span>
                    ) : (
                      <button type="button" disabled={props.busy} onClick={() => setFormationPurchase({ id: definition.id, cost, upgradeFrom: null })}>
                        購買 {definition.priceCrystals} 水晶
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
            </section>}
            {formationPurchase && (() => {
              const definition = getFormationDefinition(formationPurchase.id);
              if (!definition) return null;
              return (
                <div role="presentation" onClick={() => setFormationPurchase(null)} style={{position:"fixed",inset:0,zIndex:2000,background:"rgba(0,0,0,.72)",display:"grid",placeItems:"center",padding:16}}>
                  <section role="dialog" aria-modal="true" aria-labelledby="formation-purchase-title" onClick={(event) => event.stopPropagation()} style={{width:"min(100%,420px)",background:"#1b332a",color:"#f1e5c7",border:"2px solid #b99b58",borderRadius:14,padding:22,display:"grid",gap:14,boxShadow:"0 20px 80px #0009"}}>
                    <h3 id="formation-purchase-title" style={{margin:0}}>{definition.name}</h3>
                    <p style={{margin:0}}>永久使用權，購買後可於護陣介面裝備或卸下；同時只能啟用一座靈陣。</p>
                    <p style={{margin:0,fontSize:13}}>裝備效果：六塊靈田生長速度 +{formationPercent(definition.bonusRatios.growthSpeed)}%、作物收成 +{formationPercent(definition.bonusRatios.harvestYield)}%、收成金幣 +{formationPercent(definition.bonusRatios.coinReward)}%、靈寵輔助效率 +{formationPercent(definition.bonusRatios.petAssist)}%。</p>
                    <p style={{margin:0,fontWeight:700}}>
                      {formationPurchase.upgradeFrom
                        ? `升級補差額：${formationPurchase.cost} 水晶（原價 ${definition.priceCrystals} 水晶）`
                        : `購買價格：${definition.priceCrystals} 水晶`}
                    </p>
                    <p style={{margin:0,fontSize:13}}>確認後由伺服器驗證資格及扣除水晶；未成功交易不會取得靈陣。</p>
                    <div style={{display:"flex",justifyContent:"flex-end",gap:12}}>
                      <button type="button" disabled={props.busy} onClick={() => setFormationPurchase(null)}>取消</button>
                      <button type="button" disabled={props.busy} onClick={() => { const id = formationPurchase.id; setFormationPurchase(null); void props.transact({ kind: "purchaseFormation", formationId: id }); }}>確認購買</button>
                    </div>
                  </section>
                </div>
              );
            })()}
          </div>;
        })()}
        {tab === "好友" && (
          <>
            <h3>雙向好友</h3>
            {friendError && <p role="alert">{friendError}</p>}
            <button type="button" disabled={friendLoading || !props.readFriends}
              onClick={async () => {
                if (!props.readFriends || friendLoading) return;
                setFriendError("");
                setFriendLoading(true);
                try { setFriends((await props.readFriends()).friends); }
                catch { setFriendError("無法讀取好友，請再試一次。"); }
                finally { setFriendLoading(false); }
              }}>讀取好友</button>
            {friends.map((f, i) => (
              <article key={f.id} className="farm-v2-friend-row">
                <span>好友 {i + 1}</span>
                <div>
                  {([["cave","參觀洞府"],["BORROW","借運"],["ASSIST","協助收成"]] as const).map(([destination,label]) =>
                    <button key={destination} type="button" disabled={friendLoading || props.busy || !props.visitFriend}
                      onClick={async () => {
                        if (!props.visitFriend || friendLoading) return;
                        setFriendError("");
                        setFriendLoading(true);
                        try { await props.visitFriend(f.id, destination); }
                        catch { setFriendError("暫時無法進入好友福田，請再試一次。"); }
                        finally { setFriendLoading(false); }
                      }}>{label}</button>)}
                </div>
              </article>
            ))}
          </>
        )}
      </fieldset>
    </section>
  );
}


