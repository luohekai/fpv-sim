// 1:1 Three.js builder for 逢甲大學 Feng Chia University (Taichung).
// Loads the Blender-authored GLB (`assets/models/fcu_campus.glb`, or offline
// base64 `globalThis.__FPV_INLINE_GLB__`) with a clean procedural massing
// fallback while loading or if assets are unavailable. Persistent procedural
// overlays (400 m track markings, courts, 50 m pool lanes, animated fountain
// plume, instanced trees, street lamps, and toggleable bilingual nameplates)
// remain synchronized with ./fcuCampusData.js.

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  FCU_BOUNDS,
  FCU_BUILDINGS,
  FCU_CITY_BLOCKS,
  FCU_COURTS,
  FCU_FLOODLIGHTS,
  FCU_FOUNTAIN,
  FCU_GARDENS,
  FCU_GATES,
  FCU_GRANDSTAND,
  FCU_PONDS,
  FCU_POOL,
  FCU_ROADS,
  FCU_STREET_LAMPS,
  FCU_TRACK,
  FCU_TREES,
  getFcuBuildingParts,
} from './fcuCampusData.js';

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function seededRand(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------------
// Procedural canvas textures
// ---------------------------------------------------------------------------
function makeFacadeTexture(style) {
  const w = 256;
  const h = 256;
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');
  const rand = seededRand(style.length * 131 + style.charCodeAt(0));

  const palettes = {
    white: { wall: '#e8e5dd', trim: '#c9c4b8', win: '#426078', lit: '#7ea2ba', cols: 4, rows: 4, band: true },
    tile: { wall: '#d6c6b2', trim: '#b7a38d', win: '#435869', lit: '#7391a8', cols: 4, rows: 4, tile: true },
    brick: { wall: '#7b2c31', trim: '#dcd4c8', win: '#2f4050', lit: '#59748c', cols: 4, rows: 4, brick: true },
    glass: { wall: '#31536b', trim: '#8eb1c7', win: '#4e7c9b', lit: '#8dc0dc', cols: 6, rows: 5, glass: true },
    concrete: { wall: '#b8bdc2', trim: '#9299a0', win: '#3c4f5f', lit: '#6b859a', cols: 4, rows: 4 },
    sport: { wall: '#cbd2d6', trim: '#4b657a', win: '#375166', lit: '#6c8ea8', cols: 4, rows: 2, louvers: true },
    wood: { wall: '#d8e4ea', trim: '#a87c4f', win: '#517389', lit: '#9dc2d6', cols: 4, rows: 2, wood: true },
    city: { wall: '#cbc8c0', trim: '#aba79e', win: '#526270', lit: '#8798a6', cols: 4, rows: 5 },
  };
  const p = palettes[style] || palettes.concrete;
  ctx.fillStyle = p.wall;
  ctx.fillRect(0, 0, w, h);

  if (p.brick) {
    ctx.strokeStyle = 'rgba(42,10,12,0.28)';
    ctx.lineWidth = 1;
    for (let y = 0; y < h; y += 8) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
      const off = ((y / 8) % 2) * 8;
      for (let x = off; x < w; x += 16) {
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y + 8); ctx.stroke();
      }
    }
    for (let i = 0; i < 600; i++) {
      ctx.fillStyle = rand() > 0.5 ? 'rgba(255,210,190,0.06)' : 'rgba(25,0,4,0.12)';
      ctx.fillRect(rand() * w, rand() * h, 14, 7);
    }
  } else if (p.tile) {
    ctx.strokeStyle = 'rgba(90,72,56,0.18)';
    ctx.lineWidth = 1;
    for (let y = 0; y < h; y += 16) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
    }
    for (let x = 0; x < w; x += 16) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
    }
  } else if (p.glass) {
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#5a8eb0');
    grad.addColorStop(0.5, '#3b6482');
    grad.addColorStop(1, '#264359');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  } else if (!p.wood) {
    for (let i = 0; i < 900; i++) {
      ctx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.04)' : 'rgba(20,25,30,0.04)';
      ctx.fillRect(rand() * w, rand() * h, 4, 4);
    }
  }

  // Floor slabs & window grid
  const cw = w / p.cols;
  const rh = h / p.rows;
  for (let r = 0; r < p.rows; r++) {
    const ry = r * rh;
    // Spandrel / floor slab line
    ctx.fillStyle = p.trim;
    ctx.fillRect(0, ry, w, p.glass ? 5 : 8);

    if (p.glass) {
      for (let col = 0; col < p.cols; col++) {
        const rx = col * cw;
        ctx.fillStyle = rand() > 0.35 ? p.win : p.lit;
        ctx.fillRect(rx + 2, ry + 5, cw - 4, rh - 7);
        ctx.fillStyle = 'rgba(255,255,255,0.08)';
        ctx.fillRect(rx + 4, ry + 8, (cw - 8) * 0.45, rh - 14);
      }
      ctx.fillStyle = 'rgba(200,226,240,0.45)';
      ctx.fillRect(0, ry + 4, w, 2);
    } else if (p.wood) {
      // Kengo Kuma Virtuosi Hall: floor-to-ceiling glazing behind warm cedar slats
      ctx.fillStyle = '#38586e';
      ctx.fillRect(0, ry + 10, w, rh - 18);
      for (let rx = 0; rx < w; rx += 10) {
        const shade = rand() > 0.5 ? '#ba8b58' : '#a17344';
        ctx.fillStyle = shade;
        ctx.fillRect(rx, ry + 2, 4, rh - 2);
      }
      // Slab overhang band
      ctx.fillStyle = '#8b5f35';
      ctx.fillRect(0, ry, w, 12);
    } else if (p.louvers) {
      ctx.fillStyle = '#3b5368';
      ctx.fillRect(10, ry + rh * 0.25, w - 20, rh * 0.38);
      ctx.fillStyle = 'rgba(225,232,238,0.65)';
      for (let x = 10; x < w - 10; x += 12) ctx.fillRect(x, ry + rh * 0.25, 3, rh * 0.38);
    } else {
      for (let col = 0; col < p.cols; col++) {
        const rx = col * cw;
        const padX = p.band ? 5 : 10;
        const padY = p.brick ? 14 : 16;
        const winW = cw - padX * 2;
        const winH = rh - padY - 10;
        ctx.fillStyle = p.trim;
        ctx.fillRect(rx + padX - 2, ry + padY - 2, winW + 4, winH + 4);
        ctx.fillStyle = rand() > 0.3 ? p.win : p.lit;
        ctx.fillRect(rx + padX, ry + padY, winW, winH);
        ctx.fillStyle = 'rgba(255,255,255,0.2)';
        ctx.fillRect(rx + padX + winW * 0.48, ry + padY, 2, winH);
        if (p.brick) {
          ctx.fillStyle = '#e6dfd3';
          ctx.fillRect(rx + padX - 3, ry + padY + winH, winW + 6, 4);
        }
      }
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function makeWoodSlatTexture() {
  const c = makeCanvas(256, 256);
  const ctx = c.getContext('2d');
  const rand = seededRand(8801);
  ctx.fillStyle = '#a47544';
  ctx.fillRect(0, 0, 256, 256);
  for (let x = 0; x < 256; x += 12) {
    ctx.fillStyle = rand() > 0.5 ? '#d9ab73' : '#bf8d56';
    ctx.fillRect(x, 0, 8, 256);
    ctx.fillStyle = '#6c4926';
    ctx.fillRect(x + 8, 0, 4, 256);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function makeGreenRoofTexture() {
  const c = makeCanvas(512, 256);
  const ctx = c.getContext('2d');
  const rand = seededRand(202501);
  ctx.fillStyle = '#638849';
  ctx.fillRect(0, 0, 512, 256);
  for (let i = 0; i < 4500; i++) {
    ctx.fillStyle = rand() > 0.48 ? 'rgba(130,170,88,0.28)' : 'rgba(62,92,42,0.28)';
    ctx.fillRect(rand() * 512, rand() * 256, 3 + rand() * 4, 3 + rand() * 4);
  }
  // Curved gravel walking ribbons
  ctx.strokeStyle = 'rgba(222,216,198,0.75)';
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.moveTo(0, 140);
  ctx.bezierCurveTo(160, 70, 340, 200, 512, 118);
  ctx.stroke();
  ctx.strokeStyle = '#9b7447';
  ctx.lineWidth = 8;
  ctx.strokeRect(4, 4, 504, 248);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function makeGroundTexture() {
  const s = 512;
  const c = makeCanvas(s, s);
  const ctx = c.getContext('2d');
  const rand = seededRand(1357);
  ctx.fillStyle = '#6c8d52';
  ctx.fillRect(0, 0, s, s);
  for (let i = 0; i < 8000; i++) {
    ctx.fillStyle = rand() > 0.5 ? 'rgba(130,164,90,0.2)' : 'rgba(72,98,48,0.2)';
    ctx.fillRect(rand() * s, rand() * s, 3, 4);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(16, 16);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function makeTrackTexture() {
  // Exact aspect of the stadium oval bounding box: widthEW x lengthNS
  const t = FCU_TRACK;
  const w = 1024;
  const h = Math.round(w * (t.lengthNS / t.widthEW));
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');

  // Surround apron
  ctx.fillStyle = '#73915a';
  ctx.fillRect(0, 0, w, h);

  const pxPerM = w / t.widthEW;
  const cx = w / 2;
  const cy = h / 2;
  const halfS = (t.straight / 2) * pxPerM;

  function stadiumPath(rMeters) {
    const r = rMeters * pxPerM;
    ctx.beginPath();
    ctx.arc(cx, cy - halfS, r, Math.PI, 0, false);
    ctx.lineTo(cx + r, cy + halfS);
    ctx.arc(cx, cy + halfS, r, 0, Math.PI, false);
    ctx.closePath();
  }

  // Outer concrete curb
  stadiumPath(t.outerRadius);
  ctx.fillStyle = '#c45b42';
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = '#e8eaec';
  ctx.stroke();

  // 8 lane markings
  ctx.strokeStyle = 'rgba(248,250,252,0.9)';
  ctx.lineWidth = 2.6;
  for (let i = 1; i < t.lanes; i++) {
    stadiumPath(t.innerRadius + i * t.laneWidth);
    ctx.stroke();
  }

  // Green infield
  stadiumPath(t.innerRadius);
  ctx.fillStyle = '#4e8340';
  ctx.fill();
  ctx.save();
  ctx.clip();
  // Mowed grass stripes
  const stripeH = 38;
  for (let y = 0; y < h; y += stripeH) {
    if (Math.floor(y / stripeH) % 2 === 0) {
      ctx.fillStyle = 'rgba(255,255,255,0.06)';
      ctx.fillRect(0, y, w, stripeH);
    }
  }
  ctx.restore();
  ctx.strokeStyle = '#f2f5f7';
  ctx.lineWidth = 4;
  stadiumPath(t.innerRadius);
  ctx.stroke();

  // Soccer pitch lines inside infield
  const pw = 54 * pxPerM;
  const ph = 84 * pxPerM;
  ctx.strokeStyle = 'rgba(255,255,255,0.86)';
  ctx.lineWidth = 3;
  ctx.strokeRect(cx - pw / 2, cy - ph / 2, pw, ph);
  ctx.beginPath();
  ctx.moveTo(cx - pw / 2, cy);
  ctx.lineTo(cx + pw / 2, cy);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy, 9.15 * pxPerM, 0, Math.PI * 2);
  ctx.stroke();
  // Penalty boxes
  const boxW = 32 * pxPerM;
  const boxH = 14 * pxPerM;
  ctx.strokeRect(cx - boxW / 2, cy - ph / 2, boxW, boxH);
  ctx.strokeRect(cx - boxW / 2, cy + ph / 2 - boxH, boxW, boxH);

  // Start / finish checkered line on west straight near grandstand
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(cx - t.outerRadius * pxPerM, cy - 3, t.lanes * t.laneWidth * pxPerM, 6);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function makeCourtsTexture() {
  const w = 512;
  const h = 1024;
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');
  // Base asphalt surround
  ctx.fillStyle = '#53606b';
  ctx.fillRect(0, 0, w, h);

  // Top half: 2 green/blue tennis courts side-by-side
  const drawTennis = (x, y, cw, ch) => {
    ctx.fillStyle = '#2e6f56';
    ctx.fillRect(x, y, cw, ch);
    ctx.fillStyle = '#2f5d8f';
    ctx.fillRect(x + 18, y + 26, cw - 36, ch - 52);
    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 3;
    ctx.strokeRect(x + 18, y + 26, cw - 36, ch - 52);
    ctx.strokeRect(x + 34, y + 26, cw - 68, ch - 52);
    ctx.beginPath(); ctx.moveTo(x + 18, y + ch / 2); ctx.lineTo(x + cw - 18, y + ch / 2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x + 34, y + ch * 0.28); ctx.lineTo(x + cw - 34, y + ch * 0.28); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x + 34, y + ch * 0.72); ctx.lineTo(x + cw - 34, y + ch * 0.72); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x + cw / 2, y + ch * 0.28); ctx.lineTo(x + cw / 2, y + ch * 0.72); ctx.stroke();
  };
  drawTennis(24, 24, 224, 420);
  drawTennis(264, 24, 224, 420);

  // Lower half: 2 basketball courts + 2 volleyball courts
  const drawBasketball = (x, y, cw, ch) => {
    ctx.fillStyle = '#2f6c78';
    ctx.fillRect(x, y, cw, ch);
    ctx.fillStyle = '#b45a3d';
    ctx.fillRect(x + 16, y + 16, cw - 32, ch - 32);
    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 3;
    ctx.strokeRect(x + 16, y + 16, cw - 32, ch - 32);
    ctx.beginPath(); ctx.moveTo(x + 16, y + ch / 2); ctx.lineTo(x + cw - 16, y + ch / 2); ctx.stroke();
    ctx.beginPath(); ctx.arc(x + cw / 2, y + ch / 2, 26, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = '#2f6c78';
    ctx.fillRect(x + cw / 2 - 28, y + 16, 56, 48);
    ctx.fillRect(x + cw / 2 - 28, y + ch - 64, 56, 48);
    ctx.strokeRect(x + cw / 2 - 28, y + 16, 56, 48);
    ctx.strokeRect(x + cw / 2 - 28, y + ch - 64, 56, 48);
  };
  drawBasketball(24, 470, 224, 280);
  drawBasketball(264, 470, 224, 280);

  const drawVolley = (x, y, cw, ch) => {
    ctx.fillStyle = '#47688a';
    ctx.fillRect(x, y, cw, ch);
    ctx.fillStyle = '#d38a4c';
    ctx.fillRect(x + 20, y + 20, cw - 40, ch - 40);
    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 3;
    ctx.strokeRect(x + 20, y + 20, cw - 40, ch - 40);
    ctx.beginPath(); ctx.moveTo(x + 20, y + ch / 2); ctx.lineTo(x + cw - 20, y + ch / 2); ctx.stroke();
  };
  drawVolley(24, 774, 224, 226);
  drawVolley(264, 774, 224, 226);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function makePoolTexture() {
  const w = 512;
  const h = 256;
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#259ec4';
  ctx.fillRect(0, 0, w, h);
  // Subtle tile grid
  ctx.strokeStyle = 'rgba(255,255,255,0.16)';
  ctx.lineWidth = 1;
  for (let x = 0; x < w; x += 16) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); }
  for (let y = 0; y < h; y += 16) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }
  // 8 lane lines (dark blue) + white floating divider dashes
  const laneH = h / 8;
  for (let i = 0; i < 8; i++) {
    const cy = i * laneH + laneH / 2;
    ctx.fillStyle = '#124e73';
    ctx.fillRect(20, cy - 3, w - 40, 6);
    ctx.fillRect(18, cy - 10, 5, 20);
    ctx.fillRect(w - 23, cy - 10, 5, 20);
    if (i > 0) {
      for (let x = 8; x < w - 8; x += 16) {
        ctx.fillStyle = (Math.floor(x / 16) % 2 === 0) ? '#f8fafc' : '#ef4444';
        ctx.fillRect(x, i * laneH - 2, 10, 4);
      }
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function makeNameplateTexture(zh, en, accent = '#c97e2a') {
  const c = makeCanvas(512, 128);
  const ctx = c.getContext('2d');
  // Dark slate card with crisp border and warm amber accent strip
  ctx.fillStyle = 'rgba(18, 25, 34, 0.90)';
  ctx.fillRect(4, 4, 504, 120);
  ctx.strokeStyle = 'rgba(241, 245, 249, 0.45)';
  ctx.lineWidth = 3;
  ctx.strokeRect(4, 4, 504, 120);
  ctx.fillStyle = accent;
  ctx.fillRect(4, 4, 14, 120);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#f8fafc';
  ctx.font = '700 42px "Noto Sans TC", "PingFang TC", "Microsoft JhengHei", system-ui, sans-serif';
  ctx.fillText(zh, 263, 49);
  ctx.fillStyle = '#cbd5e1';
  ctx.font = '600 22px "Inter", "Segoe UI", system-ui, sans-serif';
  ctx.fillText(en.toUpperCase(), 263, 92);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function makeSkyDome(sunDir) {
  const geo = new THREE.SphereGeometry(1320, 32, 20);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uSunDir: { value: sunDir.clone().normalize() },
      uZenithColor: { value: new THREE.Color('#276cb5') },
      uMidColor: { value: new THREE.Color('#7db8e6') },
      uHorizonColor: { value: new THREE.Color('#dde8ef') },
      uWarmGlow: { value: new THREE.Color('#ffe0ab') },
      uGroundColor: { value: new THREE.Color('#8e9f82') },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldDir;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vWorldDir;
      uniform vec3 uSunDir;
      uniform vec3 uZenithColor;
      uniform vec3 uMidColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uWarmGlow;
      uniform vec3 uGroundColor;
      void main() {
        vec3 d = normalize(vWorldDir);
        float h = d.y;
        vec3 col;
        if (h >= 0.0) {
          col = mix(uHorizonColor, uMidColor, smoothstep(0.0, 0.25, h));
          col = mix(col, uZenithColor, smoothstep(0.18, 0.85, h));
        } else {
          col = mix(uHorizonColor, uGroundColor, smoothstep(0.0, -0.3, h));
        }
        float sunAmt = max(dot(d, normalize(uSunDir)), 0.0);
        col += uWarmGlow * (exp(-abs(h) * 6.5) * pow(sunAmt, 2.2) * 0.35);
        col += uWarmGlow * pow(sunAmt, 30.0) * 0.45;
        col += vec3(1.0, 0.98, 0.92) * smoothstep(0.9986, 0.9997, sunAmt) * 1.4;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  return new THREE.Mesh(geo, mat);
}

// ---------------------------------------------------------------------------
// Module-level caches (shared across map switches; never disposed on unmount)
// ---------------------------------------------------------------------------
const FCU_GLB_URL = './assets/models/fcu_campus.glb';
const SUN_DIST = 280;
const SHADOW_GRID_STEP = 4;

const LAYER_TERRAIN = 'FCU_Terrain_Roads_Plazas';
const LAYER_LANDMARKS = 'FCU_Landmarks_Primary';
const LAYER_BUILDINGS = 'FCU_Buildings_Academic';
const LAYER_SPORTS = 'FCU_Sports_Structures';
const LAYER_DETAIL_T1 = 'FCU_Detail_Tier1';
const LAYER_CONTEXT_T2 = 'FCU_Context_Tier2';

let cachedGlbTemplate = null;
let cachedGlbPromise = null;
const glbProgressListeners = new Set();

let cachedEnvTarget = null;
let cachedEnvRenderer = null;

function emitGlbProgress(value) {
  const clamped = Math.max(0, Math.min(1, value));
  for (const listener of glbProgressListeners) {
    try {
      listener(clamped);
    } catch {
      // Ignore subscriber errors during progress broadcast
    }
  }
}

function decodeBase64ToArrayBuffer(rawBase64) {
  const commaIdx = rawBase64.indexOf(',');
  const cleaned = rawBase64.startsWith('data:') && commaIdx !== -1
    ? rawBase64.slice(commaIdx + 1)
    : rawBase64;
  if (typeof globalThis.atob !== 'function') {
    throw new Error('Base64 decoder (atob) unavailable in this environment');
  }
  const binary = globalThis.atob(cleaned);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

function enhanceGlbMaterials(rootObj) {
  const seen = new Set();
  rootObj.traverse((obj) => {
    if (!obj.isMesh || !obj.material) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of mats) {
      if (!mat || seen.has(mat)) continue;
      seen.add(mat);
      if (!mat.isMeshStandardMaterial && !mat.isMeshPhysicalMaterial) continue;
      const name = String(mat.name || '');
      const isGlassOrWater = /glass|window|curtain|glaz|water|pool/i.test(name)
        || mat.transparent
        || (mat.roughness <= 0.35 && mat.metalness >= 0.18);
      if (isGlassOrWater) {
        mat.envMapIntensity = Math.max(Number.isFinite(mat.envMapIntensity) ? mat.envMapIntensity : 1, 1.35);
        mat.needsUpdate = true;
      } else if (mat.metalness >= 0.45) {
        mat.envMapIntensity = Math.max(Number.isFinite(mat.envMapIntensity) ? mat.envMapIntensity : 1, 1.15);
        mat.needsUpdate = true;
      } else {
        mat.envMapIntensity = Math.min(Number.isFinite(mat.envMapIntensity) ? mat.envMapIntensity : 1, 0.72);
        mat.needsUpdate = true;
      }
    }
  });
}

async function fetchGlbArrayBuffer(url) {
  if (typeof globalThis.fetch !== 'function') {
    throw new Error('fetch() unavailable');
  }
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} loading ${url}`);
  }
  const totalHeader = Number(res.headers && res.headers.get ? res.headers.get('content-length') : 0);
  if (res.body && typeof res.body.getReader === 'function' && Number.isFinite(totalHeader) && totalHeader > 0) {
    const reader = res.body.getReader();
    const chunks = [];
    let received = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      received += value.byteLength;
      emitGlbProgress(Math.min(0.85, (received / totalHeader) * 0.85));
    }
    const merged = new Uint8Array(received);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return merged.buffer;
  }
  const buf = await res.arrayBuffer();
  emitGlbProgress(0.85);
  return buf;
}

function parseGlbBuffer(buffer) {
  return new Promise((resolve, reject) => {
    const loader = new GLTFLoader();
    loader.parse(
      buffer,
      '',
      (gltf) => resolve(gltf),
      (err) => reject(err instanceof Error ? err : new Error(String(err))),
    );
  });
}

function loadFcuGlb(onProgress) {
  if (cachedGlbTemplate) {
    return Promise.resolve(cachedGlbTemplate);
  }
  if (typeof onProgress === 'function') {
    glbProgressListeners.add(onProgress);
  }
  if (!cachedGlbPromise) {
    cachedGlbPromise = (async () => {
      let buffer;
      if (typeof globalThis.__FPV_INLINE_GLB__ === 'string' && globalThis.__FPV_INLINE_GLB__.length > 0) {
        emitGlbProgress(0.25);
        buffer = decodeBase64ToArrayBuffer(globalThis.__FPV_INLINE_GLB__);
        emitGlbProgress(0.65);
      } else {
        emitGlbProgress(0.08);
        buffer = await fetchGlbArrayBuffer(FCU_GLB_URL);
      }
      emitGlbProgress(0.9);
      const gltf = await parseGlbBuffer(buffer);
      if (!gltf || !gltf.scene) {
        throw new Error('Parsed GLB contains no scene');
      }
      enhanceGlbMaterials(gltf.scene);
      cachedGlbTemplate = gltf.scene;
      emitGlbProgress(1.0);
      glbProgressListeners.clear();
      return cachedGlbTemplate;
    })().catch((err) => {
      cachedGlbPromise = null;
      glbProgressListeners.clear();
      throw err;
    });
  }
  return cachedGlbPromise;
}

function getOrCreateSkyEnvTexture(renderer, sunDir) {
  if (!renderer || typeof THREE.PMREMGenerator !== 'function') return null;
  if (cachedEnvTarget && cachedEnvRenderer === renderer) {
    return cachedEnvTarget.texture;
  }
  if (cachedEnvTarget && cachedEnvRenderer !== renderer) {
    cachedEnvTarget.dispose();
    cachedEnvTarget = null;
    cachedEnvRenderer = null;
  }

  let pmrem = null;
  let envGeo = null;
  let envMat = null;
  try {
    pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();

    const envScene = new THREE.Scene();
    envGeo = new THREE.SphereGeometry(60, 24, 16);
    envMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      uniforms: {
        uSunDir: { value: sunDir.clone().normalize() },
        uZenithColor: { value: new THREE.Color('#2c72bd') },
        uMidColor: { value: new THREE.Color('#81bae8') },
        uHorizonColor: { value: new THREE.Color('#e1ebf2') },
        uWarmGlow: { value: new THREE.Color('#ffe5b4') },
        uGroundColor: { value: new THREE.Color('#8b9279') },
      },
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vDir;
        uniform vec3 uSunDir;
        uniform vec3 uZenithColor;
        uniform vec3 uMidColor;
        uniform vec3 uHorizonColor;
        uniform vec3 uWarmGlow;
        uniform vec3 uGroundColor;
        void main() {
          vec3 d = normalize(vDir);
          float h = d.y;
          vec3 col;
          if (h >= 0.0) {
            col = mix(uHorizonColor, uMidColor, smoothstep(0.0, 0.28, h));
            col = mix(col, uZenithColor, smoothstep(0.22, 0.88, h));
          } else {
            col = mix(uHorizonColor, uGroundColor, smoothstep(0.0, -0.35, h));
          }
          float sunAmt = max(dot(d, normalize(uSunDir)), 0.0);
          col += uWarmGlow * pow(sunAmt, 16.0) * 0.55;
          col += vec3(1.0, 0.97, 0.90) * smoothstep(0.996, 0.9995, sunAmt) * 2.2;
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    envScene.add(new THREE.Mesh(envGeo, envMat));

    cachedEnvTarget = pmrem.fromScene(envScene, 0.04);
    cachedEnvRenderer = renderer;
    return cachedEnvTarget.texture;
  } catch {
    return null;
  } finally {
    if (envGeo) envGeo.dispose();
    if (envMat) envMat.dispose();
    if (pmrem) pmrem.dispose();
  }
}

function classifyGlbLayer(node, boundaryRoot) {
  let cur = node;
  while (cur && cur !== boundaryRoot) {
    const n = cur.name || '';
    if (n.includes(LAYER_TERRAIN)) return LAYER_TERRAIN;
    if (n.includes(LAYER_LANDMARKS)) return LAYER_LANDMARKS;
    if (n.includes(LAYER_BUILDINGS)) return LAYER_BUILDINGS;
    if (n.includes(LAYER_SPORTS)) return LAYER_SPORTS;
    if (n.includes(LAYER_DETAIL_T1)) return LAYER_DETAIL_T1;
    if (n.includes(LAYER_CONTEXT_T2)) return LAYER_CONTEXT_T2;
    cur = cur.parent;
  }
  return '';
}

function collectGlbLayerNodesAndConfigureShadows(glbInstance) {
  const lowHiddenNodes = [];
  const seenLowHidden = new Set();

  glbInstance.traverse((obj) => {
    const n = obj.name || '';
    if (n.includes(LAYER_DETAIL_T1) || n.includes(LAYER_CONTEXT_T2)) {
      if (!seenLowHidden.has(obj)) {
        seenLowHidden.add(obj);
        lowHiddenNodes.push(obj);
      }
    }
    if (!obj.isMesh) return;
    const layer = classifyGlbLayer(obj, glbInstance);
    if (layer === LAYER_TERRAIN) {
      obj.castShadow = false;
      obj.receiveShadow = true;
    } else if (layer === LAYER_LANDMARKS || layer === LAYER_BUILDINGS || layer === LAYER_SPORTS) {
      obj.castShadow = true;
      obj.receiveShadow = true;
    } else if (layer === LAYER_DETAIL_T1 || layer === LAYER_CONTEXT_T2) {
      obj.castShadow = false;
      obj.receiveShadow = true;
      // Only add individual mesh to lowHiddenNodes if no ancestor is already tracked
      let parent = obj.parent;
      let ancestorTracked = false;
      while (parent && parent !== glbInstance) {
        if (seenLowHidden.has(parent)) {
          ancestorTracked = true;
          break;
        }
        parent = parent.parent;
      }
      if (!ancestorTracked) {
        seenLowHidden.add(obj);
        lowHiddenNodes.push(obj);
      }
    } else {
      obj.castShadow = !/ground|terrain|road|plaza|lawn|park|pond|water/i.test(n);
      obj.receiveShadow = true;
    }
  });

  return lowHiddenNodes;
}

// ---------------------------------------------------------------------------
// Main builder
// ---------------------------------------------------------------------------
export function buildFcuScene(scene, {
  renderer = null,
  onLoadStateChange = null,
  labelsVisible = true,
} = {}) {
  const root = new THREE.Group();
  root.name = 'fcu-world-root';
  scene.add(root);

  const disposables = [];
  const trackTex = (tex) => { disposables.push(tex); return tex; };
  const trackGeo = (geo) => { disposables.push(geo); return geo; };
  const trackMat = (mat) => { disposables.push(mat); return mat; };

  let disposed = false;
  let currentQuality = 'high';
  let currentShadowMapSize = 2048;
  let lastShadowX = Number.NaN;
  let lastShadowZ = Number.NaN;
  let lowHiddenGlbNodes = [];

  const loadState = {
    loading: false,
    progress: 0,
    ready: false,
    error: null,
    source: 'procedural',
  };

  function emitLoadState() {
    if (disposed || typeof onLoadStateChange !== 'function') return;
    try {
      onLoadStateChange({ ...loadState });
    } catch {
      // Ignore UI listener errors
    }
  }

  // Warm late-morning Taichung sun from SSE
  const sunDir = new THREE.Vector3(160, 240, 145).normalize();
  const skyDome = makeSkyDome(sunDir);
  trackGeo(skyDome.geometry);
  trackMat(skyDome.material);
  root.add(skyDome);

  scene.background = new THREE.Color('#d2e2ed');
  scene.fog = new THREE.Fog('#dbe6ed', 260, 960);

  // Cached sunlit sky-and-earth IBL environment map (do NOT dispose on unmount)
  const envTexture = getOrCreateSkyEnvTexture(renderer, sunDir);
  if (envTexture) {
    scene.environment = envTexture;
  }

  const hemiLight = new THREE.HemisphereLight('#c8e2f8', '#989e84', 1.42);
  root.add(hemiLight);

  const sunLight = new THREE.DirectionalLight('#fff4dc', 2.25);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.camera.near = 40;
  sunLight.shadow.camera.far = 620;
  sunLight.shadow.camera.left = -130;
  sunLight.shadow.camera.right = 130;
  sunLight.shadow.camera.top = 130;
  sunLight.shadow.camera.bottom = -130;
  sunLight.shadow.bias = -0.0005;
  sunLight.shadow.normalBias = 0.06;
  root.add(sunLight);
  root.add(sunLight.target);

  function updateFocusPosition(pos) {
    if (!pos || pos.length < 3) return;
    const x = Number(pos[0]);
    const z = Number(pos[2]);
    if (!Number.isFinite(x) || !Number.isFinite(z)) return;
    const sx = Math.round(x / SHADOW_GRID_STEP) * SHADOW_GRID_STEP;
    const sz = Math.round(z / SHADOW_GRID_STEP) * SHADOW_GRID_STEP;
    if (sx === lastShadowX && sz === lastShadowZ) return;
    lastShadowX = sx;
    lastShadowZ = sz;
    sunLight.target.position.set(sx, 0, sz);
    sunLight.position.set(
      sx + sunDir.x * SUN_DIST,
      sunDir.y * SUN_DIST,
      sz + sunDir.z * SUN_DIST,
    );
    sunLight.target.updateMatrixWorld();
  }
  updateFocusPosition([0, 0, 0]);

  // Outer basin ground plane (below GLB outer park apron at y = -0.08)
  const outerGroundMat = trackMat(new THREE.MeshStandardMaterial({ color: '#8f9688', roughness: 0.96, metalness: 0 }));
  const outerGround = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(2400, 2400)), outerGroundMat);
  outerGround.rotation.x = -Math.PI / 2;
  outerGround.position.y = -0.14;
  outerGround.receiveShadow = true;
  root.add(outerGround);

  // Collect bilingual building nameplates independent of GLB vs procedural fallback
  const labelEntries = [];
  for (const b of FCU_BUILDINGS) {
    if (b.label) {
      labelEntries.push({
        zh: b.zh,
        en: b.en,
        x: b.x,
        y: b.h + (b.roof === 'vault' ? 7.2 : b.id === 'virtuosi' ? 3.8 : 2.8),
        z: b.z,
        accent: b.id === 'virtuosi' ? '#b87d3c' : b.style === 'brick' ? '#9e363c' : b.landmark ? '#2563eb' : '#d98a2b',
        scale: b.landmark ? 1.3 : 1.0,
      });
    }
  }
  {
    const g = FCU_GRANDSTAND;
    labelEntries.push({ zh: g.zh, en: g.en, x: g.x, y: g.canopyY1 + 2.4, z: g.z, accent: '#2b5f8f', scale: 0.9 });
  }

  // -------------------------------------------------------------------------
  // Persistent procedural overlays (kept crisp over BOTH GLB & fallback)
  // -------------------------------------------------------------------------
  const overlaysGroup = new THREE.Group();
  overlaysGroup.name = 'fcu-overlays';
  root.add(overlaysGroup);

  const darkSteelMat = trackMat(new THREE.MeshStandardMaterial({ color: '#2f3842', roughness: 0.5, metalness: 0.58 }));
  const lampGlowMat = trackMat(new THREE.MeshStandardMaterial({ color: '#f8fafc', emissive: '#fff4cf', emissiveIntensity: 0.65, roughness: 0.25 }));

  // 400 m Track & Field markings decal
  const trackCanvasTex = trackTex(makeTrackTexture());
  const trackPlaneMat = trackMat(new THREE.MeshStandardMaterial({
    map: trackCanvasTex,
    roughness: 0.85,
    metalness: 0,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  }));
  const trackPlane = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(FCU_TRACK.widthEW, FCU_TRACK.lengthNS)), trackPlaneMat);
  trackPlane.rotation.x = -Math.PI / 2;
  trackPlane.position.set(FCU_TRACK.x, 0.06, FCU_TRACK.z);
  trackPlane.receiveShadow = true;
  overlaysGroup.add(trackPlane);

  // Courts complex (tennis / basketball / volleyball)
  const courtsTex = trackTex(makeCourtsTexture());
  const courtsMesh = new THREE.Mesh(
    trackGeo(new THREE.PlaneGeometry(FCU_COURTS.x1 - FCU_COURTS.x0, FCU_COURTS.z1 - FCU_COURTS.z0)),
    trackMat(new THREE.MeshStandardMaterial({
      map: courtsTex,
      roughness: 0.82,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    })),
  );
  courtsMesh.rotation.x = -Math.PI / 2;
  courtsMesh.position.set((FCU_COURTS.x0 + FCU_COURTS.x1) / 2, 0.055, (FCU_COURTS.z0 + FCU_COURTS.z1) / 2);
  courtsMesh.receiveShadow = true;
  overlaysGroup.add(courtsMesh);

  // 50 m Swimming Pool water lanes
  const poolWater = new THREE.Mesh(
    trackGeo(new THREE.PlaneGeometry(FCU_POOL.w, FCU_POOL.d)),
    trackMat(new THREE.MeshStandardMaterial({
      map: trackTex(makePoolTexture()),
      roughness: 0.16,
      metalness: 0.2,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    })),
  );
  poolWater.rotation.x = -Math.PI / 2;
  poolWater.position.set(FCU_POOL.x, 0.16, FCU_POOL.z);
  poolWater.receiveShadow = true;
  overlaysGroup.add(poolWater);

  // Animated fountain plume at origin plaza
  const plumeMat = trackMat(new THREE.MeshStandardMaterial({ color: '#e6f6ff', transparent: true, opacity: 0.68, roughness: 0.18 }));
  const fountainPlume = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(1.1, 3.2, 12)), plumeMat);
  fountainPlume.position.set(FCU_FOUNTAIN.x, FCU_FOUNTAIN.columnH + 1.5, FCU_FOUNTAIN.z);
  overlaysGroup.add(fountainPlume);

  // Bilingual floating building nameplates (toggleable)
  const labelsGroup = new THREE.Group();
  labelsGroup.name = 'fcu-building-labels';
  labelsGroup.visible = Boolean(labelsVisible);
  for (const le of labelEntries) {
    const tex = trackTex(makeNameplateTexture(le.zh, le.en, le.accent));
    const mat = trackMat(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: true, depthWrite: false }));
    const sprite = new THREE.Sprite(mat);
    sprite.position.set(le.x, le.y + 1.8, le.z);
    sprite.scale.set(16 * le.scale, 4 * le.scale, 1);
    labelsGroup.add(sprite);
  }
  overlaysGroup.add(labelsGroup);

  // Instanced Trees (banyans, shade trees, palms)
  {
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    const trunkMat = trackMat(new THREE.MeshStandardMaterial({ color: '#6b533e', roughness: 0.94 }));
    const leafMat = trackMat(new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.88 }));

    const trunkGeo = trackGeo(new THREE.CylinderGeometry(0.75, 1.0, 1, 7));
    const crownGeo = trackGeo(new THREE.IcosahedronGeometry(1, 1));

    const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, FCU_TREES.length);
    const crownInst = new THREE.InstancedMesh(crownGeo, leafMat, FCU_TREES.length);
    trunkInst.castShadow = true;
    crownInst.castShadow = true;
    crownInst.receiveShadow = true;

    const rand = seededRand(909);
    FCU_TREES.forEach((t, i) => {
      dummy.position.set(t.x, t.trunkH / 2, t.z);
      dummy.scale.set(t.trunkR, t.trunkH, t.trunkR);
      dummy.rotation.set(0, rand() * Math.PI * 2, 0);
      dummy.updateMatrix();
      trunkInst.setMatrixAt(i, dummy.matrix);

      dummy.position.set(t.x, t.canopyY, t.z);
      dummy.scale.set(t.canopyR, t.canopyR * t.canopySquash, t.canopyR);
      dummy.rotation.set(rand() * 0.2, rand() * Math.PI * 2, rand() * 0.2);
      dummy.updateMatrix();
      crownInst.setMatrixAt(i, dummy.matrix);

      if (t.kind === 'banyan') color.setHex(rand() > 0.5 ? 0x4d8242 : 0x407036);
      else if (t.kind === 'palm') color.setHex(rand() > 0.5 ? 0x629043 : 0x55823b);
      else color.setHex(rand() > 0.5 ? 0x5a8d48 : 0x6ea04e);
      crownInst.setColorAt(i, color);
    });
    trunkInst.instanceMatrix.needsUpdate = true;
    crownInst.instanceMatrix.needsUpdate = true;
    if (crownInst.instanceColor) crownInst.instanceColor.needsUpdate = true;
    overlaysGroup.add(trunkInst);
    overlaysGroup.add(crownInst);
  }

  // Instanced Street Lamps
  if (FCU_STREET_LAMPS.length > 0) {
    const dummy = new THREE.Object3D();
    const poleGeo = trackGeo(new THREE.CylinderGeometry(0.08, 0.14, 1, 6));
    const headGeo = trackGeo(new THREE.BoxGeometry(0.55, 0.14, 1.4));
    const poleInst = new THREE.InstancedMesh(poleGeo, darkSteelMat, FCU_STREET_LAMPS.length);
    const headInst = new THREE.InstancedMesh(headGeo, lampGlowMat, FCU_STREET_LAMPS.length);
    FCU_STREET_LAMPS.forEach((l, i) => {
      dummy.position.set(l.x, l.h / 2, l.z);
      dummy.scale.set(1, l.h, 1);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      poleInst.setMatrixAt(i, dummy.matrix);

      dummy.position.set(l.x + l.armX * 0.65, l.h, l.z + l.armZ * 0.65);
      dummy.scale.set(1, 1, 1);
      dummy.rotation.set(0, Math.atan2(l.armX, l.armZ), 0);
      dummy.updateMatrix();
      headInst.setMatrixAt(i, dummy.matrix);
    });
    poleInst.instanceMatrix.needsUpdate = true;
    headInst.instanceMatrix.needsUpdate = true;
    overlaysGroup.add(poleInst);
    overlaysGroup.add(headInst);
  }

  // Distant Taichung basin hills ring (low-poly silhouettes)
  const hillsGroup = new THREE.Group();
  const hillMat = trackMat(new THREE.MeshStandardMaterial({ color: '#7d937e', roughness: 0.96 }));
  const hillGeo = trackGeo(new THREE.ConeGeometry(180, 95, 7));
  const hillRand = seededRand(602);
  for (let i = 0; i < 20; i++) {
    const a = (i / 20) * Math.PI * 2;
    const dist = 760 + hillRand() * 140;
    const hm = new THREE.Mesh(hillGeo, hillMat);
    hm.position.set(Math.cos(a) * dist, 18 + hillRand() * 28, Math.sin(a) * dist);
    hm.scale.set(0.9 + hillRand() * 0.9, 0.7 + hillRand() * 0.9, 0.8 + hillRand() * 0.6);
    hm.rotation.y = hillRand() * Math.PI;
    hillsGroup.add(hm);
  }
  root.add(hillsGroup);

  // -------------------------------------------------------------------------
  // Procedural fallback massing (only built when GLB is not yet cached;
  // hidden & detached immediately once GLB attaches to prevent overlap)
  // -------------------------------------------------------------------------
  let fallbackGroup = null;
  function buildProceduralFallbackGroup() {
    const fb = new THREE.Group();
    fb.name = 'fcu-procedural-fallback';

    const groundTex = trackTex(makeGroundTexture());
    const campusGroundMat = trackMat(new THREE.MeshStandardMaterial({ map: groundTex, roughness: 0.94, metalness: 0 }));
    const campusGround = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(FCU_BOUNDS.halfX * 2, FCU_BOUNDS.halfZ * 2)), campusGroundMat);
    campusGround.rotation.x = -Math.PI / 2;
    campusGround.receiveShadow = true;
    fb.add(campusGround);

    const roadMat = trackMat(new THREE.MeshStandardMaterial({ color: '#474c54', roughness: 0.9, metalness: 0.02 }));
    const avenueMat = trackMat(new THREE.MeshStandardMaterial({ color: '#9c9282', roughness: 0.88, metalness: 0 }));
    const walkMat = trackMat(new THREE.MeshStandardMaterial({ color: '#cfc6b5', roughness: 0.88, metalness: 0 }));
    const stripeMat = trackMat(new THREE.MeshBasicMaterial({ color: '#f1f5f9', transparent: true, opacity: 0.6 }));

    for (const r of FCU_ROADS) {
      const dx = r.x1 - r.x0;
      const dz = r.z1 - r.z0;
      const len = Math.hypot(dx, dz);
      const angle = Math.atan2(dx, dz);
      const mat = r.kind === 'road' ? roadMat : r.kind === 'avenue' ? avenueMat : walkMat;
      const y = r.kind === 'road' ? 0.02 : r.kind === 'avenue' ? 0.035 : 0.04;
      const mesh = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(r.width, 0.02, len)), mat);
      mesh.position.set((r.x0 + r.x1) / 2, y, (r.z0 + r.z1) / 2);
      mesh.rotation.y = angle;
      mesh.receiveShadow = true;
      fb.add(mesh);

      if (r.kind === 'road' && len > 40) {
        const dashCount = Math.floor(len / 14);
        const dashGeo = trackGeo(new THREE.PlaneGeometry(0.28, 5.5));
        dashGeo.rotateX(-Math.PI / 2);
        const dashes = new THREE.InstancedMesh(dashGeo, stripeMat, dashCount);
        const dummy = new THREE.Object3D();
        const ux = dx / len;
        const uz = dz / len;
        for (let i = 0; i < dashCount; i++) {
          const s = 7 + i * 14;
          dummy.position.set(r.x0 + ux * s, y + 0.015, r.z0 + uz * s);
          dummy.rotation.set(0, angle, 0);
          dummy.updateMatrix();
          dashes.setMatrixAt(i, dummy.matrix);
        }
        dashes.instanceMatrix.needsUpdate = true;
        fb.add(dashes);
      }
    }

    const parkMat = trackMat(new THREE.MeshStandardMaterial({ color: '#567f44', roughness: 0.94 }));
    for (const gd of FCU_GARDENS) {
      const patch = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(gd.w, gd.d)), parkMat);
      patch.rotation.x = -Math.PI / 2;
      patch.position.set(gd.x, 0.015, gd.z);
      patch.receiveShadow = true;
      fb.add(patch);
    }
    const cpPath = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(4.5, 680)), walkMat);
    cpPath.rotation.x = -Math.PI / 2;
    cpPath.position.set(324, 0.03, 0);
    cpPath.receiveShadow = true;
    fb.add(cpPath);

    const boundLineMat = trackMat(new THREE.MeshBasicMaterial({ color: '#cbd5e1', transparent: true, opacity: 0.28 }));
    const bN = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(FCU_BOUNDS.halfX * 2, 0.6)), boundLineMat);
    bN.rotation.x = -Math.PI / 2; bN.position.set(0, 0.05, -FCU_BOUNDS.halfZ + 1); fb.add(bN);
    const bS = bN.clone(); bS.position.z = FCU_BOUNDS.halfZ - 1; fb.add(bS);
    const bE = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(0.6, FCU_BOUNDS.halfZ * 2)), boundLineMat);
    bE.rotation.x = -Math.PI / 2; bE.position.set(FCU_BOUNDS.halfX - 1, 0.05, 0); fb.add(bE);
    const bW = bE.clone(); bW.position.x = -FCU_BOUNDS.halfX + 1; fb.add(bW);

    // Fountain plaza basin + ponds
    const plazaDisc = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(FCU_FOUNTAIN.plazaR, FCU_FOUNTAIN.plazaR, 0.05, 40)), walkMat);
    plazaDisc.position.set(FCU_FOUNTAIN.x, 0.025, FCU_FOUNTAIN.z);
    plazaDisc.receiveShadow = true;
    fb.add(plazaDisc);

    const stoneMat = trackMat(new THREE.MeshStandardMaterial({ color: '#c8c4ba', roughness: 0.82 }));
    const waterMat = trackMat(new THREE.MeshStandardMaterial({ color: '#398ca8', roughness: 0.14, metalness: 0.25 }));

    const basinOuter = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(FCU_FOUNTAIN.basinR, FCU_FOUNTAIN.basinR + 0.3, FCU_FOUNTAIN.basinH, 32)), stoneMat);
    basinOuter.position.set(FCU_FOUNTAIN.x, FCU_FOUNTAIN.basinH / 2, FCU_FOUNTAIN.z);
    basinOuter.castShadow = true; basinOuter.receiveShadow = true;
    fb.add(basinOuter);

    const basinWater = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(FCU_FOUNTAIN.basinR - 0.55, FCU_FOUNTAIN.basinR - 0.55, 0.08, 32)), waterMat);
    basinWater.position.set(FCU_FOUNTAIN.x, FCU_FOUNTAIN.basinH + 0.01, FCU_FOUNTAIN.z);
    fb.add(basinWater);

    const fCol = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(FCU_FOUNTAIN.columnR * 0.7, FCU_FOUNTAIN.columnR, FCU_FOUNTAIN.columnH, 16)), stoneMat);
    fCol.position.set(FCU_FOUNTAIN.x, FCU_FOUNTAIN.columnH / 2, FCU_FOUNTAIN.z);
    fCol.castShadow = true;
    fb.add(fCol);

    const pondBankMat = trackMat(new THREE.MeshStandardMaterial({ color: '#9c937f', roughness: 0.9 }));
    for (const pd of FCU_PONDS) {
      const bank = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(1, 1, 0.08, 24)), pondBankMat);
      bank.scale.set(pd.rx + 1.4, 1, pd.rz + 1.4);
      bank.position.set(pd.x, 0.04, pd.z);
      bank.receiveShadow = true;
      fb.add(bank);
      const water = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(1, 1, 0.1, 24)), waterMat);
      water.scale.set(pd.rx, 1, pd.rz);
      water.position.set(pd.x, 0.055, pd.z);
      fb.add(water);
    }

    // Facade materials & buildings
    const styleKeys = ['white', 'tile', 'brick', 'glass', 'concrete', 'sport', 'wood', 'city'];
    const baseFacadeTex = {};
    for (const k of styleKeys) baseFacadeTex[k] = trackTex(makeFacadeTexture(k));

    const flatRoofMat = trackMat(new THREE.MeshStandardMaterial({ color: '#959ba0', roughness: 0.92 }));
    const brickRoofMat = trackMat(new THREE.MeshStandardMaterial({ color: '#84595a', roughness: 0.9 }));
    const sportRoofMat = trackMat(new THREE.MeshStandardMaterial({ color: '#4c6d87', roughness: 0.65, metalness: 0.25 }));
    const woodEaveMat = trackMat(new THREE.MeshStandardMaterial({
      map: trackTex(makeWoodSlatTexture()),
      emissive: '#593b1c',
      emissiveIntensity: 0.24,
      roughness: 0.72,
      metalness: 0.04,
    }));
    const greenRoofMat = trackMat(new THREE.MeshStandardMaterial({ map: trackTex(makeGreenRoofTexture()), roughness: 0.9, metalness: 0 }));
    const parapetMat = trackMat(new THREE.MeshStandardMaterial({ color: '#dad6cc', roughness: 0.85 }));

    function makeSideMat(style, spanM, heightM) {
      const tex = baseFacadeTex[style] || baseFacadeTex.concrete;
      const cloned = tex.clone();
      cloned.needsUpdate = true;
      cloned.repeat.set(Math.max(1, spanM / 14), Math.max(1, heightM / 13));
      trackTex(cloned);
      return trackMat(new THREE.MeshStandardMaterial({
        map: cloned,
        roughness: style === 'glass' ? 0.28 : 0.78,
        metalness: style === 'glass' ? 0.42 : 0.05,
      }));
    }

    const rooftopProps = [];
    for (const b of FCU_BUILDINGS) {
      const parts = getFcuBuildingParts(b);
      for (const p of parts) {
        const h = p.y1 - p.y0;
        if (p.style === 'eave') {
          const topMat = b.roof === 'green' ? greenRoofMat : woodEaveMat;
          const geo = trackGeo(new THREE.BoxGeometry(p.w, h, p.d));
          const mesh = new THREE.Mesh(geo, [woodEaveMat, woodEaveMat, topMat, woodEaveMat, woodEaveMat, woodEaveMat]);
          mesh.position.set(p.x, p.y0 + h / 2, p.z);
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          fb.add(mesh);
          continue;
        }

        const sideX = makeSideMat(p.style, p.d, h);
        const sideZ = makeSideMat(p.style, p.w, h);
        const rMat = b.roof === 'green' ? greenRoofMat : b.style === 'brick' ? brickRoofMat : b.style === 'sport' ? sportRoofMat : flatRoofMat;
        const geo = trackGeo(new THREE.BoxGeometry(p.w, h, p.d));
        const mesh = new THREE.Mesh(geo, [sideX, sideX, rMat, flatRoofMat, sideZ, sideZ]);
        mesh.position.set(p.x, p.y0 + h / 2, p.z);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        fb.add(mesh);

        if (b.roof === 'flat' && h > 8) {
          const cap = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(p.w + 0.5, 0.5, p.d + 0.5)), parapetMat);
          cap.position.set(p.x, p.y1 + 0.25, p.z);
          fb.add(cap);
          if (p.w >= 24 && p.d >= 16) {
            rooftopProps.push({ x: p.x - p.w * 0.18, y: p.y1 + 1.1, z: p.z, sx: 4.5, sy: 2.2, sz: 4.2 });
            if (p.w >= 42) {
              rooftopProps.push({ x: p.x + p.w * 0.22, y: p.y1 + 0.75, z: p.z - p.d * 0.18, sx: 3.0, sy: 1.5, sz: 2.4 });
            }
          }
        }
      }

      if (b.roof === 'vault') {
        const vaultGeo = trackGeo(new THREE.CylinderGeometry(b.d / 2, b.d / 2, b.w - 2, 20, 1, false, 0, Math.PI));
        vaultGeo.rotateZ(Math.PI / 2);
        vaultGeo.scale(1, 0.26, 1);
        const vault = new THREE.Mesh(vaultGeo, sportRoofMat);
        vault.position.set(b.x, b.h - 0.1, b.z);
        vault.castShadow = true; vault.receiveShadow = true;
        fb.add(vault);
      }

      if (b.id === 'virtuosi') {
        const rafterGeo = trackGeo(new THREE.BoxGeometry(0.45, 0.35, 19.2));
        const rafterCount = 24;
        const rafters = new THREE.InstancedMesh(rafterGeo, woodEaveMat, rafterCount);
        const dummy = new THREE.Object3D();
        for (let i = 0; i < rafterCount; i++) {
          const rx = 123 + (i / (rafterCount - 1)) * 134;
          dummy.position.set(rx, 8.05, 54);
          dummy.rotation.set(0, 0, 0);
          dummy.updateMatrix();
          rafters.setMatrixAt(i, dummy.matrix);
        }
        rafters.instanceMatrix.needsUpdate = true;
        fb.add(rafters);

        const colGeo = trackGeo(new THREE.BoxGeometry(0.6, 8.2, 0.6));
        const colPositions = [];
        for (let cx = 123; cx <= 257; cx += 13.4) {
          colPositions.push([cx, 45.3], [cx, 62.7]);
        }
        const cols = new THREE.InstancedMesh(colGeo, woodEaveMat, colPositions.length);
        colPositions.forEach(([cx, cz], idx) => {
          dummy.position.set(cx, 4.1, cz);
          dummy.rotation.set(0, 0, 0);
          dummy.updateMatrix();
          cols.setMatrixAt(idx, dummy.matrix);
        });
        cols.instanceMatrix.needsUpdate = true;
        fb.add(cols);

        const finGeo = trackGeo(new THREE.BoxGeometry(0.3, 1.4, 0.55));
        const finCount = 96;
        const fins = new THREE.InstancedMesh(finGeo, woodEaveMat, finCount);
        let fi = 0;
        for (const fz of [21.3, 46.7, 61.3, 86.7]) {
          for (let i = 0; i < 24; i++) {
            const fx = 121 + (i / 23) * 138;
            dummy.position.set(fx, 11.4, fz);
            dummy.rotation.set(0, 0, 0);
            dummy.updateMatrix();
            fins.setMatrixAt(fi++, dummy.matrix);
          }
        }
        fins.instanceMatrix.needsUpdate = true;
        fb.add(fins);
      }
    }

    if (rooftopProps.length > 0) {
      const propGeo = trackGeo(new THREE.BoxGeometry(1, 1, 1));
      const propMat = trackMat(new THREE.MeshStandardMaterial({ color: '#7c848c', roughness: 0.78 }));
      const propInst = new THREE.InstancedMesh(propGeo, propMat, rooftopProps.length);
      const dummy = new THREE.Object3D();
      rooftopProps.forEach((rp, i) => {
        dummy.position.set(rp.x, rp.y, rp.z);
        dummy.scale.set(rp.sx, rp.sy, rp.sz);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        propInst.setMatrixAt(i, dummy.matrix);
      });
      propInst.instanceMatrix.needsUpdate = true;
      fb.add(propInst);
    }

    // Grandstand fallback
    {
      const g = FCU_GRANDSTAND;
      const back = g.x - g.depth / 2;
      const front = g.x + g.depth / 2;
      const tierD = g.depth / (g.tiers + 1);
      const standMat = trackMat(new THREE.MeshStandardMaterial({ color: '#c9c6be', roughness: 0.86 }));
      const seatMat = trackMat(new THREE.MeshStandardMaterial({ color: '#2b5f8f', roughness: 0.65 }));
      for (let k = 0; k < g.tiers; k++) {
        const tx0 = back;
        const tx1 = front - tierD * (k + 1);
        const top = g.tierRise * (k + 1);
        const tier = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(tx1 - tx0, top, g.length)), k % 2 === 0 ? standMat : seatMat);
        tier.position.set((tx0 + tx1) / 2, top / 2, g.z);
        tier.castShadow = true; tier.receiveShadow = true;
        fb.add(tier);
      }
      const wall = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.6, g.canopyY0, g.length)), standMat);
      wall.position.set(back + 0.3, g.canopyY0 / 2, g.z);
      wall.castShadow = true; wall.receiveShadow = true;
      fb.add(wall);
      const cx0 = back;
      const cx1 = front + g.canopyOverhang;
      const canopyMat = trackMat(new THREE.MeshStandardMaterial({ color: '#39556d', roughness: 0.5, metalness: 0.3 }));
      const canopy = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(cx1 - cx0, g.canopyY1 - g.canopyY0, g.length + 2)), canopyMat);
      canopy.position.set((cx0 + cx1) / 2, (g.canopyY0 + g.canopyY1) / 2, g.z);
      canopy.castShadow = true; canopy.receiveShadow = true;
      fb.add(canopy);
    }

    // Floodlight towers fallback
    const mastMat = trackMat(new THREE.MeshStandardMaterial({ color: '#9ca4ad', roughness: 0.45, metalness: 0.6 }));
    for (const f of FCU_FLOODLIGHTS) {
      const mast = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.28, 0.52, f.h, 10)), mastMat);
      mast.position.set(f.x, f.h / 2, f.z);
      mast.castShadow = true;
      fb.add(mast);
      const head = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(5.2, 3.2, 1.0)), darkSteelMat);
      head.position.set(f.x, f.h + 1.6, f.z);
      head.lookAt(FCU_TRACK.x, f.h + 1.6, FCU_TRACK.z);
      fb.add(head);
      const face = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(4.6, 2.5)), lampGlowMat);
      face.position.set(0, 0, 0.52);
      head.add(face);
    }

    // Pool deck fallback
    const poolDeck = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(FCU_POOL.w + 8, 0.14, FCU_POOL.d + 8)),
      trackMat(new THREE.MeshStandardMaterial({ color: '#d0d6db', roughness: 0.82 })),
    );
    poolDeck.position.set(FCU_POOL.x, 0.07, FCU_POOL.z);
    poolDeck.receiveShadow = true;
    fb.add(poolDeck);

    // Campus gates fallback
    const gatePillarMat = trackMat(new THREE.MeshStandardMaterial({ color: '#d9d3c7', roughness: 0.78 }));
    const gateAccentMat = trackMat(new THREE.MeshStandardMaterial({ color: '#7d2e33', roughness: 0.65 }));
    for (const gt of FCU_GATES) {
      const grp = new THREE.Group();
      grp.position.set(gt.x, 0, gt.z);
      grp.rotation.y = (gt.yawDeg * Math.PI) / 180;
      const off = gt.span / 2 + gt.pillar / 2;
      for (const side of [-1, 1]) {
        const p = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(gt.pillar, gt.h, gt.pillar)), gatePillarMat);
        p.position.set(side * off, gt.h / 2, 0);
        p.castShadow = true; p.receiveShadow = true;
        grp.add(p);
      }
      const beam = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(off * 2 + gt.pillar, gt.beamH, gt.pillar * 0.9)), gateAccentMat);
      beam.position.set(0, gt.h - gt.beamH / 2, 0);
      beam.castShadow = true; beam.receiveShadow = true;
      grp.add(beam);
      const signTex = trackTex(makeNameplateTexture(gt.zh, gt.en, '#c84b31'));
      const signMat = trackMat(new THREE.MeshBasicMaterial({ map: signTex }));
      const signGeo = trackGeo(new THREE.PlaneGeometry(Math.min(10, gt.span * 0.7), Math.min(2.5, gt.beamH * 1.15)));
      for (const faceZ of [1, -1]) {
        const sign = new THREE.Mesh(signGeo, signMat);
        sign.position.set(0, gt.h - gt.beamH / 2, faceZ * (gt.pillar * 0.45 + 0.06));
        if (faceZ < 0) sign.rotation.y = Math.PI;
        grp.add(sign);
      }
      fb.add(grp);
    }

    // Surrounding Xitun city blocks fallback
    if (FCU_CITY_BLOCKS.length > 0) {
      const dummy = new THREE.Object3D();
      const color = new THREE.Color();
      const citySideMat = trackMat(new THREE.MeshStandardMaterial({
        map: baseFacadeTex.city,
        roughness: 0.85,
        metalness: 0.04,
        color: '#ffffff',
      }));
      const blockGeo = trackGeo(new THREE.BoxGeometry(1, 1, 1));
      const cityInst = new THREE.InstancedMesh(blockGeo, [
        citySideMat, citySideMat, flatRoofMat, flatRoofMat, citySideMat, citySideMat,
      ], FCU_CITY_BLOCKS.length);
      cityInst.castShadow = false;
      cityInst.receiveShadow = true;

      const palette = [0xdcd7cd, 0xcfd4d8, 0xd8cec2, 0xc6cfd6, 0xe0dad0];
      FCU_CITY_BLOCKS.forEach((cb, i) => {
        dummy.position.set(cb.x, cb.h / 2, cb.z);
        dummy.scale.set(cb.w, cb.h, cb.d);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        cityInst.setMatrixAt(i, dummy.matrix);
        color.setHex(palette[Math.floor(cb.tint * palette.length) % palette.length]);
        cityInst.setColorAt(i, color);
      });
      cityInst.instanceMatrix.needsUpdate = true;
      if (cityInst.instanceColor) cityInst.instanceColor.needsUpdate = true;
      fb.add(cityInst);
    }

    return fb;
  }

  // -------------------------------------------------------------------------
  // GLB attach & quality sync
  // -------------------------------------------------------------------------
  const glbMountGroup = new THREE.Group();
  glbMountGroup.name = 'fcu-glb-mount';
  root.add(glbMountGroup);

  function syncLowDetailVisibility() {
    const showDetails = currentQuality !== 'low';
    for (let i = 0; i < lowHiddenGlbNodes.length; i++) {
      lowHiddenGlbNodes[i].visible = showDetails;
    }
  }

  function attachGlbTemplate(templateScene) {
    // Clone hierarchy only — shares cached geometries/materials/textures across map switches.
    const instance = templateScene.clone(true);
    lowHiddenGlbNodes = collectGlbLayerNodesAndConfigureShadows(instance);
    glbMountGroup.clear();
    glbMountGroup.add(instance);
    syncLowDetailVisibility();

    if (fallbackGroup) {
      fallbackGroup.visible = false;
      if (fallbackGroup.parent === root) {
        root.remove(fallbackGroup);
      }
    }

    loadState.loading = false;
    loadState.progress = 1;
    loadState.ready = true;
    loadState.error = null;
    loadState.source = 'glb';
    emitLoadState();
  }

  if (cachedGlbTemplate) {
    attachGlbTemplate(cachedGlbTemplate);
  } else {
    fallbackGroup = buildProceduralFallbackGroup();
    root.add(fallbackGroup);

    loadState.loading = true;
    loadState.progress = 0;
    loadState.ready = false;
    loadState.error = null;
    loadState.source = 'procedural';
    emitLoadState();

    const handleProgress = (progress) => {
      if (disposed || loadState.source === 'glb') return;
      loadState.progress = progress;
      emitLoadState();
    };

    loadFcuGlb(handleProgress)
      .then((templateScene) => {
        if (disposed) return;
        attachGlbTemplate(templateScene);
      })
      .catch((err) => {
        if (disposed) return;
        loadState.loading = false;
        loadState.progress = 0;
        loadState.ready = true;
        loadState.error = err && err.message ? err.message : 'Failed to load GLB';
        loadState.source = 'procedural';
        emitLoadState();
      });
  }

  function setActiveGate() {
    // Free-flight map: no active race gates.
  }

  function updateAmbient(elapsedSec) {
    const s = 1 + Math.sin(elapsedSec * 5.2) * 0.08;
    fountainPlume.scale.set(1, s, 1);
    fountainPlume.rotation.y = elapsedSec * 1.1;
  }

  function setLabelsVisible(visible) {
    labelsGroup.visible = Boolean(visible);
  }

  function getLoadState() {
    return { ...loadState };
  }

  function applyQuality(quality) {
    currentQuality = quality === 'low' || quality === 'medium' || quality === 'high' ? quality : 'high';
    if (currentQuality === 'low') {
      sunLight.castShadow = false;
      if (scene.fog) { scene.fog.near = 170; scene.fog.far = 620; }
      hillsGroup.visible = false;
    } else if (currentQuality === 'medium') {
      sunLight.castShadow = true;
      sunLight.shadow.camera.left = -105;
      sunLight.shadow.camera.right = 105;
      sunLight.shadow.camera.top = 105;
      sunLight.shadow.camera.bottom = -105;
      sunLight.shadow.camera.updateProjectionMatrix();
      if (currentShadowMapSize !== 1024) {
        currentShadowMapSize = 1024;
        sunLight.shadow.mapSize.set(1024, 1024);
        if (sunLight.shadow.map) { sunLight.shadow.map.dispose(); sunLight.shadow.map = null; }
      }
      if (scene.fog) { scene.fog.near = 220; scene.fog.far = 780; }
      hillsGroup.visible = true;
    } else {
      sunLight.castShadow = true;
      sunLight.shadow.camera.left = -130;
      sunLight.shadow.camera.right = 130;
      sunLight.shadow.camera.top = 130;
      sunLight.shadow.camera.bottom = -130;
      sunLight.shadow.camera.updateProjectionMatrix();
      if (currentShadowMapSize !== 2048) {
        currentShadowMapSize = 2048;
        sunLight.shadow.mapSize.set(2048, 2048);
        if (sunLight.shadow.map) { sunLight.shadow.map.dispose(); sunLight.shadow.map = null; }
      }
      if (scene.fog) { scene.fog.near = 260; scene.fog.far = 960; }
      hillsGroup.visible = true;
    }
    syncLowDetailVisibility();
  }

  function dispose() {
    disposed = true;
    if (envTexture && scene.environment === envTexture) {
      scene.environment = null;
    }
    // Detach cloned GLB scene without disposing cached shared geometries/materials/textures
    glbMountGroup.clear();
    lowHiddenGlbNodes = [];
    if (sunLight.shadow.map) {
      sunLight.shadow.map.dispose();
      sunLight.shadow.map = null;
    }
    if (root.parent) root.parent.remove(root);
    for (const d of disposables) {
      if (d && typeof d.dispose === 'function') d.dispose();
    }
  }

  return {
    root,
    sunLight,
    setActiveGate,
    updateAmbient,
    updateFocusPosition,
    setLabelsVisible,
    getLoadState,
    applyQuality,
    dispose,
  };
}
