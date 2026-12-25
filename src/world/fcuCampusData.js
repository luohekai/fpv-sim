// 逢甲大學 Feng Chia University (Taichung) — 1:1 scale campus layout data.
// Pure JS (no DOM / Three.js) so layout, collision and landmark lookups can be
// tested directly in Node.
//
// Conventions: right-handed, Y-up, 1 unit = 1 m. +X = East, -Z = North,
// +Z = South. Origin (0,0,0) = 噴水池廣場 Fountain Plaza.
//
// Collision shapes use exactly the same {type:'box'|'cylinder', ...} format as
// buildCollisionShapes() in ./collision.js, and the FCU resolver below applies
// the identical contact response so flight / crash feel matches AeroPark.
//
// Layout notes (deliberate small deviations from the rough survey figures so
// footprints don't intersect): 忠勤樓 x -91, w 60 (was -86, w 62) so 工學館 stays
// centered at (-30, 34) with a clean walkway; covered grandstand x -50.5 (was -46)
// outside lane 8; 50 m pool (-30,-250) (clear of the track north bend and 體育館);
// 文華路 x -160 and 西安街 z -295 so the roads don't cut through buildings.

import { DRONE_RADIUS } from './collision.js';

export const FCU_MAP_ID = 'fcu';

export const FCU_BOUNDS = Object.freeze({
  halfX: 380,
  halfZ: 360,
  ceilY: 180,
});

export const FCU_GEO_ORIGIN = Object.freeze({
  lat: 24.17945,
  lon: 120.64965,
  datum: 'WGS84 / TWD97',
  scaleMetersPerUnit: 1.0,
});

export const FCU_DATA_ATTRIBUTION = Object.freeze({
  zh: 'OpenStreetMap (ODbL 1.0)・內政部國土測繪中心開放資料參考座標 (OGDL-Taiwan-1.0)・逢甲大學公開校園平面圖',
  en: 'OpenStreetMap (ODbL 1.0) · NLSC Taiwan Open Data ref (OGDL-Taiwan-1.0) · FCU Public Campus Plan',
  licenseUrl: 'https://www.openstreetmap.org/copyright',
});

// ---------------------------------------------------------------------------
// Buildings
// shape: 'box' | 'ushape' | 'quad' | 'lshape' | 'winged'
// style: facade family used by the renderer
// ---------------------------------------------------------------------------
const B = (o) => Object.freeze({ shape: 'box', style: 'concrete', roof: 'flat', label: true, ...o });

export const FCU_BUILDINGS = Object.freeze([
  B({ id: 'adb', zh: '行政大樓', en: 'Administration Bldg', x: -88, z: 112, w: 56, d: 20, h: 16.0, style: 'white' }),
  B({ id: 'adb2', zh: '行政二館', en: 'Administration Bldg II', x: -24, z: 112, w: 52, d: 22, h: 15.5, style: 'white' }),
  B({ id: 'qiu', zh: '丘逢甲紀念館', en: 'Chiu Feng-Chia Memorial Hall', x: -62, z: 158, w: 46, d: 34, h: 14.5, style: 'tile' }),
  B({ id: 'library', zh: '圖書館', en: 'Library', x: 36, z: 108, w: 62, d: 42, h: 21.5, style: 'glass' }),
  B({
    id: 'aero', zh: '科學與航太館', en: 'Science & Aerospace Bldg', x: 32, z: 168, w: 64, d: 34, h: 33.5,
    shape: 'ushape', wing: 18, base: 14, opening: 'north', style: 'white',
  }),
  B({ id: 'business', zh: '商學大樓', en: 'College of Business', x: 98, z: 164, w: 56, d: 36, h: 45.0, style: 'glass' }),
  B({ id: 'zhongqin', zh: '忠勤樓', en: 'Zhongqin Hall', x: -91, z: 42, w: 60, d: 24, h: 32.5, style: 'brick' }),
  B({ id: 'arch', zh: '建築館', en: 'School of Architecture', x: -124, z: 10, w: 36, d: 20, h: 15.5, style: 'concrete' }),
  B({
    id: 'engineering', zh: '工學館', en: 'Engineering Bldg', x: -30, z: 34, w: 56, d: 42, h: 19.0,
    shape: 'quad', courtW: 26, courtD: 16, style: 'tile',
  }),
  B({ id: 'eecs', zh: '資訊電機館', en: 'Info. & Electrical Eng. Bldg', x: 52, z: 38, w: 68, d: 24, h: 24.0, style: 'concrete' }),
  B({ id: 'guesthouse', zh: '第一招待所', en: 'Guest House No.1', x: -20, z: -10, w: 20, d: 12, h: 5.2, style: 'brick', label: false }),
  B({ id: 'language', zh: '語文大樓', en: 'Language Bldg', x: -108, z: -28, w: 48, d: 22, h: 19.5, style: 'tile' }),
  B({ id: 'renyan', zh: '人言大樓', en: 'Ren-Yan Bldg', x: -46, z: -30, w: 56, d: 28, h: 46.0, style: 'glass', landmark: true }),
  B({ id: 'humanities', zh: '人文社會館', en: 'Humanities & Social Sciences', x: 14, z: -30, w: 46, d: 22, h: 20.0, style: 'concrete' }),
  B({ id: 'ece', zh: '電子通訊館', en: 'Electronics & Comm. Bldg', x: 68, z: -28, w: 48, d: 22, h: 20.5, style: 'tile' }),
  B({ id: 'recreation', zh: '育樂館', en: 'Recreation Center', x: -68, z: -72, w: 52, d: 28, h: 16.5, style: 'sport' }),
  B({ id: 'civil', zh: '土木水利館', en: 'Civil & Hydraulic Eng. Bldg', x: -88, z: -126, w: 56, d: 22, h: 20.0, style: 'concrete' }),
  B({ id: 'science', zh: '理學大樓', en: 'Science Bldg', x: -86, z: -172, w: 54, d: 22, h: 19.5, style: 'tile' }),
  B({
    id: 'xuesi', zh: '學思樓', en: 'Xuesi Hall', x: -124, z: -212, w: 38, d: 36, h: 36.5, shape: 'lshape', style: 'white',
    parts: [
      { x: -136, z: -222, w: 16, d: 16, h: 36.5 },
      { x: -136, z: -204, w: 16, d: 20, h: 28.0 },
      { x: -117, z: -223, w: 22, d: 14, h: 20.0 },
    ],
  }),
  B({ id: 'gym', zh: '體育館', en: 'Gymnasium', x: 36, z: -260, w: 78, d: 46, h: 28.5, style: 'sport', roof: 'vault' }),
  B({ id: 'wenhua', zh: '文華創意中心', en: 'Wenhua Creative Center', x: -130, z: -246, w: 36, d: 18, h: 12.0, style: 'brick' }),
  B({ id: 'ihub', zh: 'i-Hub 創新育成', en: 'i-Hub Innovation Center', x: 98, z: -254, w: 34, d: 20, h: 14.5, style: 'glass' }),
  B({ id: 'garage', zh: '車庫・校警隊', en: 'Garage / Campus Police', x: -55, z: 202, w: 38, d: 18, h: 11.5, style: 'concrete', label: false }),
  B({
    id: 'virtuosi', zh: '共善樓', en: 'Virtuosi Hall', x: 190, z: 54, w: 138, d: 62, h: 11.8, shape: 'winged',
    style: 'wood', roof: 'green', landmark: true,
    breezeway: { x0: 121, x1: 259, z0: 45, z1: 63, clearY: 8.2 },
    parts: [
      // North wing body + sweeping wood-louver green-roof eave slab
      { x: 190, z: 34, w: 138, d: 22, y0: 0, h: 11.0 },
      { x: 190, z: 34, w: 142, d: 25, y0: 11.0, h: 11.8, style: 'eave' },
      // South wing body + sweeping wood-louver green-roof eave slab
      { x: 190, z: 74, w: 138, d: 22, y0: 0, h: 11.0 },
      { x: 190, z: 74, w: 142, d: 25, y0: 11.0, h: 11.8, style: 'eave' },
      // Covered central fly-through breezeway canopy along z=54 (18m wide, 8.2m clear height)
      { x: 190, z: 54, w: 142, d: 19, y0: 8.2, h: 9.2, style: 'eave' },
    ],
  }),
]);

