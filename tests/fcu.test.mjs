import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

import { DRONE_RADIUS, createCollisionResolver } from '../src/world/collision.js';
import {
  FCU_BOUNDS,
  FCU_BUILDINGS,
  FCU_CITY_BLOCKS,
  FCU_DATA_ATTRIBUTION,
  FCU_GEO_ORIGIN,
  FCU_GRANDSTAND,
  FCU_SPAWN_POINTS,
  FCU_STREET_LAMPS,
  FCU_TRACK,
  FCU_TREES,
  buildFcuCollisionShapes,
  findFcuOverlap,
  findNearestFcuLandmark,
  getFcuBuildingParts,
} from '../src/world/fcuCampusData.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const GLB_PATH = path.join(REPO_ROOT, 'assets', 'models', 'fcu_campus.glb');
const GLB_GZ_PATH = path.join(REPO_ROOT, 'assets', 'models', 'fcu_campus.glb.gz');

const shapes = buildFcuCollisionShapes();

function makeState(pos, vel = [0, 0, 0]) {
  return {
    position: [...pos],
    velocity: [...vel],
    angularVelocity: [0, 0, 0],
    crashed: false,
    crashSpeedMs: 0,
  };
}

test('FCU geo origin and open-data attribution metadata are exported', () => {
  assert.equal(FCU_GEO_ORIGIN.lat, 24.17945);
  assert.equal(FCU_GEO_ORIGIN.lon, 120.64965);
  assert.equal(FCU_GEO_ORIGIN.datum, 'WGS84 / TWD97');
  assert.equal(FCU_GEO_ORIGIN.scaleMetersPerUnit, 1.0);

  assert.ok(FCU_DATA_ATTRIBUTION.zh.includes('OpenStreetMap'));
  assert.ok(FCU_DATA_ATTRIBUTION.en.includes('ODbL 1.0'));
  assert.ok(FCU_DATA_ATTRIBUTION.en.includes('OGDL-Taiwan-1.0'));
  assert.equal(FCU_DATA_ATTRIBUTION.licenseUrl, 'https://www.openstreetmap.org/copyright');
});

test('FCU spawn points exist with bilingual labels and are collision-free', () => {
  assert.equal(FCU_SPAWN_POINTS.length, 6);
  const expectedIds = ['track', 'maingate', 'fountain', 'virtuosi', 'aero', 'gym'];
  assert.deepEqual(FCU_SPAWN_POINTS.map((s) => s.id), expectedIds);

  for (const sp of FCU_SPAWN_POINTS) {
    assert.ok(sp.zh && sp.zh.length > 0, `spawn ${sp.id} missing zh`);
    assert.ok(sp.en && sp.en.length > 0, `spawn ${sp.id} missing en`);
    assert.equal(sp.position.length, 3);
    assert.ok(Number.isFinite(sp.yawDeg));
    const hit = findFcuOverlap(sp.position, DRONE_RADIUS, shapes);
    assert.equal(hit, null, `spawn ${sp.id} overlaps ${hit?.tag}`);
    // Also verify slight hover height above spawn is clear
    const hoverHit = findFcuOverlap([sp.position[0], 2.0, sp.position[2]], 0.5, shapes);
    assert.equal(hoverHit, null, `spawn ${sp.id} hover overlaps ${hoverHit?.tag}`);
  }
});

