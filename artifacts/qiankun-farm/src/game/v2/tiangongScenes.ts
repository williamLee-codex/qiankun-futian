/**
 * The 13 approved 天工仙境 scene backgrounds, byte-for-byte as delivered in
 * tiangong-backgrounds-20261219.zip. `docs/tiangong-backgrounds-20261219.json`
 * is the same table in machine-readable form and the integrity test reads it.
 */
export type TiangongLayout = "desktop" | "mobile";
export type TiangongSceneCode = "TG-01"|"TG-02"|"TG-03"|"TG-04"|"TG-05"|"TG-06"|"TG-07"|"TG-08"|"TG-09"|"TG-10"|"TG-11"|"TG-12"|"TG-13";
type Art = Readonly<{ file: string; width: number; height: number; sha256: string }>;
export type TiangongScene = Readonly<{ code: TiangongSceneCode; label: string; slug: string; desktop: Art; mobile: Art }>;

export const TIANGGONG_SCENE_ROOT = "images/farm/tiangong/";

export const tiangongScenes: readonly TiangongScene[] = [
  {
    code: "TG-01", label: "入口", slug: "tiangong-entrance",
    desktop: { file: "TG-01-D_tiangong-entrance-desktop.webp", width: 1344, height: 756, sha256: "eca1c28fdda1e2cf709d12ed8ef94169e6d0cb06f047225480ad06f6d6c86aae" },
    mobile: { file: "TG-01-M_tiangong-entrance-mobile.webp", width: 756, height: 1344, sha256: "ac992439e422d32abf2b9ba05a3521befc3ac3c9f1c3b7726bba4101ac022dd6" },
  },
  {
    code: "TG-02", label: "仙緣梯田", slug: "tiangong-terrace",
    desktop: { file: "TG-02-D_tiangong-terrace-desktop.webp", width: 1344, height: 756, sha256: "df2eb969326baa97b63bc3a9e9d1bef30695f9d008dd113b689cc2660379c69b" },
    mobile: { file: "TG-02-M_tiangong-terrace-mobile.webp", width: 756, height: 1344, sha256: "29b33bafe808b3806f1258f8a5c2d967000cb4f80b5589b29aa373279ec67be8" },
  },
  {
    code: "TG-03", label: "建隊加入", slug: "tiangong-team-join",
    desktop: { file: "TG-03-D_tiangong-team-join-desktop.webp", width: 1344, height: 756, sha256: "f60d36b5248e6175b266ff605c8c2e4ba7d58bac588eacf6b93ef83187679b5c" },
    mobile: { file: "TG-03-M_tiangong-team-join-mobile.webp", width: 756, height: 1344, sha256: "17bf6ce8fd74723ff7b4b17018df676eb450f93bf6c260c439c1dfe43d4082c6" },
  },
  {
    code: "TG-04", label: "隊伍管理", slug: "tiangong-team-management",
    desktop: { file: "TG-04-D_tiangong-team-management-desktop.webp", width: 1344, height: 756, sha256: "f519fddcf8ed5027c68530bb698b4d737f1d46edb73372d631500e72e301b636" },
    mobile: { file: "TG-04-M_tiangong-team-management-mobile.webp", width: 756, height: 1344, sha256: "274970e0de320edcf04bb5bc6f39cfe70261994eb2bddfd9741c96a1343bacb0" },
  },
  {
    code: "TG-05", label: "天道事件", slug: "tiangong-heaven-event",
    desktop: { file: "TG-05-D_tiangong-heaven-event-desktop.webp", width: 1344, height: 756, sha256: "74e3faf1c14979c0c5d37c41f7cf279654b09e8032bc97711ac219effea602ec" },
    mobile: { file: "TG-05-M_tiangong-heaven-event-mobile.webp", width: 756, height: 1344, sha256: "b0b4dc86fadd3303a3bf0229554dc16296c7cada5276f8f4001af05a547e552f" },
  },
  {
    code: "TG-06", label: "天工靈符", slug: "tiangong-talismans",
    desktop: { file: "TG-06-D_tiangong-talismans-desktop.webp", width: 1344, height: 756, sha256: "5353d19c2ebd835557ed5d7076b503d5e11a7db63e6aaa42c83aa27fbc4e11b5" },
    mobile: { file: "TG-06-M_tiangong-talismans-mobile.webp", width: 756, height: 1344, sha256: "8edfcc8e3665f55d2a586834a8b08e1039c125570694205ef96510553bea5687" },
  },
  {
    code: "TG-07", label: "天工尋寶", slug: "tiangong-treasure-hunt",
    desktop: { file: "TG-07-D_tiangong-treasure-hunt-desktop.webp", width: 1344, height: 756, sha256: "01d76efaf337a874f08e1df864834c2d0207301b7e6c173807193a2f924a98cc" },
    mobile: { file: "TG-07-M_tiangong-treasure-hunt-mobile.webp", width: 756, height: 1344, sha256: "4884dbd4629c71dbf63f54c820e59c0a91d83818ba1cd6e00fa320d4b25da561" },
  },
  {
    code: "TG-08", label: "天工寶箱", slug: "tiangong-treasure-chest",
    desktop: { file: "TG-08-D_tiangong-treasure-chest-desktop.webp", width: 1344, height: 756, sha256: "7e973544862179eb63b6f5fb374e1041964ec4a6464be5c775573fba291d7fdc" },
    mobile: { file: "TG-08-M_tiangong-treasure-chest-mobile.webp", width: 756, height: 1344, sha256: "ade3e96d813d71e6141c753a8ad7f7ed9afb64c3577b77faa721cb4b041d3129" },
  },
  {
    code: "TG-09", label: "三榜", slug: "tiangong-rankings",
    desktop: { file: "TG-09-D_tiangong-rankings-desktop.webp", width: 1344, height: 756, sha256: "ee3cea434430485e5331303c29b498d907cbbfbac8c70710884aeb60f77e8d4c" },
    mobile: { file: "TG-09-M_tiangong-rankings-mobile.webp", width: 756, height: 1344, sha256: "0304af90ddc84e2b57a867c42d81a171ea6d84caba81e0aae8cda5a221d6191b" },
  },
  {
    code: "TG-10", label: "仙果寶閣", slug: "tiangong-fruit-shop",
    desktop: { file: "TG-10-D_tiangong-fruit-shop-desktop.webp", width: 1344, height: 756, sha256: "a2a0240b77db28c61eab9ae18ad530d237abadbb9e7f867aa5ef2d0b352cceb5" },
    mobile: { file: "TG-10-M_tiangong-fruit-shop-mobile.webp", width: 756, height: 1344, sha256: "1cea149729319fdb26295836d91c18ca8bfdb5c81ae7a52664b084819af1108a" },
  },
  {
    code: "TG-11", label: "仙緣珍藏", slug: "tiangong-collection",
    desktop: { file: "TG-11-D_tiangong-collection-desktop.webp", width: 1344, height: 756, sha256: "fc6d6762d4f893d4b0579a7b297aec5d0877428d07310640bdcca05abf014724" },
    mobile: { file: "TG-11-M_tiangong-collection-mobile.webp", width: 756, height: 1344, sha256: "d9fbecddc086e5069728e503dbb33479cbc1ef34b3979fcebe514c10b65270ed" },
  },
  {
    code: "TG-12", label: "天工勳章", slug: "tiangong-medals",
    desktop: { file: "TG-12-D_tiangong-medals-desktop.webp", width: 1344, height: 756, sha256: "1f737bf5d33d30484ac79e021b473af0ffe11b8d523bf3a5f431080a83eb918a" },
    mobile: { file: "TG-12-M_tiangong-medals-mobile.webp", width: 756, height: 1344, sha256: "3fc1d40e830e353f645fb6937e1abc85315593045e58ab91107b583a99d40522" },
  },
  {
    code: "TG-13", label: "規則說明", slug: "tiangong-rules",
    desktop: { file: "TG-13-D_tiangong-rules-desktop.webp", width: 1344, height: 756, sha256: "20f44f70a223e3afd1903cc29a1e9c657719e60020b28fba20d0cbf264783123" },
    mobile: { file: "TG-13-M_tiangong-rules-mobile.webp", width: 756, height: 1344, sha256: "5552b979e1b895900bd5468f89eb25304bf2a4b53d812687e184ea72a4b7006d" },
  },
];

const index = new Map(tiangongScenes.map(scene => [scene.code, scene]));

export function tiangongScene(code: TiangongSceneCode): TiangongScene {
  const scene = index.get(code);
  if (!scene) throw new Error(`TIANGONG_SCENE_UNKNOWN:${code}`);
  return scene;
}

/** The viewport picks the layout; no caller chooses a device by hand. */
export function tiangongSceneArt(code: TiangongSceneCode, layout: TiangongLayout, base = "/") {
  const art = tiangongScene(code)[layout];
  return { src: `${base}${TIANGGONG_SCENE_ROOT}${art.file}`, width: art.width, height: art.height, sha256: art.sha256 };
}