/**
 * Splits a building into axis-aligned solid boxes {x,z,w,d,y0,y1,style,roof}.
 * Shared by the renderer and the collision builder so they always match.
 */
export function getFcuBuildingParts(b) {
  const x0 = b.x - b.w / 2;
  const x1 = b.x + b.w / 2;
  const z0 = b.z - b.d / 2;
  const z1 = b.z + b.d / 2;
  const mk = (ax0, ax1, az0, az1, y0, y1, style = b.style) => ({
    x: (ax0 + ax1) / 2, z: (az0 + az1) / 2, w: ax1 - ax0, d: az1 - az0, y0, y1, style, roof: b.roof,
  });
  if (b.shape === 'ushape') {
    const wing = b.wing ?? 16;
    const base = b.base ?? 14;
    const parts = [mk(x0, x0 + wing, z0, z1, 0, b.h), mk(x1 - wing, x1, z0, z1, 0, b.h)];
    if (b.opening === 'south') parts.push(mk(x0 + wing, x1 - wing, z0, z0 + base, 0, b.h));
    else parts.push(mk(x0 + wing, x1 - wing, z1 - base, z1, 0, b.h));
    return parts;
  }
  if (b.shape === 'quad') {
    const cx0 = b.x - b.courtW / 2;
    const cx1 = b.x + b.courtW / 2;
    const cz0 = b.z - b.courtD / 2;
    const cz1 = b.z + b.courtD / 2;
    return [
      mk(x0, x1, z0, cz0, 0, b.h),
      mk(x0, x1, cz1, z1, 0, b.h),
      mk(x0, cx0, cz0, cz1, 0, b.h),
      mk(cx1, x1, cz0, cz1, 0, b.h),
    ];
  }
  if (Array.isArray(b.parts)) {
    return b.parts.map((p) => mk(p.x - p.w / 2, p.x + p.w / 2, p.z - p.d / 2, p.z + p.d / 2, p.y0 ?? 0, p.h, p.style ?? b.style));
  }
  return [mk(x0, x1, z0, z1, 0, b.h)];
}

// ---------------------------------------------------------------------------
// Sports / open-space features
// ---------------------------------------------------------------------------
export const FCU_TRACK = Object.freeze((() => {
  const straight = 84.39;
  const innerRadius = 36.5;
  const lanes = 8;
  const laneWidth = 1.22;
  const outerRadius = innerRadius + lanes * laneWidth;
  return {
    id: 'track', zh: '綜合運動場', en: 'Track & Field',
    x: 4, z: -142, straight, innerRadius, lanes, laneWidth, outerRadius,
    lengthNS: straight + outerRadius * 2,
    widthEW: outerRadius * 2,
  };
})());

/** Signed horizontal distance to the track oval (<0 inside, radius r). */
export function trackOvalDistance(x, z, radius = FCU_TRACK.outerRadius) {
  const t = FCU_TRACK;
  const dx = x - t.x;
  const dzRaw = z - t.z;
  const half = t.straight / 2;
  const dz = Math.abs(dzRaw) > half ? Math.abs(dzRaw) - half : 0;
  return Math.hypot(dx, dz) - radius;
}

export const FCU_GRANDSTAND = Object.freeze({
  id: 'grandstand', zh: '司令台看台', en: 'Covered Grandstand',
  x: -50.5, z: -142, length: 56, depth: 14, tiers: 5, tierRise: 0.7,
  canopyY0: 8.0, canopyY1: 8.6, canopyOverhang: 2.6,
});

export const FCU_FLOODLIGHTS = Object.freeze([
  { x: -50, z: -232, h: 24 }, { x: 58, z: -232, h: 24 },
  { x: -50, z: -50, h: 24 }, { x: 58, z: -50, h: 24 },
]);