test('assets/models/fcu_campus.glb is a quantized glTF 2.0 binary with COLOR_0 AO and semantic layer nodes', () => {
  assert.ok(fs.existsSync(GLB_PATH), `missing ${GLB_PATH}`);
  const buf = fs.readFileSync(GLB_PATH);
  assert.ok(buf.byteLength >= 100 * 1024, `GLB unexpectedly small: ${buf.byteLength} bytes`);
  assert.ok(buf.byteLength <= 650 * 1024, `GLB exceeds 650 KB budget: ${buf.byteLength} bytes`);

  const magic = buf.readUInt32LE(0);
  const version = buf.readUInt32LE(4);
  const declaredLen = buf.readUInt32LE(8);
  assert.equal(magic, 0x46546c67, 'invalid glTF binary magic');
  assert.equal(version, 2, 'expected glTF version 2');
  assert.equal(declaredLen, buf.byteLength, 'GLB header length mismatch');

  const jsonLen = buf.readUInt32LE(12);
  const jsonType = buf.readUInt32LE(16);
  assert.equal(jsonType, 0x4e4f534a, 'first chunk must be JSON');
  const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));

  assert.ok(gltf.extensionsUsed?.includes('KHR_mesh_quantization'), 'missing KHR_mesh_quantization in extensionsUsed');
  assert.ok(gltf.extensionsRequired?.includes('KHR_mesh_quantization'), 'missing KHR_mesh_quantization in extensionsRequired');

  const nodeNames = (gltf.nodes || []).map((n) => n.name);
  const expectedNodes = [
    'FCU_Campus_Root',
    'FCU_Terrain_Roads_Plazas',
    'FCU_Landmarks_Primary',
    'FCU_Buildings_Academic',
    'FCU_Sports_Structures',
    'FCU_Detail_Tier1',
    'FCU_Context_Tier2',
  ];
  for (const name of expectedNodes) {
    assert.ok(nodeNames.includes(name), `GLB missing expected node: ${name}`);
  }

  const rootNode = gltf.nodes.find((n) => n.name === 'FCU_Campus_Root');
  assert.ok(Array.isArray(rootNode?.scale) && rootNode.scale.length === 3, 'FCU_Campus_Root missing scale');
  assert.ok(rootNode.scale[0] > 0, 'FCU_Campus_Root scale must be positive');
  assert.equal(rootNode.scale[0], rootNode.scale[1], 'FCU_Campus_Root scale must be uniform');
  assert.equal(rootNode.scale[1], rootNode.scale[2], 'FCU_Campus_Root scale must be uniform');

  const prims = (gltf.meshes || []).flatMap((m) => m.primitives || []);
  assert.ok(prims.length > 0 && prims.length <= 45, `unexpected primitive count: ${prims.length}`);
  for (const pr of prims) {
    assert.ok('COLOR_0' in (pr.attributes || {}), 'primitive missing COLOR_0 vertex AO attribute');
  }
});

test('assets/models/fcu_campus.glb.gz exists, fits 180 KB budget, and gunzips identically to fcu_campus.glb', () => {
  assert.ok(fs.existsSync(GLB_GZ_PATH), `missing ${GLB_GZ_PATH}`);
  const gzBuf = fs.readFileSync(GLB_GZ_PATH);
  const rawBuf = fs.readFileSync(GLB_PATH);
  assert.ok(gzBuf.byteLength > 0 && gzBuf.byteLength <= 180 * 1024,
    `GLB.gz exceeds 180 KB budget: ${gzBuf.byteLength} bytes`);
  const inflated = zlib.gunzipSync(gzBuf);
  assert.ok(inflated.equals(rawBuf), 'gunzipped fcu_campus.glb.gz does not match fcu_campus.glb byte-for-byte');
});

test('400 m track has realistic 1:1 dimensions', () => {
  assert.equal(FCU_TRACK.straight, 84.39);
  assert.equal(FCU_TRACK.innerRadius, 36.5);
  assert.equal(FCU_TRACK.lanes, 8);
  assert.equal(FCU_TRACK.laneWidth, 1.22);
  const innerPerimeter = 2 * FCU_TRACK.straight + 2 * Math.PI * FCU_TRACK.innerRadius;
  assert.ok(innerPerimeter > 395 && innerPerimeter < 402, `unexpected lane-1 length: ${innerPerimeter}`);
  assert.ok(FCU_TRACK.lengthNS > 174 && FCU_TRACK.lengthNS < 180, `lengthNS=${FCU_TRACK.lengthNS}`);
  assert.ok(FCU_TRACK.widthEW > 90 && FCU_TRACK.widthEW < 95, `widthEW=${FCU_TRACK.widthEW}`);
});

