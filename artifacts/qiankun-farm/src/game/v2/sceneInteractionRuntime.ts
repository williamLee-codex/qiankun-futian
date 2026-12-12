export type ScenePoint = readonly [x: number, y: number];
export type SoilQuad = readonly [backLeft: ScenePoint, backRight: ScenePoint, frontRight: ScenePoint, frontLeft: ScenePoint];

/** Area centroid of the measured soil outline, independent of crop and hotspot positions. */
export function soilQuadCenter(quad: SoilQuad): ScenePoint {
  let areaTwice = 0, momentX = 0, momentY = 0;
  for (let i = 0; i < quad.length; i++) {
    const [x, y] = quad[i];
    const [nextX, nextY] = quad[(i + 1) % quad.length];
    const cross = x * nextY - nextX * y;
    areaTwice += cross;
    momentX += (x + nextX) * cross;
    momentY += (y + nextY) * cross;
  }
  return [momentX / (3 * areaTwice), momentY / (3 * areaTwice)];
}

export interface SceneRegion {
  x: number;
  y: number;
  w: number;
  h: number;
}
const region = (x: number, y: number, w: number, h: number): SceneRegion => ({
  x,
  y,
  w,
  h,
});
// Mobile exterior art is 941 × 1672. Coordinates refer to the visible
// stand foot, not the top-left of the button or transparent sprite padding.
const mobileDeckRegion = (x: number, y: number, w: number, h: number) =>
  region(x / 941 * 100, y / 1672 * 100, w / 941 * 100, h / 1672 * 100);