export const FCU_COURTS = Object.freeze({
  id: 'courts', zh: '球場區', en: 'Tennis / Basketball / Volleyball Courts',
  x0: 62, x1: 98, z0: -175, z1: -75,
});

export const FCU_POOL = Object.freeze({
  id: 'pool', zh: '游泳池', en: '50 m Swimming Pool', x: -30, z: -250, w: 50, d: 25,
});

export const FCU_FOUNTAIN = Object.freeze({
  id: 'fountain', zh: '噴水池廣場', en: 'Fountain Plaza',
  x: 0, z: 0, basinR: 7, basinH: 0.7, columnR: 0.6, columnH: 2.4, plazaR: 30,
});

export const FCU_PONDS = Object.freeze([
  { id: 'chunyu', zh: '春雨塘', en: 'Chunyu Pond', x: -18, z: 150, rx: 11, rz: 8 },
  { id: 'xuesiPond', zh: '學思園', en: 'Xuesi Garden', x: -86, z: -210, rx: 9, rz: 6 },
]);

export const FCU_GARDENS = Object.freeze([
  { id: 'xuesiGarden', zh: '學思園', en: 'Xuesi Garden', x: -86, z: -210, w: 36, d: 28 },
  { id: 'centralPark', zh: '中央公園', en: 'Taichung Central Park', x: 334, z: 0, w: 92, d: 720 },
]);

// Gates: two pillars along local X (span apart), beam on top; fly-through
// opening along local Z. yawDeg is the Three.js rotation.y (same as collision yaw).
export const FCU_GATES = Object.freeze([
  { id: 'gateMain', zh: '正門', en: 'Main Gate', x: -136, z: 75, yawDeg: 90, span: 18, h: 9.0, pillar: 2.6, beamH: 1.8 },
  { id: 'gateEast', zh: '東門', en: 'East Gate', x: 128, z: 135, yawDeg: Math.atan2(47, -35) * 180 / Math.PI, span: 13, h: 7.0, pillar: 2.0, beamH: 1.3 },
  { id: 'gateSouth', zh: '南門', en: 'South Gate', x: 30, z: 206, yawDeg: 0, span: 13, h: 7.0, pillar: 2.0, beamH: 1.3 },
  { id: 'gateNorth', zh: '北門', en: 'North Gate', x: -90, z: -283, yawDeg: 0, span: 13, h: 7.0, pillar: 2.0, beamH: 1.3 },
]);

// Roads: straight segments with width; kind drives the paving material.
export const FCU_ROADS = Object.freeze([
  { id: 'wenhua', zh: '文華路', en: 'Wenhua Rd', x0: -160, z0: -360, x1: -160, z1: 360, width: 14, kind: 'road' },
  { id: 'fengjia', zh: '逢甲路', en: 'Fengjia Rd', x0: -380, z0: 75, x1: -140, z1: 75, width: 14, kind: 'road' },
  { id: 'rongrong', zh: '榕榕大道', en: 'Banyan Boulevard', x0: -140, z0: 75, x1: 30, z1: 75, width: 12, kind: 'avenue' },
  { id: 'fengda', zh: '逢大路', en: 'Fengda Rd', x0: -380, z0: 218, x1: 275, z1: 218, width: 12, kind: 'road' },
  { id: 'xian', zh: '西安街', en: "Xi'an St", x0: -380, z0: -295, x1: 275, z1: -295, width: 12, kind: 'road' },
  { id: 'kaixuan', zh: '凱旋路', en: 'Kaixuan Rd', x0: 275, z0: -360, x1: 275, z1: 360, width: 20, kind: 'road' },
  { id: 'wenqing', zh: '文清大道', en: 'Wenqing Blvd', x0: 128, z0: 135, x1: 175, z1: 100, width: 12, kind: 'avenue' },
  { id: 'fountainAxis', zh: '中軸步道', en: 'Central Walk', x0: 4, z0: -14, x1: 4, z1: 86, width: 8, kind: 'walk' },
  { id: 'southWalk', zh: '南門步道', en: 'South Gate Walk', x0: 30, z0: 186, x1: 30, z1: 212, width: 8, kind: 'walk' },
  { id: 'virtuosiPlaza', zh: '共善廣場', en: 'Virtuosi Plaza', x0: 150, z0: 100, x1: 232, z1: 100, width: 20, kind: 'walk' },
  { id: 'breezewayWalk', zh: '共善穿廊', en: 'Virtuosi Breezeway', x0: 112, z0: 54, x1: 266, z1: 54, width: 16, kind: 'walk' },
]);

export function distanceToRoad(x, z, r) {
  const vx = r.x1 - r.x0;
  const vz = r.z1 - r.z0;
  const len2 = vx * vx + vz * vz || 1;
  let t = ((x - r.x0) * vx + (z - r.z0) * vz) / len2;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(x - (r.x0 + vx * t), z - (r.z0 + vz * t));
}

// ---------------------------------------------------------------------------
// Spawn points (Three.js forward = (-sin(yaw), 0, -cos(yaw)):
// 0 = North -Z, 180 = South +Z, -90 = East +X, 90 = West -X)
// ---------------------------------------------------------------------------
export const FCU_SPAWN_POINTS = Object.freeze([
  Object.freeze({ id: 'track', zh: '綜合運動場', en: 'Track & Field', position: Object.freeze([4, 0.35, -130]), yawDeg: 180 }),
  Object.freeze({ id: 'maingate', zh: '正門・榕榕大道', en: 'Main Gate · Banyan Blvd', position: Object.freeze([-126, 0.35, 75]), yawDeg: -90 }),
  Object.freeze({ id: 'fountain', zh: '噴水池・人言廣場', en: 'Fountain · Ren-Yan Plaza', position: Object.freeze([16, 0.35, 10]), yawDeg: 35 }),
  Object.freeze({ id: 'virtuosi', zh: '水湳・共善樓', en: 'Shuinan · Virtuosi Hall', position: Object.freeze([152, 0.35, 54]), yawDeg: -90 }),
  Object.freeze({ id: 'aero', zh: '科航館・圖書館', en: 'Aero Bldg · Library Plaza', position: Object.freeze([34, 0.35, 136]), yawDeg: 0 }),
  Object.freeze({ id: 'gym', zh: '體育館・學思園', en: 'Sports Center · Xuesi Garden', position: Object.freeze([-28, 0.35, -214]), yawDeg: -35 }),
]);