test('collision.js createCollisionResolver supports FCU_BOUNDS and spawnPose', () => {
  const spawn = FCU_SPAWN_POINTS[0];
  const resolve = createCollisionResolver({
    shapes,
    bounds: FCU_BOUNDS,
    spawnPose: spawn,
    crashDamage: false,
  });

  // Drone can fly to x=250, z=-260 without hitting AeroPark ±82 walls
  const farState = makeState([250, 25, -260], [5, 0, -5]);
  resolve(farState);
  assert.equal(farState.position[0], 250);
  assert.equal(farState.position[2], -260);
  assert.equal(farState.position[1], 25);

  // Outer FCU perimeter and ceiling clamp properly
  const oobEast = makeState([500, 20, 0], [10, 0, 0]);
  resolve(oobEast);
  assert.ok(oobEast.position[0] <= FCU_BOUNDS.halfX - DRONE_RADIUS + 1e-6);

  const oobNorth = makeState([0, 20, -500], [0, 0, -10]);
  resolve(oobNorth);
  assert.ok(oobNorth.position[2] >= -FCU_BOUNDS.halfZ + DRONE_RADIUS - 1e-6);

  const oobCeil = makeState([0, 220, 0], [0, 10, 0]);
  resolve(oobCeil);
  assert.ok(oobCeil.position[1] <= FCU_BOUNDS.ceilY - DRONE_RADIUS + 1e-6);

  // NaN recovers to supplied FCU spawnPose instead of AeroPark origin
  const nanState = makeState([NaN, 10, 0], [1, 2, 3]);
  resolve(nanState);
  assert.deepEqual(nanState.position, [...spawn.position]);
  assert.deepEqual(nanState.velocity, [0, 0, 0]);
});

test('共善樓 breezeway, 工學館 courtyard, and 運動場看台 under-canopy are clear', () => {
  // 共善樓 Virtuosi Hall breezeway: x=130..250, y=3.0, z=54 completely clear
  for (let x = 130; x <= 250; x += 4) {
    for (const y of [1.0, 3.0, 6.0, 7.3]) {
      const hit = findFcuOverlap([x, y, 54], DRONE_RADIUS, shapes);
      assert.equal(hit, null, `virtuosi breezeway blocked at (${x}, ${y}, 54) by ${hit?.tag}`);
    }
  }
  // North and south wings of 共善樓 ARE solid
  assert.ok(findFcuOverlap([190, 3, 34], DRONE_RADIUS, shapes)?.tag === 'bld-virtuosi');
  assert.ok(findFcuOverlap([190, 3, 74], DRONE_RADIUS, shapes)?.tag === 'bld-virtuosi');
  // Breezeway overhead canopy IS solid
  assert.ok(findFcuOverlap([190, 8.7, 54], DRONE_RADIUS, shapes)?.tag === 'bld-virtuosi');

  // 工學館 open courtyard at (-30, 5, 34) is clear while walls collide
  assert.equal(findFcuOverlap([-30, 5, 34], DRONE_RADIUS, shapes), null);
  assert.equal(findFcuOverlap([-30, 12, 34], DRONE_RADIUS, shapes), null);
  assert.ok(findFcuOverlap([-30, 5, 19], DRONE_RADIUS, shapes)?.tag === 'bld-engineering');
  assert.ok(findFcuOverlap([-30, 5, 49], DRONE_RADIUS, shapes)?.tag === 'bld-engineering');

  // Grandstand under-canopy clear above seating tiers and below canopy roof
  const g = FCU_GRANDSTAND;
  const frontUnder = g.x + g.depth / 2 + 0.5;
  assert.equal(findFcuOverlap([frontUnder, 5.5, g.z], DRONE_RADIUS, shapes), null);
  assert.equal(findFcuOverlap([g.x, 6.0, g.z], DRONE_RADIUS, shapes), null);
  assert.ok(findFcuOverlap([g.x, (g.canopyY0 + g.canopyY1) / 2, g.z], DRONE_RADIUS, shapes)?.tag === 'grandstand-canopy');
});

test('building rooftops and grandstand canopy are landable', () => {
  const resolve = createCollisionResolver({
    shapes,
    bounds: FCU_BOUNDS,
    spawnPose: FCU_SPAWN_POINTS[0],
  });
  const cases = [
    { x: -46, z: -30, roofY: 46.0 }, // 人言大樓
    { x: 190, z: 34, roofY: 11.8 },  // 共善樓 north wing
    { x: 190, z: 54, roofY: 9.2 },   // 共善樓 breezeway canopy deck
    { x: -91, z: 42, roofY: 32.5 },  // 忠勤樓
    { x: FCU_GRANDSTAND.x, z: FCU_GRANDSTAND.z, roofY: FCU_GRANDSTAND.canopyY1 },
  ];
  for (const c of cases) {
    const s = makeState([c.x, c.roofY + DRONE_RADIUS - 0.08, c.z], [0, -1.0, 0]);
    resolve(s);
    assert.ok(Math.abs(s.position[1] - (c.roofY + DRONE_RADIUS)) < 0.02, `roof at (${c.x},${c.z}) got y=${s.position[1]}`);
    assert.equal(s.velocity[1], 0, 'gentle landing should settle vertical velocity');
  }
});

