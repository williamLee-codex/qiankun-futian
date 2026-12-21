// Approved 仙果寶閣 catalogue, mirrored from the release handoff
// (docs/sql/terrace/terrace-fruit-shop.sql). Prices are 朱果/菩提果/造化果.
export type TerraceFruitGrade = "凡藏"|"靈藏"|"玄藏"|"妙藏"|"仙藏"|"御藏"|"聖藏"|"道藏";
export type TerraceFruitStockPeriod = "week"|"month"|"season"|"lifetime";
export type TerraceFruitSku = Readonly<{
  ordinal: number;
  sku: string;
  grade: TerraceFruitGrade;
  label: string;
  zhu: number;
  bodhi: number;
  creation: number;
  stockPeriod: TerraceFruitStockPeriod;
  stockCap: number;
  piece: string | null;
}>;

export const TERRACE_FRUIT_CATALOG: readonly TerraceFruitSku[] = Object.freeze([
  {ordinal:1,sku:"spirit-beast-food",grade:"凡藏",label:"百味糧",zhu:5,bodhi:0,creation:0,stockPeriod:"week",stockCap:14,piece:null},
  {ordinal:2,sku:"protection-talisman",grade:"凡藏",label:"保護符",zhu:15,bodhi:0,creation:0,stockPeriod:"week",stockCap:7,piece:null},
  {ordinal:3,sku:"random-yellow-planter",grade:"凡藏",label:"隨機黃級盆栽",zhu:45,bodhi:0,creation:0,stockPeriod:"week",stockCap:3,piece:null},
  {ordinal:4,sku:"yellow-upgrade-talisman",grade:"凡藏",label:"黃級升級符",zhu:75,bodhi:0,creation:0,stockPeriod:"week",stockCap:2,piece:null},
  {ordinal:5,sku:"double-harvest-talisman",grade:"靈藏",label:"收成雙倍符",zhu:25,bodhi:5,creation:0,stockPeriod:"week",stockCap:3,piece:null},
  {ordinal:6,sku:"instant-harvest-talisman",grade:"靈藏",label:"靈田瞬收符",zhu:35,bodhi:10,creation:0,stockPeriod:"week",stockCap:3,piece:null},
  {ordinal:7,sku:"random-mystic-planter",grade:"靈藏",label:"隨機玄級盆栽",zhu:100,bodhi:25,creation:0,stockPeriod:"month",stockCap:4,piece:null},
  {ordinal:8,sku:"mystic-upgrade-talisman",grade:"靈藏",label:"玄級升級符",zhu:125,bodhi:35,creation:0,stockPeriod:"month",stockCap:3,piece:null},
  {ordinal:9,sku:"spirit-sand",grade:"玄藏",label:"蘊靈砂",zhu:0,bodhi:10,creation:0,stockPeriod:"month",stockCap:40,piece:null},
  {ordinal:10,sku:"sky-jade",grade:"玄藏",label:"九霄玉髓",zhu:0,bodhi:15,creation:0,stockPeriod:"month",stockCap:20,piece:null},
  {ordinal:11,sku:"random-earth-planter",grade:"玄藏",label:"隨機地級盆栽",zhu:160,bodhi:80,creation:0,stockPeriod:"month",stockCap:3,piece:null},
  {ordinal:12,sku:"earth-upgrade-talisman",grade:"玄藏",label:"地級升級符",zhu:200,bodhi:100,creation:0,stockPeriod:"month",stockCap:2,piece:null},
  {ordinal:13,sku:"chaos-crystal",grade:"妙藏",label:"混沌晶華",zhu:0,bodhi:0,creation:10,stockPeriod:"month",stockCap:5,piece:null},
  {ordinal:14,sku:"random-heaven-planter",grade:"妙藏",label:"隨機天級盆栽",zhu:325,bodhi:160,creation:55,stockPeriod:"season",stockCap:3,piece:null},
  {ordinal:15,sku:"select-heaven-planter",grade:"妙藏",label:"自選天級盆栽",zhu:540,bodhi:270,creation:90,stockPeriod:"season",stockCap:2,piece:null},
  {ordinal:16,sku:"random-saint-planter",grade:"仙藏",label:"隨機聖級盆栽",zhu:770,bodhi:380,creation:130,stockPeriod:"season",stockCap:2,piece:null},
  {ordinal:17,sku:"amethyst-tree",grade:"仙藏",label:"紫晶寶樹",zhu:860,bodhi:430,creation:140,stockPeriod:"lifetime",stockCap:1,piece:"01"},
  {ordinal:18,sku:"select-saint-planter",grade:"御藏",label:"自選聖級盆栽",zhu:1260,bodhi:630,creation:210,stockPeriod:"season",stockCap:1,piece:null},
  {ordinal:19,sku:"nine-dragon-ding",grade:"御藏",label:"九龍御鼎",zhu:1510,bodhi:760,creation:250,stockPeriod:"lifetime",stockCap:1,piece:"02"},
  {ordinal:20,sku:"random-divine-planter",grade:"聖藏",label:"隨機神級盆栽",zhu:2160,bodhi:1080,creation:360,stockPeriod:"season",stockCap:1,piece:null},
  {ordinal:21,sku:"cosmic-sacred-tree",grade:"聖藏",label:"乾坤聖樹",zhu:2590,bodhi:1300,creation:430,stockPeriod:"lifetime",stockCap:1,piece:"03"},
  {ordinal:22,sku:"realm-scroll",grade:"聖藏",label:"山河社稷圖",zhu:2880,bodhi:1440,creation:480,stockPeriod:"lifetime",stockCap:1,piece:"04"},
  {ordinal:23,sku:"creation-ding",grade:"道藏",label:"造化神鼎",zhu:4360,bodhi:2180,creation:730,stockPeriod:"lifetime",stockCap:1,piece:"05"},
  {ordinal:24,sku:"dao-wheel",grade:"道藏",label:"諸天道輪",zhu:4750,bodhi:2380,creation:790,stockPeriod:"lifetime",stockCap:1,piece:"06"},
] as const);

export const TERRACE_TREASURE_SLOTS = 3 as const;

const bySku = new Map(TERRACE_FRUIT_CATALOG.map(item => [item.sku, item]));
export function terraceFruitSku(sku: string): TerraceFruitSku | undefined {
  return bySku.get(sku);
}
export const TERRACE_FRUIT_SKUS: readonly string[] = Object.freeze(TERRACE_FRUIT_CATALOG.map(x => x.sku));
export const TERRACE_TREASURE_PIECES: readonly string[] = Object.freeze(
  TERRACE_FRUIT_CATALOG.flatMap(x => x.piece === null ? [] : [x.piece]),
);