const MOBILE_STAND_WIDTH = 52;
const MOBILE_ART_HEIGHT = 88;
// Follow the approved arc, keeping the quieter captions directly below each stand.
export const MOBILE_DECK_LABEL_Y = [4, 8, 13, 13, 8, 5].map(p => 100 + (p / MOBILE_ART_HEIGHT) * 100);
// Seat the load-bearing foot just forward of the gold motif, inside the
// flat top face of the 1536 × 1024 stand (not on the decorative rim).
export const MOBILE_DECK_VISIBLE_INLAY_X = 768 / 1536 * 100;
export const MOBILE_DECK_VISIBLE_INLAY = 100 * (1 - MOBILE_STAND_WIDTH * (2 / 3) * (0.856 - 478 / 1024) / MOBILE_ART_HEIGHT);
// Percent coordinates measured independently against the approved originals.
// Keep the complete image visible; never use cover/cropped coordinates.
export const SCENE_LAYOUTS = {
  mobile: {
    aspectRatio: "941 / 1672",
    plotArtSize: [941, 1672],
    plotArtCenters: [[288,979],[477,979],[665,979],[252,1130],[479,1130],[710,1130]],
    // Inner soil corners in source pixels: back-left, back-right, front-right, front-left.
    plotSoil: [
      [[246,936],[361,933],[346,1018],[218,1017]],
      [[418,932],[542,930],[551,1016],[407,1019]],
      [[591,934],[725,935],[753,1017],[602,1017]],
      [[193,1075],[345,1074],[321,1187],[152,1185]],
      [[407,1075],[560,1074],[568,1188],[394,1188]],
      [[625,1077],[774,1075],[805,1187],[644,1187]],
    ],
    lands: [
      region(22.2, 55.7, 18.0, 6.6),
      region(42.3, 55.7, 18.0, 6.6),
      region(63.3, 55.7, 18.1, 6.6),
      region(20.2, 64.3, 19.3, 7.2),
      region(42.3, 64.3, 18.5, 7.2),
      region(64.6, 64.3, 18.5, 7.2),
    ],
    cave: region(43.5, 24, 21.0, 10.5),
    // The opaque midpoint of each original stand straddles the projected lip.
    // The inner pair flank the stairs without occupying the platform centre.
    pots: [
      mobileDeckRegion(350, 678, MOBILE_STAND_WIDTH, MOBILE_ART_HEIGHT),
      mobileDeckRegion(394, 692, MOBILE_STAND_WIDTH, MOBILE_ART_HEIGHT),
      mobileDeckRegion(445, 706, MOBILE_STAND_WIDTH, MOBILE_ART_HEIGHT),
      mobileDeckRegion(555, 706, MOBILE_STAND_WIDTH, MOBILE_ART_HEIGHT),
      mobileDeckRegion(602, 693, MOBILE_STAND_WIDTH, MOBILE_ART_HEIGHT),
      mobileDeckRegion(642, 672, MOBILE_STAND_WIDTH, MOBILE_ART_HEIGHT),
    ],
    // Plant the stake on the lit moss behind the right cliff edge, not on the lower rock face.
    potEntry: mobileDeckRegion(694, 659, 61, 64),
    pets: [
      region(3, 43.7, 13.5, 3.5),
      region(23, 43.1, 13.5, 3.5),
      region(19, 49.4, 13.5, 3.5),
      region(3, 54.1, 13.5, 3.5),
    ],
    formation: region(35, 36.2, 32, 12),
    formationDisplay: region(42, 36.85, 23.5, 4.85),
    taixuPlatform: region(38.15, 36.3, 31.2, 6.15),
    taixuLabelCenterX: 52.3,
    bonusCircle: region(40.05, 62.8, 0, 0),
    cultivationCircle: region(62.0, 62.8, 0, 0),
    warehouse: region(63, 42.8, 31, 10.1),
    warehouseAnnex: region(88, 50.5, 11, 9.2),
  },
  desktop: {
    aspectRatio: "1215 / 1295",
    plotArtSize: [1215, 1295],
    plotArtCenters: [[421,702],[634,702],[849,702],[384,847],[639,847],[898,847]],
    plotSoil: [
      [[357,661],[506,661],[493,742],[327,742]],
      [[564,660],[707,659],[716,745],[549,746]],
      [[754,660],[917,659],[953,743],[769,744]],
      [[309,794],[489,794],[460,899],[263,899]],
      [[552,794],[724,794],[739,898],[538,898]],
      [[799,794],[981,794],[1013,900],[819,899]],
    ],
    lands: [
      region(25.6, 49.9, 18.1, 8.6),
      region(45.5, 49.9, 16.0, 8.6),
      region(61.4, 49.9, 17.5, 8.6),
      region(22.2, 60.5, 18.5, 10.3),
      region(43.8, 60.5, 17.0, 10.3),
      region(62.6, 60.5, 18.4, 10.3),
    ],
    cave: region(44.8, 12.4, 21.8, 12.2),
    pots: [region(34.5, 28.5, 4.5, 5), region(40.3, 29.7, 4.5, 5), region(45.7, 30.7, 4.5, 5), region(60.1, 30.7, 4.5, 5), region(65.8, 29.7, 4.5, 5), region(71.5, 28.5, 4.5, 5)],
    potEntry: region(68.4, 23.7, 6.2, 5.8),
    pets: [
      region(5.5, 35.7, 10.5, 4.3),
      region(25, 35.7, 10.5, 4.3),
      region(21.7, 42.2, 10.5, 4.3),
      region(5.5, 48, 10.5, 4.3),
    ],
    formation: region(38, 25, 28, 17.5),
    formationDisplay: region(44.4, 24.95, 22.6, 4.8),
    taixuPlatform: region(39.45, 24.65, 32.5, 6.75),
    taixuLabelCenterX: 53.6,
    // Original 1215×1295 art: centers 522,772 and 751,772.
    bonusCircle: region(42.96, 59.61, 0, 0),
    cultivationCircle: region(61.81, 59.61, 0, 0),
    warehouse: region(67.2, 35.8, 26.5, 12.0),
    warehouseAnnex: region(88.7, 45.8, 10.8, 10.1),
  },
} as const;
export function sceneLandAction(plot: { unlocked: boolean; state: string }) {
  if (!plot.unlocked) return null;
  return plot.state === "empty"
    ? "sow"
    : plot.state === "ready"
      ? "harvest"
      : null;
}