// ---------------------------------------------------------------------------
// Deterministic procedural props (trees, lamps, city blocks)
// ---------------------------------------------------------------------------
function mulberry32(seed) {
  let a = seed >>> 0;
  return function rand() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ALL_PARTS = FCU_BUILDINGS.flatMap((b) => getFcuBuildingParts(b).map((p) => ({ ...p, id: b.id })));

function nearRect(x, z, cx, cz, w, d, margin) {
  return Math.abs(x - cx) < w / 2 + margin && Math.abs(z - cz) < d / 2 + margin;
}

/** True when (x,z) is on open ground (no building/road/track/court/etc). */
function isOpenGround(x, z, margin) {
  for (const p of ALL_PARTS) if (nearRect(x, z, p.x, p.z, p.w, p.d, margin)) return false;
  for (const r of FCU_ROADS) if (distanceToRoad(x, z, r) < r.width / 2 + margin) return false;
  if (trackOvalDistance(x, z) < margin + 2) return false;
  const c = FCU_COURTS;
  if (nearRect(x, z, (c.x0 + c.x1) / 2, (c.z0 + c.z1) / 2, c.x1 - c.x0, c.z1 - c.z0, margin + 1)) return false;
  const pl = FCU_POOL;
  if (nearRect(x, z, pl.x, pl.z, pl.w + 6, pl.d + 6, margin)) return false;
  const g = FCU_GRANDSTAND;
  if (nearRect(x, z, g.x, g.z, g.depth + 4, g.length, margin)) return false;
  if (Math.hypot(x - FCU_FOUNTAIN.x, z - FCU_FOUNTAIN.z) < 16 + margin) return false;
  for (const p of FCU_PONDS) if (Math.hypot((x - p.x) / (p.rx + margin), (z - p.z) / (p.rz + margin)) < 1) return false;
  for (const gt of FCU_GATES) if (Math.hypot(x - gt.x, z - gt.z) < gt.span + margin) return false;
  for (const s of FCU_SPAWN_POINTS) if (Math.hypot(x - s.position[0], z - s.position[2]) < 14) return false;
  for (const f of FCU_FLOODLIGHTS) if (Math.hypot(x - f.x, z - f.z) < 4 + margin) return false;
  return true;
}

export const FCU_TREES = Object.freeze((() => {
  const rand = mulberry32(20261224);
  const trees = [];
  // 榕榕大道 banyan canopy tunnel: two rows whose crowns meet over the road.
  for (let x = -126; x <= 26; x += 9.5) {
    for (const side of [-1, 1]) {
      trees.push({
        x: x + (rand() - 0.5) * 1.2, z: 75 + side * 9.2, kind: 'banyan',
        trunkH: 5.2 + rand() * 0.8, trunkR: 0.75 + rand() * 0.2,
        canopyR: 8.0 + rand() * 1.2, canopyY: 9.6 + rand() * 0.8, canopySquash: 0.55,
      });
    }
  }
  // Scattered campus shade trees on lawns (rejection sampled).
  let attempts = 0;
  while (trees.length < 300 && attempts < 9000) {
    attempts++;
    const x = -150 + rand() * 420;
    const z = -285 + rand() * 495;
    const canopyR = 2.6 + rand() * 2.2;
    if (!isOpenGround(x, z, canopyR + 0.8)) continue;
    if (trees.some((t) => Math.hypot(t.x - x, t.z - z) < canopyR + 3)) continue;
    trees.push({
      x, z, kind: rand() < 0.25 ? 'palm' : 'shade',
      trunkH: 3.0 + rand() * 2.5, trunkR: 0.22 + rand() * 0.12,
      canopyR, canopyY: 5.5 + rand() * 3, canopySquash: 0.8,
    });
  }
  // 中央公園 greenbelt east of 凱旋路
  for (let i = 0; i < 140; i++) {
    const x = 296 + rand() * 78;
    const z = -350 + rand() * 700;
    if (trees.some((t) => t.x > 290 && Math.hypot(t.x - x, t.z - z) < 7)) continue;
    const canopyR = 3 + rand() * 2.6;
    trees.push({ x, z, kind: 'shade', trunkH: 3.4 + rand() * 2, trunkR: 0.3 + rand() * 0.1, canopyR, canopyY: 6 + rand() * 3, canopySquash: 0.85 });
  }
  return trees.map((t) => Object.freeze(t));
})());

export const FCU_STREET_LAMPS = Object.freeze((() => {
  const lamps = [];
  for (const r of FCU_ROADS) {
    if (r.kind !== 'road') continue;
    const len = Math.hypot(r.x1 - r.x0, r.z1 - r.z0);
    const ux = (r.x1 - r.x0) / len;
    const uz = (r.z1 - r.z0) / len;
    const nx = -uz;
    const nz = ux;
    for (let s = 15; s < len - 10; s += 34) {
      for (const side of [-1, 1]) {
        const off = r.width / 2 + 1.2;
        const x = r.x0 + ux * s + nx * off * side;
        const z = r.z0 + uz * s + nz * off * side;
        if (Math.abs(x) > FCU_BOUNDS.halfX - 4 || Math.abs(z) > FCU_BOUNDS.halfZ - 4) continue;
        // skip lamps inside intersections or on other roads
        if (FCU_ROADS.some((o) => o !== r && distanceToRoad(x, z, o) < o.width / 2 + 2)) continue;
        if (ALL_PARTS.some((p) => nearRect(x, z, p.x, p.z, p.w, p.d, 1.5))) continue;
        if (FCU_GATES.some((g) => Math.hypot(x - g.x, z - g.z) < g.span)) continue;
        lamps.push(Object.freeze({ x, z, h: 8, armX: -nx * side, armZ: -nz * side }));
      }
    }
  }
  return lamps;
})());

export const FCU_CITY_BLOCKS = Object.freeze((() => {
  const rand = mulberry32(4242);
  const out = [];
  const roads = FCU_ROADS.filter((r) => r.kind === 'road');
  const blockHitsRoad = (x0, x1, z0, z1) => roads.some((r) => {
    const rx0 = Math.min(r.x0, r.x1) - r.width / 2 - 3;
    const rx1 = Math.max(r.x0, r.x1) + r.width / 2 + 3;
    const rz0 = Math.min(r.z0, r.z1) - r.width / 2 - 3;
    const rz1 = Math.max(r.z0, r.z1) + r.width / 2 + 3;
    return x1 > rx0 && x0 < rx1 && z1 > rz0 && z0 < rz1;
  });
  const regions = [
    { x0: -376, x1: -170, z0: -356, z1: 356 },
    { x0: -150, x1: 266, z0: 228, z1: 356 },
    { x0: -150, x1: 266, z0: -356, z1: -305 },
  ];
  const pitch = 46;
  for (const reg of regions) {
    for (let bx = reg.x1; bx - 34 >= reg.x0 - 0.01; bx -= pitch) {
      for (let bz = reg.z0; bz + 20 <= reg.z1 + 0.01; bz += pitch) {
        const bx0 = bx - 34;
        const bx1 = bx;
        const bz0 = bz;
        const bz1 = Math.min(bz + 34, reg.z1);
        if (bz1 - bz0 < 16) continue;
        if (blockHitsRoad(bx0, bx1, bz0, bz1)) continue;
        // Split block into 1..3 lots along its longer side
        const n = 1 + Math.floor(rand() * 3);
        const alongX = rand() < 0.5;
        const span = alongX ? bx1 - bx0 : bz1 - bz0;
        const lot = span / n;
        for (let i = 0; i < n; i++) {
          const inset = 1.5 + rand() * 2;
          let x0; let x1; let z0; let z1;
          if (alongX) { x0 = bx0 + lot * i + inset; x1 = bx0 + lot * (i + 1) - inset; z0 = bz0 + inset; z1 = bz1 - inset; } else { z0 = bz0 + lot * i + inset; z1 = bz0 + lot * (i + 1) - inset; x0 = bx0 + inset; x1 = bx1 - inset; }
          if (x1 - x0 < 6 || z1 - z0 < 6) continue;
          const tall = rand() < 0.18;
          const h = tall ? 34 + rand() * 30 : 9 + rand() * 22;
          out.push(Object.freeze({
            x: (x0 + x1) / 2, z: (z0 + z1) / 2, w: x1 - x0, d: z1 - z0,
            h: Math.round(h * 2) / 2, tint: rand(),
          }));
        }
      }
    }
  }
  return out;
})());

// ---------------------------------------------------------------------------
// Collision shapes (same format as collision.js buildCollisionShapes())
// ---------------------------------------------------------------------------
export function buildFcuCollisionShapes() {
  const shapes = [];
  const pushBox = (cx, cy, cz, hx, hy, hz, yawRad, restitution, friction, tag) => {
    shapes.push({
      type: 'box',
      cx, cy, cz,
      hx, hy, hz,
      cosY: Math.cos(yawRad), sinY: Math.sin(yawRad),
      boundR: Math.hypot(hx, hy, hz),
      restitution, friction, tag,
    });
  };
  const pushCylinder = (x, z, yMin, yMax, radius, restitution, friction, tag) => {
    const cy = (yMin + yMax) * 0.5;
    const hy = (yMax - yMin) * 0.5;
    shapes.push({
      type: 'cylinder',
      x, z, yMin, yMax,
      cx: x, cy, cz: z,
      radius,
      boundR: Math.hypot(radius, hy),
      restitution, friction, tag,
    });
  };
  const pushAABB = (x, z, w, d, y0, y1, tag, rest = 0.3, fr = 0.26) =>
    pushBox(x, (y0 + y1) / 2, z, w / 2, (y1 - y0) / 2, d / 2, 0, rest, fr, tag);

  // Buildings (flat roofs are landable: top face of each part box)
  for (const b of FCU_BUILDINGS) {
    for (const p of getFcuBuildingParts(b)) pushAABB(p.x, p.z, p.w, p.d, p.y0, p.y1, `bld-${b.id}`);
  }

  // Covered grandstand: stepped seating tiers, rear wall, rear columns, cantilever canopy
  {
    const g = FCU_GRANDSTAND;
    const back = g.x - g.depth / 2;
    const front = g.x + g.depth / 2;
    const tierD = g.depth / (g.tiers + 1);
    for (let k = 0; k < g.tiers; k++) {
      const tx0 = back;
      const tx1 = front - tierD * (k + 1);
      const top = g.tierRise * (k + 1);
      pushAABB((tx0 + tx1) / 2, g.z, tx1 - tx0, g.length, 0, top, 'grandstand-tier');
    }
    pushAABB(back + 0.3, g.z, 0.6, g.length, 0, g.canopyY0, 'grandstand-wall');
    const cx0 = back;
    const cx1 = front + g.canopyOverhang;
    pushAABB((cx0 + cx1) / 2, g.z, cx1 - cx0, g.length + 2, g.canopyY0, g.canopyY1, 'grandstand-canopy', 0.32, 0.22);
  }

  // Floodlight masts + lamp heads
  for (const f of FCU_FLOODLIGHTS) {
    pushCylinder(f.x, f.z, 0, f.h, 0.45, 0.4, 0.18, 'floodlight-mast');
    pushAABB(f.x, f.z, 5.2, 1.2, f.h, f.h + 3.2, 'floodlight-head');
  }

  // Gates (pillars + beam)
  for (const gt of FCU_GATES) {
    const yaw = gt.yawDeg * Math.PI / 180;
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const off = gt.span / 2 + gt.pillar / 2;
    for (const side of [-1, 1]) {
      const lx = side * off;
      pushBox(gt.x + c * lx, gt.h / 2, gt.z - s * lx, gt.pillar / 2, gt.h / 2, gt.pillar / 2, yaw, 0.36, 0.2, `${gt.id}-pillar`);
    }
    pushBox(gt.x, gt.h - gt.beamH / 2, gt.z, off + gt.pillar / 2, gt.beamH / 2, gt.pillar / 2 * 0.9, yaw, 0.36, 0.2, `${gt.id}-beam`);
  }

  // Fountain basin + central column
  {
    const f = FCU_FOUNTAIN;
    pushCylinder(f.x, f.z, 0, f.basinH, f.basinR, 0.3, 0.3, 'fountain-basin');
    pushCylinder(f.x, f.z, 0, f.columnH, f.columnR, 0.35, 0.2, 'fountain-column');
  }

  // Trees (firm trunks only, crowns are fly-through foliage like AeroPark)
  for (const t of FCU_TREES) pushCylinder(t.x, t.z, 0, t.trunkH, t.trunkR, 0.35, 0.22, 'tree-trunk');

  // Street lamps
  for (const l of FCU_STREET_LAMPS) pushCylinder(l.x, l.z, 0, l.h, 0.12, 0.4, 0.15, 'street-lamp');

  // Surrounding city blocks
  for (const cb of FCU_CITY_BLOCKS) pushAABB(cb.x, cb.z, cb.w, cb.d, 0, cb.h, 'city-block');

  return shapes;
}

// ---------------------------------------------------------------------------
// FCU collision resolver: identical contact model to collision.js, with the
// FCU boundary/ceiling and a uniform-grid broadphase for ~1000 shapes.
// ---------------------------------------------------------------------------
function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function resolveSphereBox(pos, radius, box, outContact) {
  const dx = pos[0] - box.cx;
  const dy = pos[1] - box.cy;
  const dz = pos[2] - box.cz;
  const maxD = box.boundR + radius;
  if (dx * dx + dy * dy + dz * dz > maxD * maxD) return false;
  const lx = box.cosY * dx - box.sinY * dz;
  const ly = dy;
  const lz = box.sinY * dx + box.cosY * dz;
  const cx = lx < -box.hx ? -box.hx : lx > box.hx ? box.hx : lx;
  const cy = ly < -box.hy ? -box.hy : ly > box.hy ? box.hy : ly;
  const cz = lz < -box.hz ? -box.hz : lz > box.hz ? box.hz : lz;
  const ox = lx - cx;
  const oy = ly - cy;
  const oz = lz - cz;
  const distSq = ox * ox + oy * oy + oz * oz;
  if (distSq >= radius * radius) return false;
  let lnx = 0; let lny = 0; let lnz = 0; let depth = 0;
  if (distSq > 1e-10) {
    const dist = Math.sqrt(distSq);
    lnx = ox / dist; lny = oy / dist; lnz = oz / dist;
    depth = radius - dist;
  } else {
    const px = box.hx - Math.abs(lx);
    const py = box.hy - Math.abs(ly);
    const pz = box.hz - Math.abs(lz);
    if (px <= py && px <= pz) { lnx = lx >= 0 ? 1 : -1; depth = px + radius; } else if (py <= pz) { lny = ly >= 0 ? 1 : -1; depth = py + radius; } else { lnz = lz >= 0 ? 1 : -1; depth = pz + radius; }
  }
  outContact.nx = box.cosY * lnx + box.sinY * lnz;
  outContact.ny = lny;
  outContact.nz = -box.sinY * lnx + box.cosY * lnz;
  outContact.depth = depth;
  outContact.restitution = box.restitution;
  outContact.friction = box.friction;
  return true;
}

function resolveSphereCylinder(pos, radius, cyl, outContact) {
  const dyCenter = pos[1] - cyl.cy;
  const maxD = cyl.boundR + radius;
  const dx = pos[0] - cyl.x;
  const dz = pos[2] - cyl.z;
  if (dx * dx + dyCenter * dyCenter + dz * dz > maxD * maxD) return false;
  const clampedY = pos[1] < cyl.yMin ? cyl.yMin : pos[1] > cyl.yMax ? cyl.yMax : pos[1];
  const oy = pos[1] - clampedY;
  const radialDist = Math.sqrt(dx * dx + dz * dz);
  if (radialDist <= cyl.radius) {
    if (pos[1] >= cyl.yMax) {
      const depth = radius - oy;
      if (depth <= 0) return false;
      outContact.nx = 0; outContact.ny = 1; outContact.nz = 0; outContact.depth = depth;
    } else if (pos[1] <= cyl.yMin) {
      const depth = radius + oy;
      if (depth <= 0) return false;
      outContact.nx = 0; outContact.ny = -1; outContact.nz = 0; outContact.depth = depth;
    } else {
      const topDist = cyl.yMax - pos[1];
      const botDist = pos[1] - cyl.yMin;
      const sideDist = cyl.radius - radialDist;
      if (sideDist <= topDist && sideDist <= botDist) {
        if (radialDist > 1e-6) { outContact.nx = dx / radialDist; outContact.ny = 0; outContact.nz = dz / radialDist; } else { outContact.nx = 1; outContact.ny = 0; outContact.nz = 0; }
        outContact.depth = sideDist + radius;
      } else if (topDist <= botDist) {
        outContact.nx = 0; outContact.ny = 1; outContact.nz = 0; outContact.depth = topDist + radius;
      } else {
        outContact.nx = 0; outContact.ny = -1; outContact.nz = 0; outContact.depth = botDist + radius;
      }
    }
    outContact.restitution = cyl.restitution;
    outContact.friction = cyl.friction;
    return true;
  }
  const rd = radialDist - cyl.radius;
  const distSq = rd * rd + oy * oy;
  if (distSq >= radius * radius) return false;
  const dist = Math.sqrt(distSq);
  const scale = rd / (radialDist * dist);
  outContact.nx = dx * scale;
  outContact.ny = oy / dist;
  outContact.nz = dz * scale;
  outContact.depth = radius - dist;
  outContact.restitution = cyl.restitution;
  outContact.friction = cyl.friction;
  return true;
}

function applyContactResponse(state, contact, crashDamage, onImpact) {
  const { pos, vel, angVel } = state;
  const { nx, ny, nz, depth, restitution, friction } = contact;
  pos[0] += nx * depth;
  pos[1] += ny * depth;
  pos[2] += nz * depth;
  const vn = vel[0] * nx + vel[1] * ny + vel[2] * nz;
  if (vn >= 0) return;
  const impactSpeed = -vn;
  const effRestitution = (ny > 0.7 && impactSpeed < 1.6) ? 0.0 : restitution;
  const vtx = vel[0] - vn * nx;
  const vty = vel[1] - vn * ny;
  const vtz = vel[2] - vn * nz;
  const newVn = -vn * effRestitution;
  const damp = ny > 0.7 && impactSpeed < 1.0 ? Math.max(0, 1 - friction * 1.4) : (1 - friction);
  vel[0] = vtx * damp + nx * newVn;
  vel[1] = vty * damp + ny * newVn;
  vel[2] = vtz * damp + nz * newVn;
  if (ny > 0.7 && Math.abs(vel[1]) < 0.04) vel[1] = 0;
  if (ny > 0.7 && impactSpeed < 0.6) {
    const hSpeed = Math.hypot(vel[0], vel[2]);
    if (hSpeed < 0.08) {
      vel[0] = 0; vel[2] = 0;
      if (angVel) { angVel[0] *= 0.8; angVel[1] *= 0.8; angVel[2] *= 0.8; }
    }
  }
  if (angVel && impactSpeed > 1.2) {
    const kick = Math.min(impactSpeed * 0.42, 7.5);
    const tx = ny * vtz - nz * vty;
    const ty = nz * vtx - nx * vtz;
    const tz = nx * vty - ny * vtx;
    const tLen = Math.hypot(tx, ty, tz);
    if (tLen > 0.1) {
      angVel[0] = clamp(angVel[0] + (tx / tLen) * kick, -25, 25);
      angVel[1] = clamp(angVel[1] + (ty / tLen) * kick, -25, 25);
      angVel[2] = clamp(angVel[2] + (tz / tLen) * kick, -25, 25);
    } else {
      angVel[0] = clamp(angVel[0] + nz * kick * 0.35, -25, 25);
      angVel[2] = clamp(angVel[2] - nx * kick * 0.35, -25, 25);
    }
  }
  if (crashDamage && impactSpeed >= 8.0) {
    state.raw.crashed = true;
    state.raw.crashSpeedMs = Math.max(state.raw.crashSpeedMs || 0, impactSpeed);
  }
  if (onImpact && impactSpeed > 0.9) onImpact(impactSpeed, contact);
}

const GRID_CELL = 16;
const GRID_OFFSET = 64; // cells; covers ±1024 m

function cellKey(ix, iz) {
  return (ix + GRID_OFFSET) * 1024 + (iz + GRID_OFFSET);
}

/** Uniform XZ grid over shapes: getCell(x,z) -> array of shapes (may be empty). */
export function buildShapeGrid(shapes, margin = 0.6) {
  const cells = new Map();
  const empty = [];
  for (const s of shapes) {
    let ex; let ez;
    if (s.type === 'box') {
      const ac = Math.abs(s.cosY);
      const as = Math.abs(s.sinY);
      ex = ac * s.hx + as * s.hz;
      ez = as * s.hx + ac * s.hz;
    } else {
      ex = s.radius; ez = s.radius;
    }
    const ix0 = Math.floor((s.cx - ex - margin) / GRID_CELL);
    const ix1 = Math.floor((s.cx + ex + margin) / GRID_CELL);
    const iz0 = Math.floor((s.cz - ez - margin) / GRID_CELL);
    const iz1 = Math.floor((s.cz + ez + margin) / GRID_CELL);
    for (let ix = ix0; ix <= ix1; ix++) {
      for (let iz = iz0; iz <= iz1; iz++) {
        const k = cellKey(ix, iz);
        let arr = cells.get(k);
        if (!arr) { arr = []; cells.set(k, arr); }
        arr.push(s);
      }
    }
  }
  return {
    getCell(x, z) {
      return cells.get(cellKey(Math.floor(x / GRID_CELL), Math.floor(z / GRID_CELL))) || empty;
    },
  };
}

export function createFcuCollisionResolver({
  crashDamage = false,
  droneRadius = DRONE_RADIUS,
  shapes = null,
  onImpact = null,
  bounds = FCU_BOUNDS,
  fallbackPosition = FCU_SPAWN_POINTS[0].position,
} = {}) {
  const activeShapes = shapes || buildFcuCollisionShapes();
  const grid = buildShapeGrid(activeShapes);
  const contact = { nx: 0, ny: 0, nz: 0, depth: 0, restitution: 0.25, friction: 0.2 };
  const wrapper = { pos: null, vel: null, angVel: null, raw: null };

  return function resolveCollision(mutablePhysicsState) {
    if (!mutablePhysicsState || !mutablePhysicsState.position || !mutablePhysicsState.velocity) return;
    const pos = mutablePhysicsState.position;
    const vel = mutablePhysicsState.velocity;
    wrapper.pos = pos;
    wrapper.vel = vel;
    wrapper.angVel = mutablePhysicsState.angularVelocity || null;
    wrapper.raw = mutablePhysicsState;

    if (!Number.isFinite(pos[0]) || !Number.isFinite(pos[1]) || !Number.isFinite(pos[2])) {
      pos[0] = fallbackPosition[0]; pos[1] = fallbackPosition[1]; pos[2] = fallbackPosition[2];
      vel[0] = 0; vel[1] = 0; vel[2] = 0;
      return;
    }

    for (let iter = 0; iter < 2; iter++) {
      const cb = iter === 0 ? onImpact : null;
      if (pos[1] < droneRadius) {
        contact.nx = 0; contact.ny = 1; contact.nz = 0;
        contact.depth = droneRadius - pos[1];
        contact.restitution = 0.22; contact.friction = 0.30;
        applyContactResponse(wrapper, contact, crashDamage, cb);
      }
      if (pos[0] < -bounds.halfX + droneRadius) {
        contact.nx = 1; contact.ny = 0; contact.nz = 0;
        contact.depth = -bounds.halfX + droneRadius - pos[0];
        contact.restitution = 0.4; contact.friction = 0.15;
        applyContactResponse(wrapper, contact, crashDamage, cb);
      } else if (pos[0] > bounds.halfX - droneRadius) {
        contact.nx = -1; contact.ny = 0; contact.nz = 0;
        contact.depth = pos[0] - (bounds.halfX - droneRadius);
        contact.restitution = 0.4; contact.friction = 0.15;
        applyContactResponse(wrapper, contact, crashDamage, cb);
      }
      if (pos[2] < -bounds.halfZ + droneRadius) {
        contact.nx = 0; contact.ny = 0; contact.nz = 1;
        contact.depth = -bounds.halfZ + droneRadius - pos[2];
        contact.restitution = 0.4; contact.friction = 0.15;
        applyContactResponse(wrapper, contact, crashDamage, cb);
      } else if (pos[2] > bounds.halfZ - droneRadius) {
        contact.nx = 0; contact.ny = 0; contact.nz = -1;
        contact.depth = pos[2] - (bounds.halfZ - droneRadius);
        contact.restitution = 0.4; contact.friction = 0.15;
        applyContactResponse(wrapper, contact, crashDamage, cb);
      }
      if (pos[1] > bounds.ceilY - droneRadius) {
        contact.nx = 0; contact.ny = -1; contact.nz = 0;
        contact.depth = pos[1] - (bounds.ceilY - droneRadius);
        contact.restitution = 0.2; contact.friction = 0.05;
        applyContactResponse(wrapper, contact, false, null);
      }
      const cell = grid.getCell(pos[0], pos[2]);
      for (let i = 0; i < cell.length; i++) {
        const s = cell[i];
        const hit = s.type === 'box'
          ? resolveSphereBox(pos, droneRadius, s, contact)
          : resolveSphereCylinder(pos, droneRadius, s, contact);
        if (hit) applyContactResponse(wrapper, contact, crashDamage, cb);
      }
    }
  };
}

/** Returns the first shape a sphere at pos penetrates, or null (test helper). */
export function findFcuOverlap(pos, radius = DRONE_RADIUS, shapes = null) {
  const list = shapes || buildFcuCollisionShapes();
  const c = { nx: 0, ny: 0, nz: 0, depth: 0, restitution: 0, friction: 0 };
  if (pos[1] < radius) return { tag: 'ground' };
  if (Math.abs(pos[0]) > FCU_BOUNDS.halfX - radius || Math.abs(pos[2]) > FCU_BOUNDS.halfZ - radius || pos[1] > FCU_BOUNDS.ceilY - radius) return { tag: 'bounds' };
  for (const s of list) {
    const hit = s.type === 'box' ? resolveSphereBox(pos, radius, s, c) : resolveSphereCylinder(pos, radius, s, c);
    if (hit) return s;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Landmarks
// ---------------------------------------------------------------------------
function rectDistance(x, z, cx, cz, w, d) {
  const dx = Math.max(Math.abs(x - cx) - w / 2, 0);
  const dz = Math.max(Math.abs(z - cz) - d / 2, 0);
  return Math.hypot(dx, dz);
}

const LANDMARKS = (() => {
  const list = [];
  for (const b of FCU_BUILDINGS) {
    const parts = getFcuBuildingParts(b);
    list.push({ id: b.id, zh: b.zh, en: b.en, dist: (x, z) => Math.min(...parts.map((p) => rectDistance(x, z, p.x, p.z, p.w, p.d))) });
  }
  const t = FCU_TRACK;
  list.push({ id: t.id, zh: t.zh, en: t.en, dist: (x, z) => Math.max(0, trackOvalDistance(x, z)) });
  const g = FCU_GRANDSTAND;
  list.push({ id: g.id, zh: g.zh, en: g.en, dist: (x, z) => rectDistance(x, z, g.x, g.z, g.depth, g.length) });
  const c = FCU_COURTS;
  list.push({ id: c.id, zh: c.zh, en: c.en, dist: (x, z) => rectDistance(x, z, (c.x0 + c.x1) / 2, (c.z0 + c.z1) / 2, c.x1 - c.x0, c.z1 - c.z0) });
  const pl = FCU_POOL;
  list.push({ id: pl.id, zh: pl.zh, en: pl.en, dist: (x, z) => rectDistance(x, z, pl.x, pl.z, pl.w, pl.d) });
  const f = FCU_FOUNTAIN;
  list.push({ id: f.id, zh: f.zh, en: f.en, dist: (x, z) => Math.max(0, Math.hypot(x - f.x, z - f.z) - f.basinR) });
  for (const p of FCU_PONDS) {
    if (p.id === 'xuesiPond') continue;
    list.push({ id: p.id, zh: p.zh, en: p.en, dist: (x, z) => Math.max(0, Math.hypot(x - p.x, z - p.z) - Math.min(p.rx, p.rz)) });
  }
  for (const gd of FCU_GARDENS) {
    list.push({ id: gd.id, zh: gd.zh, en: gd.en, dist: (x, z) => rectDistance(x, z, gd.x, gd.z, gd.w, gd.d) });
  }
  for (const gt of FCU_GATES) {
    list.push({ id: gt.id, zh: gt.zh, en: gt.en, dist: (x, z) => Math.max(0, Math.hypot(x - gt.x, z - gt.z) - gt.span / 2) });
  }
  return list;
})();

export const FCU_LANDMARK_IDS = Object.freeze(LANDMARKS.map((l) => l.id));

/**
 * Nearest named landmark to a world position (horizontal distance to its
 * footprint, 0 when inside/above it). Returns null for invalid input.
 */
export function findNearestFcuLandmark(position) {
  if (!position || position.length < 3) return null;
  const x = Number(position[0]);
  const z = Number(position[2]);
  if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
  let best = null;
  let bestD = Infinity;
  for (const l of LANDMARKS) {
    const d = l.dist(x, z);
    if (d < bestD) { bestD = d; best = l; }
  }
  if (!best) return null;
  return { id: best.id, zh: best.zh, en: best.en, distM: Math.round(bestD) };
}