test('findNearestFcuLandmark identifies key campus locations cleanly', () => {
  const atVirtuosi = findNearestFcuLandmark([190, 5, 54]);
  assert.equal(atVirtuosi?.id, 'virtuosi');
  assert.equal(atVirtuosi?.distM, 0);
  assert.equal(atVirtuosi?.zh, '共善樓');

  const atRenyan = findNearestFcuLandmark([-46, 20, -30]);
  assert.equal(atRenyan?.id, 'renyan');
  assert.equal(atRenyan?.distM, 0);

  const atFountain = findNearestFcuLandmark([0, 2, 0]);
  assert.equal(atFountain?.id, 'fountain');
  assert.equal(atFountain?.distM, 0);

  const atTrack = findNearestFcuLandmark([4, 1, -130]);
  assert.equal(atTrack?.id, 'track');
  assert.equal(atTrack?.distM, 0);

  assert.equal(findNearestFcuLandmark(null), null);
  assert.equal(findNearestFcuLandmark([NaN, 0, 0]), null);
});

test('campus data and collision shapes contain zero NaN values and match schema', () => {
  const checkFinite = (val, label) => {
    assert.ok(Number.isFinite(val), `${label} is not finite: ${val}`);
  };
  for (const b of FCU_BUILDINGS) {
    checkFinite(b.x, `${b.id}.x`);
    checkFinite(b.z, `${b.id}.z`);
    checkFinite(b.w, `${b.id}.w`);
    checkFinite(b.d, `${b.id}.d`);
    checkFinite(b.h, `${b.id}.h`);
    for (const p of getFcuBuildingParts(b)) {
      checkFinite(p.x, `${b.id}.part.x`);
      checkFinite(p.z, `${b.id}.part.z`);
      checkFinite(p.w, `${b.id}.part.w`);
      checkFinite(p.d, `${b.id}.part.d`);
      checkFinite(p.y0, `${b.id}.part.y0`);
      checkFinite(p.y1, `${b.id}.part.y1`);
      assert.ok(p.y1 > p.y0 && p.w > 0 && p.d > 0);
    }
  }
  for (const t of FCU_TREES) {
    checkFinite(t.x, 'tree.x'); checkFinite(t.z, 'tree.z');
    checkFinite(t.trunkH, 'tree.trunkH'); checkFinite(t.trunkR, 'tree.trunkR');
    checkFinite(t.canopyR, 'tree.canopyR'); checkFinite(t.canopyY, 'tree.canopyY');
  }
  for (const l of FCU_STREET_LAMPS) {
    checkFinite(l.x, 'lamp.x'); checkFinite(l.z, 'lamp.z'); checkFinite(l.h, 'lamp.h');
  }
  for (const cb of FCU_CITY_BLOCKS) {
    checkFinite(cb.x, 'city.x'); checkFinite(cb.z, 'city.z');
    checkFinite(cb.w, 'city.w'); checkFinite(cb.d, 'city.d'); checkFinite(cb.h, 'city.h');
  }

  assert.ok(shapes.length > 500, `expected rich FCU collision shape list, got ${shapes.length}`);
  for (const s of shapes) {
    assert.ok(s.type === 'box' || s.type === 'cylinder');
    checkFinite(s.cx, `${s.tag}.cx`);
    checkFinite(s.cy, `${s.tag}.cy`);
    checkFinite(s.cz, `${s.tag}.cz`);
    checkFinite(s.boundR, `${s.tag}.boundR`);
    checkFinite(s.restitution, `${s.tag}.restitution`);
    checkFinite(s.friction, `${s.tag}.friction`);
    if (s.type === 'box') {
      checkFinite(s.hx, `${s.tag}.hx`); checkFinite(s.hy, `${s.tag}.hy`); checkFinite(s.hz, `${s.tag}.hz`);
      checkFinite(s.cosY, `${s.tag}.cosY`); checkFinite(s.sinY, `${s.tag}.sinY`);
    } else {
      checkFinite(s.x, `${s.tag}.x`); checkFinite(s.z, `${s.tag}.z`);
      checkFinite(s.yMin, `${s.tag}.yMin`); checkFinite(s.yMax, `${s.tag}.yMax`);
      checkFinite(s.radius, `${s.tag}.radius`);
    }
  }
});
