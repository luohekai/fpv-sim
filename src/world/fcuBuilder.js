// 1:1 Three.js builder for 逢甲大學 Feng Chia University (Taichung).
// Loads the compressed Blender-authored GLB (`assets/models/fcu_campus.glb.gz`,
// falling back to `.glb`, or offline `globalThis.__FPV_INLINE_GLB_GZ__` /
// `__FPV_INLINE_GLB__`). Applies world-space procedural PBR shaders
// (`onBeforeCompile`, 0 KB image downloads), sculpted multi-lobe trees with
// banyan aerial roots and 3D palms, instanced grass tufts and shrubs, and
// balanced sunlit shadows. Persistent overlays remain synced to fcuCampusData.js.

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  FCU_BOUNDS,
  FCU_BUILDINGS,
  FCU_COURTS,
  FCU_FOUNTAIN,
  FCU_GARDENS,
  FCU_GATES,
  FCU_GRANDSTAND,
  FCU_PONDS,
  FCU_POOL,
  FCU_ROADS,
  FCU_SPAWN_POINTS,
  FCU_STREET_LAMPS,
  FCU_TRACK,
  FCU_TREES,
  distanceToRoad,
  getFcuBuildingParts,
  trackOvalDistance,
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

function normalizeForMerge(srcGeo) {
  const g = srcGeo.index ? srcGeo.toNonIndexed() : srcGeo.clone();
  if (!g.attributes.normal) g.computeVertexNormals();
  const count = g.attributes.position.count;
  if (!g.attributes.uv) {
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  }
  return g;
}

// ---------------------------------------------------------------------------
// Persistent crisp procedural canvas textures (overlays + signage + bark/shadow)
// ---------------------------------------------------------------------------
function makeBarkTexture() {
  const w = 64;
  const h = 128;
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');
  const rand = seededRand(4411);
  ctx.fillStyle = '#8b7560';
  ctx.fillRect(0, 0, w, h);
  for (let x = 0; x < w; x += 2) {
    const shade = rand();
    ctx.fillStyle = shade > 0.62 ? '#a48c74' : shade > 0.3 ? '#7c6753' : '#63503e';
    ctx.fillRect(x, 0, 2, h);
  }
  for (let i = 0; i < 120; i++) {
    ctx.fillStyle = rand() > 0.5 ? 'rgba(54,40,28,0.28)' : 'rgba(176,162,134,0.22)';
    ctx.fillRect(rand() * w, rand() * h, 1 + rand() * 3, 6 + rand() * 18);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 2);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeCanopyShadowTexture() {
  const s = 64;
  const c = makeCanvas(s, s);
  const ctx = c.getContext('2d');
  const grad = ctx.createRadialGradient(s / 2, s / 2, s * 0.08, s / 2, s / 2, s * 0.49);
  grad.addColorStop(0.0, 'rgba(18,32,22,0.68)');
  grad.addColorStop(0.55, 'rgba(20,34,24,0.44)');
  grad.addColorStop(0.82, 'rgba(22,36,26,0.16)');
  grad.addColorStop(1.0, 'rgba(22,36,26,0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, s, s);
  // Subtle dappled sunlit pinholes through foliage
  const rand = seededRand(7123);
  ctx.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 14; i++) {
    const a = rand() * Math.PI * 2;
    const r = rand() * s * 0.34;
    const rx = s / 2 + Math.cos(a) * r;
    const ry = s / 2 + Math.sin(a) * r;
    const rad = 2.0 + rand() * 3.5;
    const pg = ctx.createRadialGradient(rx, ry, 0, rx, ry, rad);
    pg.addColorStop(0, 'rgba(0,0,0,0.45)');
    pg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = pg;
    ctx.beginPath();
    ctx.arc(rx, ry, rad, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalCompositeOperation = 'source-over';
  return new THREE.CanvasTexture(c);
}

function makeTrackTexture() {
  const t = FCU_TRACK;
  const w = 1024;
  const h = Math.round(w * (t.lengthNS / t.widthEW));
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');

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

  stadiumPath(t.outerRadius);
  ctx.fillStyle = '#c45b42';
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = '#e8eaec';
  ctx.stroke();

  ctx.strokeStyle = 'rgba(248,250,252,0.9)';
  ctx.lineWidth = 2.6;
  for (let i = 1; i < t.lanes; i++) {
    stadiumPath(t.innerRadius + i * t.laneWidth);
    ctx.stroke();
  }

  stadiumPath(t.innerRadius);
  ctx.fillStyle = '#4e8340';
  ctx.fill();
  ctx.save();
  ctx.clip();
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
  const boxW = 32 * pxPerM;
  const boxH = 14 * pxPerM;
  ctx.strokeRect(cx - boxW / 2, cy - ph / 2, boxW, boxH);
  ctx.strokeRect(cx - boxW / 2, cy + ph / 2 - boxH, boxW, boxH);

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
  ctx.fillStyle = '#53606b';
  ctx.fillRect(0, 0, w, h);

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
  ctx.strokeStyle = 'rgba(255,255,255,0.16)';
  ctx.lineWidth = 1;
  for (let x = 0; x < w; x += 16) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); }
  for (let y = 0; y < h; y += 16) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }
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
        col += uWarmGlow * (exp(-abs(h) * 6.5) * pow(max(sunAmt, 0.0001), 2.2) * 0.35);
        col += uWarmGlow * pow(max(sunAmt, 0.0001), 30.0) * 0.45;
        col += vec3(1.0, 0.98, 0.92) * smoothstep(0.9986, 0.9997, sunAmt) * 1.4;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  return new THREE.Mesh(geo, mat);
}

// ---------------------------------------------------------------------------
// World-space procedural PBR shaders (0 KB image downloads)
// ---------------------------------------------------------------------------
const FCU_NOISE_GLSL = /* glsl */ `
varying vec3 vFcuWPos;
varying vec3 vFcuWNrm;
float fcuHash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float fcuNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(fcuHash21(i), fcuHash21(i + vec2(1.0, 0.0)), f.x),
    mix(fcuHash21(i + vec2(0.0, 1.0)), fcuHash21(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}
float fcuFbm(vec2 p) {
  float v = 0.5 * fcuNoise(p);
  v += 0.25 * fcuNoise(p * 2.03 + 11.7);
  v += 0.125 * fcuNoise(p * 4.07 + 23.1);
  return v;
}
`;

const FCU_WORLD_VERT_SNIPPET = /* glsl */ `
#include <worldpos_vertex>
vec4 fcuWp = vec4(transformed, 1.0);
vec3 fcuWn = objectNormal;
#ifdef USE_INSTANCING
  fcuWp = instanceMatrix * fcuWp;
  fcuWn = mat3(instanceMatrix) * fcuWn;
#endif
fcuWp = modelMatrix * fcuWp;
vFcuWPos = fcuWp.xyz;
vFcuWNrm = normalize(mat3(modelMatrix) * fcuWn + vec3(0.0, 1e-6, 0.0));
`;

function matchGlbShaderVariant(matName) {
  if (/^Mat_(Grass_Lawn|Grass_Park|Green_Roof)$/i.test(matName)) return 'grass';
  if (/^Mat_Glass_(Blue|Teal)$/i.test(matName)) return 'glass';
  if (/^Mat_Brick_Burgundy$/i.test(matName)) return 'brick';
  if (/^Mat_Tile_Sandstone$/i.test(matName)) return 'tile';
  if (/^Mat_Concrete_(Light|Mid)$/i.test(matName)) return 'concrete';
  if (/^Mat_City_/i.test(matName)) return 'city';
  if (/^Mat_Hinoki_Wood$/i.test(matName)) return 'wood';
  if (/^Mat_Asphalt$/i.test(matName)) return 'asphalt';
  if (/^Mat_Paving_(Stone|Warm)$/i.test(matName)) return 'paving';
  return null;
}

function getVariantFragmentBody(variant) {
  switch (variant) {
    case 'grass':
      return /* glsl */ `
        vec2 fcuGp = vFcuWPos.xz;
        float fcuGrassFade = 1.0 - smoothstep(42.0, 130.0, fcuCamD);
        float fcuM22 = fcuFbm(fcuGp / 22.0);
        float fcuM7 = fcuFbm(fcuGp / 7.0 + vec2(3.1, 7.4));
        float fcuDir = sin(dot(fcuGp, vec2(0.76, 0.65)) * 3.14159 + fcuNoise(fcuGp * 0.22) * 1.4) * 0.5 + 0.5;
        float fcuMicro = fcuNoise(fcuGp / 0.15);
        vec3 fcuTint = mix(vec3(0.84, 0.94, 0.80), vec3(1.13, 1.10, 0.88), clamp(fcuM22 * 0.65 + fcuM7 * 0.35, 0.0, 1.0));
        diffuseColor.rgb *= fcuTint * mix(1.0, 0.94 + 0.10 * fcuDir, fcuGrassFade) * mix(1.0, 0.92 + 0.16 * fcuMicro, fcuGrassFade);
        fcuRough = mix(0.82, 0.96, clamp(0.45 * fcuM7 + 0.55 * mix(0.5, fcuMicro, fcuGrassFade), 0.0, 1.0));
      `;
    case 'glass':
      return /* glsl */ `
        float fcuVert = 1.0 - step(0.70, abs(fcuN.y));
        float fcuFade = 1.0 - smoothstep(140.0, 320.0, fcuCamD);
        vec2 fcuUv = fcuWallUv / vec2(3.2, 3.6);
        vec2 fcuCid = floor(fcuUv);
        vec2 fcuF = fract(fcuUv);
        float fcuRoom = fcuHash21(fcuCid);
        float fcuSpandrel = max(1.0 - step(0.20, fcuF.y), step(0.93, fcuF.y));
        float fcuMullion = max(max(1.0 - step(0.036, fcuF.x), step(0.964, fcuF.x)), step(0.486, fcuF.x) * (1.0 - step(0.514, fcuF.x)));
        float fcuHasBlind = step(0.46, fcuHash21(fcuCid + vec2(19.3, 7.1)));
        float fcuBlind = fcuHasBlind * step(0.28 + 0.42 * fcuRoom, fcuF.y);
        float fcuSlat = 0.90 + 0.10 * sin(fcuF.y * 88.0);
        vec3 fcuPane = mix(vec3(0.52, 0.68, 0.80), vec3(1.16, 1.24, 1.32), fcuRoom * 0.72);
        fcuPane = mix(fcuPane, vec3(1.22, 1.18, 1.04) * fcuSlat, fcuBlind * 0.48);
        fcuPane = mix(fcuPane, vec3(0.86, 1.04, 1.22), smoothstep(0.2, 0.93, fcuF.y) * 0.24);
        fcuPane = mix(fcuPane, vec3(0.32, 0.40, 0.48), fcuMullion * 0.78);
        fcuPane = mix(fcuPane, vec3(0.28, 0.36, 0.44), fcuSpandrel * 0.82);
        diffuseColor.rgb *= mix(vec3(1.0), fcuPane, fcuVert * fcuFade);
        float fcuGlassR = mix(0.09, 0.14, fcuRoom);
        fcuGlassR = mix(fcuGlassR, 0.22, max(fcuSpandrel, fcuMullion));
        fcuRough = mix(0.14, fcuGlassR, fcuVert * fcuFade);
      `;
    case 'brick':
      return /* glsl */ `
        float fcuVert = 1.0 - step(0.70, abs(fcuN.y));
        float fcuFade = 1.0 - smoothstep(28.0, 88.0, fcuCamD);
        vec2 fcuBu = fcuWallUv / vec2(0.24, 0.08);
        float fcuRow = floor(fcuBu.y);
        fcuBu.x += mod(fcuRow, 2.0) * 0.5;
        vec2 fcuBid = floor(fcuBu);
        vec2 fcuBf = fract(fcuBu);
        float fcuMort = max(1.0 - smoothstep(0.0, 0.08, min(fcuBf.x, 1.0 - fcuBf.x)), 1.0 - smoothstep(0.0, 0.11, min(fcuBf.y, 1.0 - fcuBf.y)));
        float fcuBtone = mix(0.82, 1.18, fcuHash21(fcuBid));
        float fcuMacro = fcuFbm(fcuWallUv * 0.22);
        vec3 fcuBrk = diffuseColor.rgb * (0.90 + 0.18 * fcuMacro);
        vec3 fcuBrkDet = mix(fcuBrk * fcuBtone, vec3(0.29, 0.22, 0.20), fcuMort * 0.42);
        diffuseColor.rgb = mix(fcuBrk, fcuBrkDet, fcuVert * fcuFade);
        fcuRough = mix(0.82, 0.95, fcuMort * fcuVert * fcuFade);
      `;
    case 'tile':
      return /* glsl */ `
        float fcuVert = 1.0 - step(0.70, abs(fcuN.y));
        float fcuFade = 1.0 - smoothstep(50.0, 165.0, fcuCamD);
        vec2 fcuTu = fcuWallUv / vec2(0.30, 0.15);
        vec2 fcuTid = floor(fcuTu);
        vec2 fcuTf = fract(fcuTu);
        float fcuSeam = max(1.0 - smoothstep(0.0, 0.06, min(fcuTf.x, 1.0 - fcuTf.x)), 1.0 - smoothstep(0.0, 0.09, min(fcuTf.y, 1.0 - fcuTf.y)));
        float fcuTtone = mix(0.90, 1.10, fcuHash21(fcuTid));
        float fcuFlr = 1.0 - smoothstep(0.0, 0.035, fract(fcuWallUv.y / 3.6));
        float fcuGr = fcuFbm(fcuWallUv * 0.25);
        vec3 fcuBase = diffuseColor.rgb * (0.93 + 0.14 * fcuGr);
        vec3 fcuDet = fcuBase * fcuTtone * (1.0 - fcuSeam * 0.18);
        diffuseColor.rgb = mix(fcuBase, fcuDet, fcuVert * fcuFade);
        diffuseColor.rgb *= (1.0 - fcuFlr * 0.08 * fcuVert);
        fcuRough = mix(0.74, 0.89, clamp(fcuSeam * fcuFade * 0.7 + fcuGr * 0.35, 0.0, 1.0));
      `;
    case 'concrete':
      return /* glsl */ `
        float fcuVert = 1.0 - step(0.70, abs(fcuN.y));
        float fcuFade = 1.0 - smoothstep(95.0, 240.0, fcuCamD);
        vec2 fcuPu = (abs(fcuN.y) > 0.65 ? vFcuWPos.xz : fcuWallUv) / vec2(2.4, 3.6);
        vec2 fcuPid = floor(fcuPu);
        vec2 fcuPf = fract(fcuPu);
        float fcuSeam = max(1.0 - smoothstep(0.0, 0.022, min(fcuPf.x, 1.0 - fcuPf.x)), 1.0 - smoothstep(0.0, 0.018, min(fcuPf.y, 1.0 - fcuPf.y)));
        float fcuGrain = fcuFbm((abs(fcuN.y) > 0.65 ? vFcuWPos.xz : fcuWallUv) * 1.1);
        float fcuStreak = fcuNoise(vec2(fcuWallUv.x * 0.55, fcuWallUv.y * 0.09));
        float fcuGroundAo = mix(0.90, 1.0, smoothstep(0.0, 2.8, vFcuWPos.y));
        float fcuPtone = mix(0.94, 1.06, fcuHash21(fcuPid));
        diffuseColor.rgb *= fcuPtone * (0.91 + 0.14 * fcuGrain) * mix(1.0, 0.90 + 0.14 * fcuStreak, fcuVert) * mix(1.0, fcuGroundAo, fcuVert);
        diffuseColor.rgb *= (1.0 - fcuSeam * 0.22 * fcuFade);
        fcuRough = mix(0.80, 0.94, clamp(0.6 * fcuGrain + 0.4 * fcuSeam, 0.0, 1.0));
      `;
    case 'city':
      return /* glsl */ `
        float fcuVert = 1.0 - step(0.70, abs(fcuN.y));
        float fcuFade = 1.0 - smoothstep(220.0, 520.0, fcuCamD);
        vec2 fcuPu = fcuWallUv / vec2(2.4, 3.6);
        vec2 fcuPf = fract(fcuPu);
        float fcuPseam = max(1.0 - smoothstep(0.0, 0.025, min(fcuPf.x, 1.0 - fcuPf.x)), 1.0 - smoothstep(0.0, 0.022, min(fcuPf.y, 1.0 - fcuPf.y)));
        vec2 fcuWu = fcuWallUv / vec2(3.0, 3.6);
        vec2 fcuWid = floor(fcuWu);
        vec2 fcuWf = fract(fcuWu);
        float fcuInWin = step(0.18, fcuWf.x) * (1.0 - step(0.82, fcuWf.x)) * step(0.32, fcuWf.y) * (1.0 - step(0.80, fcuWf.y));
        float fcuWinLit = fcuHash21(fcuWid);
        float fcuGrain = fcuFbm((abs(fcuN.y) > 0.65 ? vFcuWPos.xz : fcuWallUv) * 0.35);
        vec3 fcuWinCol = mix(vec3(0.18, 0.25, 0.33), vec3(0.42, 0.54, 0.65), fcuWinLit);
        diffuseColor.rgb *= (0.90 + 0.16 * fcuGrain) * (1.0 - fcuPseam * 0.14 * fcuFade);
        diffuseColor.rgb = mix(diffuseColor.rgb, fcuWinCol, fcuInWin * fcuVert * fcuFade * 0.85);
        fcuRough = mix(0.84, 0.24, fcuInWin * fcuVert * fcuFade);
      `;
    case 'wood':
      return /* glsl */ `
        vec2 fcuWp2 = abs(fcuN.y) > 0.65 ? vFcuWPos.xz : fcuWallUv;
        float fcuFade = 1.0 - smoothstep(48.0, 155.0, fcuCamD);
        float fcuPlank = fcuWp2.y / 0.15;
        float fcuPid = floor(fcuPlank);
        float fcuPf = fract(fcuPlank);
        float fcuJoint = 1.0 - smoothstep(0.0, 0.09, min(fcuPf, 1.0 - fcuPf));
        float fcuGrain = fcuNoise(vec2(fcuWp2.x * 0.9, fcuWp2.y * 18.0));
        float fcuRing = sin(fcuWp2.y * 62.0 + fcuNoise(fcuWp2 * 2.1) * 5.0) * 0.5 + 0.5;
        float fcuPtone = mix(0.86, 1.15, fcuHash21(vec2(fcuPid, 3.7)));
        diffuseColor.rgb *= fcuPtone * (0.90 + 0.14 * fcuGrain) * (0.94 + 0.08 * fcuRing);
        diffuseColor.rgb *= (1.0 - fcuJoint * 0.28 * fcuFade);
        float fcuSoffit = smoothstep(-0.12, -0.75, fcuN.y);
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.24, 1.06, 0.80) + vec3(0.08, 0.045, 0.015), fcuSoffit * 0.65);
        fcuRough = mix(0.58, 0.76, clamp(0.5 * fcuGrain + 0.5 * fcuJoint * fcuFade, 0.0, 1.0));
      `;
    case 'asphalt':
      return /* glsl */ `
        vec2 fcuAp = vFcuWPos.xz;
        float fcuAgg = fcuNoise(fcuAp * 7.2);
        float fcuPatch = fcuFbm(fcuAp * 0.35);
        float fcuWear = fcuNoise(vec2(fcuAp.x * 1.1, fcuAp.y * 0.14));
        diffuseColor.rgb *= (0.87 + 0.20 * fcuPatch) * (0.92 + 0.16 * fcuAgg);
        fcuRough = mix(0.78, 0.95, clamp(0.52 * fcuAgg + 0.48 * fcuWear, 0.0, 1.0));
      `;
    case 'paving':
      return /* glsl */ `
        vec2 fcuSv = vFcuWPos.xz / 0.9;
        float fcuFade = 1.0 - smoothstep(55.0, 175.0, fcuCamD);
        vec2 fcuSid = floor(fcuSv);
        vec2 fcuSf = fract(fcuSv);
        float fcuJoint = max(1.0 - smoothstep(0.0, 0.032, min(fcuSf.x, 1.0 - fcuSf.x)), 1.0 - smoothstep(0.0, 0.032, min(fcuSf.y, 1.0 - fcuSf.y)));
        float fcuStone = mix(0.89, 1.11, fcuHash21(fcuSid));
        float fcuSpeck = fcuNoise(vFcuWPos.xz * 8.5);
        diffuseColor.rgb *= mix(1.0, fcuStone, fcuFade) * (0.93 + 0.12 * fcuSpeck);
        diffuseColor.rgb *= (1.0 - fcuJoint * 0.24 * fcuFade);
        fcuRough = mix(0.66, 0.86, clamp(0.65 * fcuSpeck + 0.35 * fcuHash21(fcuSid + 5.2), 0.0, 1.0));
        fcuRough = mix(fcuRough, 0.94, fcuJoint * fcuFade);
      `;
    default:
      return '';
  }
}

function patchWorldSpaceMaterial(mat, variant) {
  const body = getVariantFragmentBody(variant);
  if (!body) return;
  mat.customProgramCacheKey = () => `fcu-${variant}`;
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vFcuWPos;\nvarying vec3 vFcuWNrm;')
      .replace('#include <worldpos_vertex>', FCU_WORLD_VERT_SNIPPET);

    let frag = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FCU_NOISE_GLSL}`)
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec3 fcuN = normalize(vFcuWNrm + vec3(0.0, 1e-6, 0.0));
        vec2 fcuWallUv = abs(fcuN.x) > abs(fcuN.z) ? vFcuWPos.zy : vFcuWPos.xy;
        float fcuCamD = length(vFcuWPos - cameraPosition);
        float fcuRough = -1.0;
        ${body}`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        '#include <roughnessmap_fragment>\nif (fcuRough >= 0.0) roughnessFactor = fcuRough;',
      );

    if (variant === 'glass') {
      frag = frag.replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        float fcuNdv = clamp(dot(geometryNormal, geometryViewDir), 0.0, 1.0);
        float fcuFres = pow(max(1.0 - fcuNdv, 0.0001), 3.0);
        vec3 fcuSkyRef = mix(vec3(0.72, 0.84, 0.95), vec3(0.32, 0.58, 0.88), clamp(fcuN.y * 0.5 + 0.5, 0.0, 1.0));
        reflectedLight.indirectSpecular += fcuSkyRef * fcuFres * 0.52;`,
      );
    }
    shader.fragmentShader = frag;
  };
  mat.needsUpdate = true;
}

function patchFoliageMaterial(mat, timeUniform, sunDir, { swayAmp = 0.08, sssStrength = 0.44, key = 'fcu-foliage' } = {}) {
  mat.customProgramCacheKey = () => key;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = timeUniform;
    shader.uniforms.uSunDir = { value: sunDir.clone().normalize() };
    shader.uniforms.uSwayAmp = { value: swayAmp };
    shader.uniforms.uSssStrength = { value: sssStrength };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        uniform float uSwayAmp;
        varying vec3 vFcuWPos;
        varying float vFcuLocalY;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vFcuLocalY = clamp(position.y * 0.5 + 0.5, 0.0, 1.0);
        vec3 fcuInstPos = vec3(0.0);
        #ifdef USE_INSTANCING
          fcuInstPos = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
        #endif
        float fcuPhase = uTime * 1.45 + fcuInstPos.x * 0.13 + fcuInstPos.z * 0.11;
        float fcuWeight = max(position.y + 0.35, 0.0);
        transformed.x += sin(fcuPhase + position.y * 1.2) * uSwayAmp * fcuWeight;
        transformed.z += cos(fcuPhase * 0.85 + position.x * 0.9) * uSwayAmp * 0.72 * fcuWeight;`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vec4 fcuWp = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          fcuWp = instanceMatrix * fcuWp;
        #endif
        vFcuWPos = (modelMatrix * fcuWp).xyz;`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uSunDir;
        uniform float uSssStrength;
        varying vec3 vFcuWPos;
        varying float vFcuLocalY;
        float fcuLeafHash(vec2 p) {
          p = fract(p * vec2(127.1, 311.7));
          p += dot(p, p + 34.5);
          return fract(p.x * p.y);
        }
        float fcuLeafNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(fcuLeafHash(i), fcuLeafHash(i + vec2(1.0, 0.0)), f.x),
            mix(fcuLeafHash(i + vec2(0.0, 1.0)), fcuLeafHash(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float fcuStip = fcuLeafNoise(vFcuWPos.xz * 2.6 + vFcuWPos.y * 1.9);
        float fcuCluster = fcuLeafNoise(vFcuWPos.xz * 0.75 - vFcuWPos.y * 0.6);
        diffuseColor.rgb *= mix(0.84, 1.15, fcuStip * 0.55 + fcuCluster * 0.45);`,
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        vec3 fcuViewW = normalize(vFcuWPos - cameraPosition + vec3(0.0, 1e-6, 0.0));
        float fcuBack = pow(max(dot(fcuViewW, uSunDir), 0.0001), 2.8);
        float fcuSss = fcuBack * (0.30 + 0.70 * vFcuLocalY) * uSssStrength;
        reflectedLight.directDiffuse += vec3(0.46, 0.58, 0.14) * fcuSss;`,
      );
  };
  mat.needsUpdate = true;
}

function patchGrassTuftMaterial(mat, timeUniform) {
  mat.customProgramCacheKey = () => 'fcu-grass-tuft';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = timeUniform;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec3 fcuInstP = vec3(0.0);
        #ifdef USE_INSTANCING
          fcuInstP = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
        #endif
        float fcuBend = position.y * position.y;
        float fcuWave = sin(uTime * 1.9 + fcuInstP.x * 0.14 + fcuInstP.z * 0.11);
        float fcuGust = cos(uTime * 0.85 + fcuInstP.x * 0.06 - fcuInstP.z * 0.05) * 0.45;
        transformed.x += (fcuWave * 0.16 + fcuGust * 0.10) * fcuBend;
        transformed.z += fcuWave * 0.08 * fcuBend;`,
      );
  };
  mat.needsUpdate = true;
}

// ---------------------------------------------------------------------------
// Organic procedural foliage & trunk geometries (zero external files)
// ---------------------------------------------------------------------------
function buildBranchedTrunkGeometry() {
  const parts = [];

  // Smooth continuous flared buttress trunk profile (zero horizontal step seam)
  const profile = [
    new THREE.Vector2(1.42, 0.0),
    new THREE.Vector2(1.12, 0.08),
    new THREE.Vector2(0.86, 0.18),
    new THREE.Vector2(0.68, 0.34),
    new THREE.Vector2(0.58, 0.48),
    new THREE.Vector2(0.50, 0.56),
    new THREE.Vector2(0.32, 0.62),
  ];
  const trunkLathe = new THREE.LatheGeometry(profile, 9);
  trunkLathe.computeVertexNormals();
  parts.push(normalizeForMerge(trunkLathe));
  trunkLathe.dispose();

  // 4 spreading upper limbs emerging smoothly below the crotch into the 6-lobe canopy
  const limbs = [
    { ang: 0.25, tilt: 0.72, len: 0.56, rTop: 0.15, rBot: 0.28, y0: 0.44 },
    { ang: 1.88, tilt: 0.78, len: 0.52, rTop: 0.14, rBot: 0.26, y0: 0.46 },
    { ang: 3.35, tilt: 0.68, len: 0.58, rTop: 0.15, rBot: 0.27, y0: 0.43 },
    { ang: 4.95, tilt: 0.75, len: 0.50, rTop: 0.14, rBot: 0.25, y0: 0.48 },
  ];
  const mat = new THREE.Matrix4();
  const quat = new THREE.Quaternion();
  const euler = new THREE.Euler();
  for (const lb of limbs) {
    const lg = new THREE.CylinderGeometry(lb.rTop, lb.rBot, lb.len, 7, 1);
    lg.translate(0, lb.len / 2, 0);
    euler.set(lb.tilt, lb.ang, 0, 'YXZ');
    quat.setFromEuler(euler);
    mat.makeRotationFromQuaternion(quat);
    mat.setPosition(Math.sin(lb.ang) * 0.08, lb.y0, Math.cos(lb.ang) * 0.08);
    lg.applyMatrix4(mat);
    parts.push(normalizeForMerge(lg));
    lg.dispose();
  }

  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  return merged;
}

function buildMultiLobeCanopyGeometry(lobes) {
  const parts = [];
  for (let li = 0; li < lobes.length; li++) {
    const lb = lobes[li];
    // Weld shared vertices FIRST so displacement is 100% watertight and normals are smooth!
    const raw = new THREE.IcosahedronGeometry(lb.r, 1);
    raw.deleteAttribute('normal');
    raw.deleteAttribute('uv');
    const g = mergeVertices(raw, 1e-4);
    raw.dispose();
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i);
      let y = pos.getY(i);
      let z = pos.getZ(i);
      const n = Math.sin(x * 4.7 + li * 1.9) * Math.cos(y * 4.3 + li * 0.7) * Math.sin(z * 5.1 + li * 2.3);
      const scale = 1.0 + n * 0.14;
      x = x * scale * (lb.sx || 1) + lb.x;
      y = y * scale * (lb.sy || 1) + lb.y;
      z = z * scale * (lb.sz || 1) + lb.z;
      pos.setXYZ(i, x, y, z);
    }
    g.computeVertexNormals();
    const nonIdx = g.toNonIndexed();
    g.dispose();
    if (!nonIdx.attributes.uv) {
      nonIdx.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(nonIdx.attributes.position.count * 2), 2));
    }
    parts.push(nonIdx);
  }
  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();

  // Bake inner/lower-crown self-shadowing AO vertex colors
  const pos = merged.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const h = Math.max(0, Math.min(1, (y + 0.78) / 1.72));
    const dist = Math.max(0, Math.min(1, Math.hypot(x, y * 0.9, z) / 1.05));
    const ao = 0.48 + 0.56 * (0.64 * h + 0.36 * dist);
    colors[i * 3] = Math.min(1.12, ao * (0.93 + 0.14 * h));
    colors[i * 3 + 1] = Math.min(1.14, ao * (0.98 + 0.08 * h));
    colors[i * 3 + 2] = Math.min(1.06, ao * (1.03 - 0.12 * h));
  }
  merged.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return merged;
}

function buildCloudCanopyGeometry() {
  return buildMultiLobeCanopyGeometry([
    { x: 0.00, y: 0.32, z: 0.00, r: 0.66, sx: 1.08, sy: 0.92, sz: 1.04 },
    { x: 0.48, y: -0.02, z: 0.14, r: 0.56, sx: 1.05, sy: 0.86, sz: 1.0 },
    { x: -0.46, y: 0.02, z: 0.20, r: 0.54, sx: 1.02, sy: 0.88, sz: 1.0 },
    { x: 0.12, y: -0.08, z: -0.48, r: 0.55, sx: 1.04, sy: 0.84, sz: 1.0 },
    { x: -0.32, y: -0.10, z: -0.38, r: 0.50, sx: 1.0, sy: 0.82, sz: 1.02 },
    { x: 0.22, y: -0.14, z: 0.46, r: 0.50, sx: 1.05, sy: 0.80, sz: 0.98 },
  ]);
}

function buildShrubClusterGeometry() {
  return buildMultiLobeCanopyGeometry([
    { x: 0.00, y: 0.42, z: 0.00, r: 0.54, sx: 1.25, sy: 0.84, sz: 1.05 },
    { x: 0.46, y: 0.30, z: 0.12, r: 0.40, sx: 1.15, sy: 0.78, sz: 0.98 },
    { x: -0.44, y: 0.32, z: -0.08, r: 0.42, sx: 1.18, sy: 0.80, sz: 1.02 },
    { x: 0.04, y: 0.28, z: -0.34, r: 0.38, sx: 1.12, sy: 0.76, sz: 1.00 },
  ]);
}

const PALM_LEAN_X = 0.14; // Apex shifts +PALM_LEAN_X * trunkH in local +X before rotation

function buildPalmTrunkGeometry() {
  const segs = 10;
  const parts = [];
  for (let i = 0; i < segs; i++) {
    const t0 = i / segs;
    const t1 = (i + 1) / segs;
    const tm = (t0 + t1) * 0.5;
    const rBot = (1.35 * Math.pow(1 - t0, 2) + 0.72 * t0) * 1.08;
    const rTop = (1.35 * Math.pow(1 - t1, 2) + 0.72 * t1) * 0.94;
    const x0 = PALM_LEAN_X * t0 * t0;
    const x1 = PALM_LEAN_X * t1 * t1;
    const seg = new THREE.CylinderGeometry(rTop, rBot, (t1 - t0) * 1.06, 7, 1);
    const dx = x1 - x0;
    const dy = t1 - t0;
    seg.rotateZ(-Math.atan2(dx, dy));
    seg.translate((x0 + x1) * 0.5, tm, 0);
    parts.push(normalizeForMerge(seg));
    seg.dispose();
  }
  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  return merged;
}

function buildPalmFrondGeometry() {
  // Arching V-folded pinnate frond from z=0 (crown apex) to z=1 (drooping tip)
  const segs = 6;
  const positions = [];
  const uvs = [];
  const colors = [];

  function spine(t) {
    const z = t;
    const y = Math.sin(t * Math.PI * 0.78) * 0.30 - t * t * 0.48;
    const halfW = Math.max(0.016, Math.sin(Math.pow(t, 0.72) * Math.PI) * 0.26);
    const droop = halfW * 0.34;
    return { z, y, halfW, droop };
  }

  function pushTri(a, b, c, tA, tB, tC) {
    positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    uvs.push(0, tA, 1, tB, 0.5, tC);
    for (const tv of [tA, tB, tC]) {
      const shade = 0.54 + 0.52 * tv;
      colors.push(shade * 0.94, shade * 1.04, shade * 0.84);
    }
  }

  for (let i = 0; i < segs; i++) {
    const t0 = i / segs;
    const t1 = (i + 1) / segs;
    const s0 = spine(t0);
    const s1 = spine(t1);
    const c0 = [0, s0.y, s0.z];
    const c1 = [0, s1.y, s1.z];
    const l0 = [-s0.halfW, s0.y - s0.droop, s0.z];
    const l1 = [-s1.halfW, s1.y - s1.droop, s1.z];
    const r0 = [s0.halfW, s0.y - s0.droop, s0.z];
    const r1 = [s1.halfW, s1.y - s1.droop, s1.z];
    // Left wing (2 tris)
    pushTri(c0, l0, l1, t0, t0, t1);
    pushTri(c0, l1, c1, t0, t1, t1);
    // Right wing (2 tris)
    pushTri(c0, r1, r0, t0, t1, t0);
    pushTri(c0, c1, r1, t0, t1, t1);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

function buildGrassTuftGeometry() {
  // Two crossed tapered curved grass blades (4 tris per blade = 8 tris per tuft)
  const positions = [];
  const normals = [];
  const uvs = [];
  const colors = [];

  const cRoot = new THREE.Color('#2d4e21');
  const cMid = new THREE.Color('#5f943c');
  const cTip = new THREE.Color('#9fc45b');
  const tmpN = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);

  function addBlade(yaw, lean) {
    const ca = Math.cos(yaw);
    const sa = Math.sin(yaw);
    const rot = (lx, ly, lz) => [lx * ca + lz * sa, ly, -lx * sa + lz * ca];

    const h1 = 0.52;
    const h2 = 1.00;
    const w0 = 0.14;
    const w1 = 0.085;
    const w2 = 0.015;
    const z1 = lean * 0.12;
    const z2 = lean * 0.34;

    const p0L = rot(-w0, 0.0, 0.0);
    const p0R = rot(w0, 0.0, 0.0);
    const p1L = rot(-w1, h1, z1);
    const p1R = rot(w1, h1, z1);
    const p2L = rot(-w2, h2, z2);
    const p2R = rot(w2, h2, z2);

    // Upward-blended blade normal so grass shades seamlessly with sunlit lawn
    tmpN.set(-sa, 0.35, -ca).normalize().lerp(up, 0.72).normalize();
    const nx = tmpN.x; const ny = tmpN.y; const nz = tmpN.z;

    const pushV = (p, u, v, col) => {
      positions.push(p[0], p[1], p[2]);
      normals.push(nx, ny, nz);
      uvs.push(u, v);
      colors.push(col.r, col.g, col.b);
    };

    // Lower quad (2 tris)
    pushV(p0L, 0, 0, cRoot); pushV(p0R, 1, 0, cRoot); pushV(p1R, 1, 0.52, cMid);
    pushV(p0L, 0, 0, cRoot); pushV(p1R, 1, 0.52, cMid); pushV(p1L, 0, 0.52, cMid);
    // Upper tapered quad (2 tris)
    pushV(p1L, 0, 0.52, cMid); pushV(p1R, 1, 0.52, cMid); pushV(p2R, 0.8, 1, cTip);
    pushV(p1L, 0, 0.52, cMid); pushV(p2R, 0.8, 1, cTip); pushV(p2L, 0.2, 1, cTip);
  }

  addBlade(0.0, 1.0);
  addBlade(Math.PI * 0.5, -0.9);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return geo;
}

// ---------------------------------------------------------------------------
// Campus lawn & shrub exclusion checks (clear of roads/courts/buildings/spawns)
// ---------------------------------------------------------------------------
const CAMPUS_PARTS = FCU_BUILDINGS.flatMap((b) => getFcuBuildingParts(b).map((p) => ({ ...p, id: b.id })));

function nearRect(x, z, cx, cz, w, d, margin) {
  return Math.abs(x - cx) < w / 2 + margin && Math.abs(z - cz) < d / 2 + margin;
}

function isLawnClear(x, z, margin, { allowFountainOuter = false, spawnClear = 5.5 } = {}) {
  if (Math.abs(x) > FCU_BOUNDS.halfX - 6 || Math.abs(z) > FCU_BOUNDS.halfZ - 6) return false;
  for (let i = 0; i < CAMPUS_PARTS.length; i++) {
    const p = CAMPUS_PARTS[i];
    if (nearRect(x, z, p.x, p.z, p.w, p.d, margin)) return false;
  }
  // Keep 共善樓 breezeway & plaza completely clear
  if (x > 116 - margin && x < 264 + margin && z > 42 - margin && z < 66 + margin) return false;
  for (let i = 0; i < FCU_ROADS.length; i++) {
    const r = FCU_ROADS[i];
    if (distanceToRoad(x, z, r) < r.width / 2 + margin) return false;
  }
  // Central Park promenade
  if (Math.abs(x - 324) < 2.6 + margin) return false;
  if (trackOvalDistance(x, z) < margin + 1.5) return false;
  const c = FCU_COURTS;
  if (nearRect(x, z, (c.x0 + c.x1) / 2, (c.z0 + c.z1) / 2, c.x1 - c.x0, c.z1 - c.z0, margin + 1.0)) return false;
  const pl = FCU_POOL;
  if (nearRect(x, z, pl.x, pl.z, pl.w + 8.5, pl.d + 8.5, margin)) return false;
  const g = FCU_GRANDSTAND;
  if (nearRect(x, z, g.x, g.z, g.depth + 4, g.length + 2, margin)) return false;
  const fDist = Math.hypot(x - FCU_FOUNTAIN.x, z - FCU_FOUNTAIN.z);
  if (fDist < (allowFountainOuter ? 16.0 : FCU_FOUNTAIN.plazaR - 1.5) + margin) return false;
  for (let i = 0; i < FCU_PONDS.length; i++) {
    const p = FCU_PONDS[i];
    if (Math.hypot((x - p.x) / (p.rx + margin + 1.2), (z - p.z) / (p.rz + margin + 1.2)) < 1) return false;
  }
  for (let i = 0; i < FCU_GATES.length; i++) {
    const gt = FCU_GATES[i];
    if (Math.hypot(x - gt.x, z - gt.z) < gt.span * 0.65 + margin) return false;
  }
  for (let i = 0; i < FCU_SPAWN_POINTS.length; i++) {
    const s = FCU_SPAWN_POINTS[i];
    if (Math.hypot(x - s.position[0], z - s.position[2]) < spawnClear) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Module-level caches (shared across map switches; never disposed on unmount)
// ---------------------------------------------------------------------------
const FCU_GLB_URL = './assets/models/fcu_campus.glb';
const FCU_GLB_GZ_URL = './assets/models/fcu_campus.glb.gz';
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

function isGzipBytes(bytes) {
  return bytes && bytes.byteLength >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

async function decompressGzipBuffer(buf) {
  if (typeof globalThis.DecompressionStream !== 'function') {
    throw new Error('DecompressionStream unavailable');
  }
  const stream = new Blob([buf]).stream().pipeThrough(new globalThis.DecompressionStream('gzip'));
  return await new Response(stream).arrayBuffer();
}

function enhanceGlbMaterials(rootObj) {
  const seen = new Set();
  rootObj.traverse((obj) => {
    if (!obj.isMesh || !obj.material) return;
    const hasVertexColor = Boolean(obj.geometry && obj.geometry.attributes && obj.geometry.attributes.color);
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of mats) {
      if (!mat) continue;
      // Preserve baked vertex AO (COLOR_0) exported on quantized GLBs
      if (hasVertexColor && !mat.vertexColors) {
        mat.vertexColors = true;
      }
      if (seen.has(mat)) continue;
      seen.add(mat);
      if (!mat.isMeshStandardMaterial && !mat.isMeshPhysicalMaterial) continue;
      const name = String(mat.name || '');
      const variant = matchGlbShaderVariant(name);

      if (variant === 'glass') {
        mat.roughness = 0.14;
        mat.metalness = Math.max(mat.metalness || 0, 0.35);
        mat.envMapIntensity = 1.55;
      } else if (/water|pool/i.test(name)) {
        mat.roughness = Math.min(mat.roughness ?? 0.12, 0.10);
        mat.envMapIntensity = 1.65;
      } else if (/metal/i.test(name) || mat.metalness >= 0.45) {
        mat.envMapIntensity = Math.max(Number.isFinite(mat.envMapIntensity) ? mat.envMapIntensity : 1, 1.25);
      } else if (variant === 'wood') {
        mat.envMapIntensity = 0.78;
      } else {
        mat.envMapIntensity = Math.min(Number.isFinite(mat.envMapIntensity) ? mat.envMapIntensity : 1, 0.70);
      }

      if (variant) {
        patchWorldSpaceMaterial(mat, variant);
      } else {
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
  let rawBuffer;
  if (res.body && typeof res.body.getReader === 'function' && Number.isFinite(totalHeader) && totalHeader > 0) {
    const reader = res.body.getReader();
    const chunks = [];
    let received = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      received += value.byteLength;
      emitGlbProgress(Math.min(0.82, (received / totalHeader) * 0.82));
    }
    const merged = new Uint8Array(received);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    rawBuffer = merged.buffer;
  } else {
    rawBuffer = await res.arrayBuffer();
    emitGlbProgress(0.82);
  }
  const bytes = new Uint8Array(rawBuffer);
  if (isGzipBytes(bytes)) {
    return await decompressGzipBuffer(rawBuffer);
  }
  return rawBuffer;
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
      if (typeof globalThis.__FPV_INLINE_GLB_GZ__ === 'string' && globalThis.__FPV_INLINE_GLB_GZ__.length > 0) {
        emitGlbProgress(0.22);
        const gzBuf = decodeBase64ToArrayBuffer(globalThis.__FPV_INLINE_GLB_GZ__);
        emitGlbProgress(0.48);
        buffer = await decompressGzipBuffer(gzBuf);
        emitGlbProgress(0.75);
      } else if (typeof globalThis.__FPV_INLINE_GLB__ === 'string' && globalThis.__FPV_INLINE_GLB__.length > 0) {
        emitGlbProgress(0.25);
        buffer = decodeBase64ToArrayBuffer(globalThis.__FPV_INLINE_GLB__);
        emitGlbProgress(0.65);
      } else {
        emitGlbProgress(0.08);
        if (typeof globalThis.DecompressionStream === 'function') {
          try {
            buffer = await fetchGlbArrayBuffer(FCU_GLB_GZ_URL);
          } catch {
            buffer = await fetchGlbArrayBuffer(FCU_GLB_URL);
          }
        } else {
          buffer = await fetchGlbArrayBuffer(FCU_GLB_URL);
        }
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
          col += uWarmGlow * pow(max(sunAmt, 0.0001), 16.0) * 0.55;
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
  const sharedTimeUniform = { value: 0 };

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

  // Balanced lighting for sunlit 3D contrast
  const hemiLight = new THREE.HemisphereLight('#b8dcff', '#788267', 0.88);
  root.add(hemiLight);

  const sunLight = new THREE.DirectionalLight('#fff3d8', 2.85);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.camera.near = 60;
  sunLight.shadow.camera.far = 520;
  sunLight.shadow.camera.left = -96;
  sunLight.shadow.camera.right = 96;
  sunLight.shadow.camera.top = 96;
  sunLight.shadow.camera.bottom = -96;
  sunLight.shadow.bias = -0.00035;
  sunLight.shadow.normalBias = 0.035;
  root.add(sunLight);
  root.add(sunLight.target);

  // Opposite-azimuth cool sky fill
  const fillLight = new THREE.DirectionalLight('#9bc2ea', 0.30);
  fillLight.castShadow = false;
  fillLight.position.set(-sunDir.x * 220, 140, -sunDir.z * 220);
  root.add(fillLight);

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

  // -------------------------------------------------------------------------
  // Persistent procedural overlays
  // -------------------------------------------------------------------------
  const overlaysGroup = new THREE.Group();
  overlaysGroup.name = 'fcu-overlays';
  root.add(overlaysGroup);

  const darkSteelMat = trackMat(new THREE.MeshStandardMaterial({ color: '#2f3842', roughness: 0.5, metalness: 0.58 }));
  const lampGlowMat = trackMat(new THREE.MeshStandardMaterial({ color: '#f8fafc', emissive: '#fff4cf', emissiveIntensity: 0.65, roughness: 0.25 }));

  // 400 m Track & Field markings decal
  const trackPlane = new THREE.Mesh(
    trackGeo(new THREE.PlaneGeometry(FCU_TRACK.widthEW, FCU_TRACK.lengthNS)),
    trackMat(new THREE.MeshStandardMaterial({
      map: trackTex(makeTrackTexture()),
      roughness: 0.85,
      metalness: 0,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    })),
  );
  trackPlane.rotation.x = -Math.PI / 2;
  trackPlane.position.set(FCU_TRACK.x, 0.06, FCU_TRACK.z);
  trackPlane.receiveShadow = true;
  overlaysGroup.add(trackPlane);

  // Courts complex (tennis / basketball / volleyball)
  const courtsMesh = new THREE.Mesh(
    trackGeo(new THREE.PlaneGeometry(FCU_COURTS.x1 - FCU_COURTS.x0, FCU_COURTS.z1 - FCU_COURTS.z0)),
    trackMat(new THREE.MeshStandardMaterial({
      map: trackTex(makeCourtsTexture()),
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
      roughness: 0.14,
      metalness: 0.22,
      envMapIntensity: 1.4,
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
  const fountainPlume = new THREE.Mesh(
    trackGeo(new THREE.ConeGeometry(1.1, 3.2, 12)),
    trackMat(new THREE.MeshStandardMaterial({ color: '#e6f6ff', transparent: true, opacity: 0.68, roughness: 0.18 })),
  );
  fountainPlume.position.set(FCU_FOUNTAIN.x, FCU_FOUNTAIN.columnH + 1.5, FCU_FOUNTAIN.z);
  overlaysGroup.add(fountainPlume);

  // Bilingual floating building nameplates (toggleable)
  const labelsGroup = new THREE.Group();
  labelsGroup.name = 'fcu-building-labels';
  labelsGroup.visible = Boolean(labelsVisible);
  for (const b of FCU_BUILDINGS) {
    if (!b.label) continue;
    const accent = b.id === 'virtuosi' ? '#b87d3c' : b.style === 'brick' ? '#9e363c' : b.landmark ? '#2563eb' : '#d98a2b';
    const scale = b.landmark ? 1.3 : 1.0;
    const y = b.h + (b.roof === 'vault' ? 7.2 : b.id === 'virtuosi' ? 3.8 : 2.8);
    const sprite = new THREE.Sprite(trackMat(new THREE.SpriteMaterial({
      map: trackTex(makeNameplateTexture(b.zh, b.en, accent)),
      transparent: true,
      depthTest: true,
      depthWrite: false,
    })));
    sprite.position.set(b.x, y + 1.8, b.z);
    sprite.scale.set(16 * scale, 4 * scale, 1);
    labelsGroup.add(sprite);
  }
  {
    const g = FCU_GRANDSTAND;
    const sprite = new THREE.Sprite(trackMat(new THREE.SpriteMaterial({
      map: trackTex(makeNameplateTexture(g.zh, g.en, '#2b5f8f')),
      transparent: true,
      depthTest: true,
      depthWrite: false,
    })));
    sprite.position.set(g.x, g.canopyY1 + 4.2, g.z);
    sprite.scale.set(14.4, 3.6, 1);
    labelsGroup.add(sprite);
  }
  overlaysGroup.add(labelsGroup);

  // -------------------------------------------------------------------------
  // Upgraded Trees: branched trunks, banyan aerial roots, 6-lobe cloud
  // canopies, true 3D palms with 10 arching fronds, dappled contact shadows
  // -------------------------------------------------------------------------
  {
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    const rand = seededRand(909);

    const banyans = [];
    const broadTrees = [];
    const palms = [];
    for (const t of FCU_TREES) {
      if (t.kind === 'palm') palms.push(t);
      else {
        broadTrees.push(t);
        if (t.kind === 'banyan') banyans.push(t);
      }
    }

    const barkTex = trackTex(makeBarkTexture());
    const trunkMat = trackMat(new THREE.MeshStandardMaterial({ map: barkTex, color: '#e6d8c8', roughness: 0.94, metalness: 0 }));
    const aerialRootMat = trackMat(new THREE.MeshStandardMaterial({ color: '#917d68', roughness: 0.96, metalness: 0 }));

    const canopyMat = trackMat(new THREE.MeshStandardMaterial({ color: '#ffffff', vertexColors: true, roughness: 0.84, metalness: 0 }));
    patchFoliageMaterial(canopyMat, sharedTimeUniform, sunDir, { swayAmp: 0.055, sssStrength: 0.44, key: 'fcu-foliage-canopy' });

    const frondMat = trackMat(new THREE.MeshStandardMaterial({ color: '#ffffff', vertexColors: true, roughness: 0.78, metalness: 0, side: THREE.DoubleSide }));
    patchFoliageMaterial(frondMat, sharedTimeUniform, sunDir, { swayAmp: 0.14, sssStrength: 0.56, key: 'fcu-foliage-frond' });

    // 1. Shade & Banyan branched trunks (1 InstancedMesh)
    if (broadTrees.length > 0) {
      const bTrunkGeo = trackGeo(buildBranchedTrunkGeometry());
      const bTrunkInst = new THREE.InstancedMesh(bTrunkGeo, trunkMat, broadTrees.length);
      bTrunkInst.castShadow = true;
      bTrunkInst.receiveShadow = true;

      const cloudGeo = trackGeo(buildCloudCanopyGeometry());
      const crownInst = new THREE.InstancedMesh(cloudGeo, canopyMat, broadTrees.length);
      crownInst.castShadow = true;
      crownInst.receiveShadow = true;

      broadTrees.forEach((t, i) => {
        const trunkYaw = rand() * Math.PI * 2;
        const visH = Math.max(t.trunkH * 1.15, t.canopyY * 0.94);
        dummy.position.set(t.x, 0, t.z);
        dummy.scale.set(t.trunkR, visH, t.trunkR);
        dummy.rotation.set(0, trunkYaw, 0);
        dummy.updateMatrix();
        bTrunkInst.setMatrixAt(i, dummy.matrix);

        dummy.position.set(t.x, t.canopyY, t.z);
        dummy.scale.set(t.canopyR, t.canopyR * t.canopySquash, t.canopyR);
        dummy.rotation.set((rand() - 0.5) * 0.16, rand() * Math.PI * 2, (rand() - 0.5) * 0.16);
        dummy.updateMatrix();
        crownInst.setMatrixAt(i, dummy.matrix);

        if (t.kind === 'banyan') {
          color.setHex(rand() > 0.5 ? 0x457c3a : 0x3b6e32);
        } else {
          const p = rand();
          color.setHex(p > 0.66 ? 0x629947 : p > 0.33 ? 0x51883f : 0x73a54c);
        }
        crownInst.setColorAt(i, color);
      });
      bTrunkInst.instanceMatrix.needsUpdate = true;
      crownInst.instanceMatrix.needsUpdate = true;
      if (crownInst.instanceColor) crownInst.instanceColor.needsUpdate = true;
      overlaysGroup.add(bTrunkInst);
      overlaysGroup.add(crownInst);
    }

    // 2. Banyan aerial roots along 榕榕大道 (1 InstancedMesh, clear of road z=75±6.0)
    if (banyans.length > 0) {
      const rootMatrices = [];
      for (const t of banyans) {
        const roadSide = t.z < 75 ? -1 : 1; // Away from central driving lane
        const count = 7;
        for (let k = 0; k < count; k++) {
          const rDist = 0.85 + rand() * 1.95;
          // Angle oriented away from road centerline or close alongside trunk
          const baseAng = roadSide > 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
          const ang = baseAng + (rand() - 0.5) * Math.PI * 1.15;
          let rx = t.x + Math.cos(ang) * rDist;
          let rz = t.z + Math.sin(ang) * rDist;
          // Strictly keep central lane (z = 68.6..81.4) clear
          if (Math.abs(rz - 75) < 6.5) {
            rz = 75 + roadSide * (6.6 + rand() * 1.4);
          }
          const topY = t.canopyY - t.canopyR * t.canopySquash * 0.08;
          const grounded = k < 3;
          const botY = grounded ? 0.0 : 2.3 + rand() * 2.4;
          const h = Math.max(1.2, topY - botY);
          const rad = grounded ? 0.036 + rand() * 0.032 : 0.018 + rand() * 0.015;
          dummy.position.set(rx, botY + h * 0.5, rz);
          dummy.scale.set(rad, h, rad);
          dummy.rotation.set((rand() - 0.5) * 0.025, 0, (rand() - 0.5) * 0.025);
          dummy.updateMatrix();
          rootMatrices.push(dummy.matrix.clone());
        }
      }
      const rootGeo = trackGeo(new THREE.CylinderGeometry(1.0, 0.55, 1, 5));
      const rootInst = new THREE.InstancedMesh(rootGeo, aerialRootMat, rootMatrices.length);
      rootInst.castShadow = false;
      rootInst.receiveShadow = true;
      for (let i = 0; i < rootMatrices.length; i++) rootInst.setMatrixAt(i, rootMatrices[i]);
      rootInst.instanceMatrix.needsUpdate = true;
      overlaysGroup.add(rootInst);
    }

    // 3. True 3D Tropical Palm Trees: curved ringed trunk + 10 arching pinnate fronds
    if (palms.length > 0) {
      const pTrunkGeo = trackGeo(buildPalmTrunkGeometry());
      const pTrunkInst = new THREE.InstancedMesh(pTrunkGeo, trunkMat, palms.length);
      pTrunkInst.castShadow = true;
      pTrunkInst.receiveShadow = true;

      const frondGeo = trackGeo(buildPalmFrondGeometry());
      const frondsPerPalm = 10;
      const frondInst = new THREE.InstancedMesh(frondGeo, frondMat, palms.length * frondsPerPalm);
      frondInst.castShadow = true;
      frondInst.receiveShadow = true;

      let fi = 0;
      palms.forEach((t, i) => {
        const yaw = rand() * Math.PI * 2;
        const pH = t.canopyY - 0.1;
        const rBase = Math.max(0.24, t.trunkR * 1.12);
        dummy.position.set(t.x, 0, t.z);
        dummy.scale.set(rBase, pH, rBase);
        dummy.rotation.set(0, yaw, 0);
        dummy.updateMatrix();
        pTrunkInst.setMatrixAt(i, dummy.matrix);

        // Exact curved apex position matching PALM_LEAN_X * t^2
        const leanWorld = PALM_LEAN_X * rBase;
        const apexX = t.x + Math.cos(yaw) * leanWorld;
        const apexZ = t.z - Math.sin(yaw) * leanWorld;
        const apexY = pH;

        for (let k = 0; k < frondsPerPalm; k++) {
          const upperTier = k < 4;
          const fYaw = yaw + (k / (upperTier ? 4 : 6)) * Math.PI * 2 + (upperTier ? 0.35 : 0) + (rand() - 0.5) * 0.28;
          const fPitch = upperTier ? -0.45 - rand() * 0.22 : -0.05 + rand() * 0.28;
          const fLen = t.canopyR * (upperTier ? 0.88 : 1.08) * (0.92 + rand() * 0.18);
          dummy.position.set(apexX, apexY + (upperTier ? 0.18 : 0.0), apexZ);
          dummy.scale.set(fLen * 0.92, fLen * 0.85, fLen);
          dummy.rotation.order = 'YXZ';
          dummy.rotation.set(fPitch, fYaw, (rand() - 0.5) * 0.14);
          dummy.updateMatrix();
          frondInst.setMatrixAt(fi, dummy.matrix);
          color.setHex(upperTier ? 0x6ea345 : rand() > 0.5 ? 0x568b38 : 0x4c7e31);
          frondInst.setColorAt(fi, color);
          fi++;
        }
        dummy.rotation.order = 'XYZ';
      });
      pTrunkInst.instanceMatrix.needsUpdate = true;
      frondInst.instanceMatrix.needsUpdate = true;
      if (frondInst.instanceColor) frondInst.instanceColor.needsUpdate = true;
      overlaysGroup.add(pTrunkInst);
      overlaysGroup.add(frondInst);
    }

    // 4. Dappled canopy ground contact shadows (1 InstancedMesh)
    const shadowDiscGeo = trackGeo(new THREE.PlaneGeometry(1, 1));
    shadowDiscGeo.rotateX(-Math.PI / 2);
    const shadowDiscMat = trackMat(new THREE.MeshBasicMaterial({
      map: trackTex(makeCanopyShadowTexture()),
      transparent: true,
      opacity: 0.44,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    }));
    const shadowInst = new THREE.InstancedMesh(shadowDiscGeo, shadowDiscMat, FCU_TREES.length);
    FCU_TREES.forEach((t, i) => {
      const sz = t.canopyR * (t.kind === 'palm' ? 1.55 : 2.15);
      dummy.position.set(
        t.x - sunDir.x * 0.12 * t.canopyY,
        0.042,
        t.z - sunDir.z * 0.12 * t.canopyY,
      );
      dummy.scale.set(sz, 1, sz);
      dummy.rotation.set(0, (i * 1.13) % (Math.PI * 2), 0);
      dummy.updateMatrix();
      shadowInst.setMatrixAt(i, dummy.matrix);
    });
    shadowInst.instanceMatrix.needsUpdate = true;
    overlaysGroup.add(shadowInst);
  }

  // -------------------------------------------------------------------------
  // Instanced 3D Cross-Blade Grass Tufts (~4,500, 1 draw call, quality-scaled)
  // -------------------------------------------------------------------------
  let grassInst = null;
  let grassTotalCount = 0;
  {
    const targetGrass = 4500;
    const rand = seededRand(202607);
    const placements = [];
    const tint = new THREE.Color();

    let attempts = 0;
    while (placements.length < targetGrass && attempts < 26000) {
      attempts++;
      let x; let z;
      const mode = rand();
      if (mode < 0.35) {
        // Cluster around existing lawn trees for lush tree-base turf
        const t = FCU_TREES[Math.floor(rand() * FCU_TREES.length)];
        const ang = rand() * Math.PI * 2;
        const rad = t.trunkR * 1.4 + rand() * (t.canopyR * 0.9 + 2.8);
        x = t.x + Math.cos(ang) * rad;
        z = t.z + Math.sin(ang) * rad;
      } else if (mode < 0.52) {
        // Central Park & Xuesi Garden lawns
        const gd = FCU_GARDENS[rand() < 0.22 ? 0 : 1];
        x = gd.x + (rand() - 0.5) * gd.w;
        z = gd.z + (rand() - 0.5) * gd.d;
      } else {
        // Open campus lawns
        x = -152 + rand() * 422;
        z = -286 + rand() * 498;
      }
      if (!isLawnClear(x, z, 0.7, { allowFountainOuter: false, spawnClear: 6.0 })) continue;
      placements.push({
        x,
        z,
        yaw: rand() * Math.PI * 2,
        w: 0.44 + rand() * 0.38,
        h: 0.28 + rand() * 0.30,
        tint: 0.86 + rand() * 0.28,
        warm: rand(),
      });
    }

    grassTotalCount = placements.length;
    if (grassTotalCount > 0) {
      const grassGeo = trackGeo(buildGrassTuftGeometry());
      const grassMat = trackMat(new THREE.MeshStandardMaterial({
        color: '#ffffff',
        vertexColors: true,
        roughness: 0.88,
        metalness: 0,
        side: THREE.DoubleSide,
      }));
      patchGrassTuftMaterial(grassMat, sharedTimeUniform);

      grassInst = new THREE.InstancedMesh(grassGeo, grassMat, grassTotalCount);
      grassInst.castShadow = false;
      grassInst.receiveShadow = true;

      const dummy = new THREE.Object3D();
      for (let i = 0; i < grassTotalCount; i++) {
        const p = placements[i];
        dummy.position.set(p.x, 0.0, p.z);
        dummy.scale.set(p.w, p.h, p.w);
        dummy.rotation.set(0, p.yaw, 0);
        dummy.updateMatrix();
        grassInst.setMatrixAt(i, dummy.matrix);
        tint.setRGB(p.tint * (0.94 + 0.14 * p.warm), p.tint * (0.98 + 0.04 * p.warm), p.tint * (0.86 - 0.10 * p.warm));
        grassInst.setColorAt(i, tint);
      }
      grassInst.instanceMatrix.needsUpdate = true;
      if (grassInst.instanceColor) grassInst.instanceColor.needsUpdate = true;
      overlaysGroup.add(grassInst);
    }
  }

  // -------------------------------------------------------------------------
  // Instanced Ornamental Shrubs / Hedges (1 draw call, hidden on low)
  // -------------------------------------------------------------------------
  let shrubInst = null;
  {
    const rand = seededRand(55123);
    const spots = [];
    const pushIfClear = (x, z, sx, sy, sz, minMargin = 0.6, allowFountainOuter = false) => {
      if (!isLawnClear(x, z, minMargin, { allowFountainOuter, spawnClear: 9.5 })) return;
      spots.push({ x, z, sx, sy, sz, yaw: rand() * Math.PI * 2, shade: rand() });
    };

    // 1. 榕榕大道 flanking hedge strips between banyan trees
    for (let x = -124; x <= 24; x += 4.75) {
      for (const side of [-1, 1]) {
        const sx = x + (rand() - 0.5) * 0.6;
        const sz = 75 + side * (9.2 + (rand() - 0.5) * 0.6);
        if (Math.abs(sz - 75) < 7.8) continue;
        // Skip right next to banyan trunks
        if (FCU_TREES.some((t) => t.kind === 'banyan' && Math.hypot(t.x - sx, t.z - sz) < 1.8)) continue;
        pushIfClear(sx, sz, 1.5 + rand() * 0.55, 0.78 + rand() * 0.32, 1.15 + rand() * 0.35, 0.5);
      }
    }

    // 2. Framing 噴水池廣場 outer rim (clear of walkways & fountain spawn)
    for (let i = 0; i < 28; i++) {
      const ang = (i / 28) * Math.PI * 2;
      const rad = 19.5 + (rand() - 0.5) * 2.0;
      const sx = FCU_FOUNTAIN.x + Math.cos(ang) * rad;
      const sz = FCU_FOUNTAIN.z + Math.sin(ang) * rad;
      pushIfClear(sx, sz, 1.35 + rand() * 0.5, 0.75 + rand() * 0.32, 1.2 + rand() * 0.4, 0.8, true);
    }

    // 3. Around 春雨塘 & 學思園 pond banks
    for (const pd of FCU_PONDS) {
      const count = 16;
      for (let i = 0; i < count; i++) {
        const ang = (i / count) * Math.PI * 2 + rand() * 0.18;
        if (i % 4 === 0) continue; // natural viewing openings
        const sx = pd.x + Math.cos(ang) * (pd.rx + 2.4 + rand() * 1.1);
        const sz = pd.z + Math.sin(ang) * (pd.rz + 2.4 + rand() * 1.1);
        pushIfClear(sx, sz, 1.25 + rand() * 0.65, 0.72 + rand() * 0.42, 1.15 + rand() * 0.45, 0.4);
      }
    }

    // 4. Flanking major building fronts/corners
    for (const b of FCU_BUILDINGS) {
      if (b.id === 'virtuosi' || b.id === 'guesthouse' || b.id === 'garage') continue;
      for (const sideZ of [-1, 1]) {
        const sz = b.z + sideZ * (b.d * 0.5 + 2.8);
        for (const fracX of [-0.36, -0.18, 0.18, 0.36]) {
          const sx = b.x + b.w * fracX + (rand() - 0.5) * 1.2;
          pushIfClear(sx, sz, 1.45 + rand() * 0.5, 0.82 + rand() * 0.30, 1.15 + rand() * 0.35, 0.9);
        }
      }
    }

    if (spots.length > 0) {
      const shrubGeo = trackGeo(buildShrubClusterGeometry());
      const shrubMat = trackMat(new THREE.MeshStandardMaterial({ color: '#ffffff', vertexColors: true, roughness: 0.86, metalness: 0 }));
      patchFoliageMaterial(shrubMat, sharedTimeUniform, sunDir, { swayAmp: 0.03, sssStrength: 0.36, key: 'fcu-foliage-shrub' });

      shrubInst = new THREE.InstancedMesh(shrubGeo, shrubMat, spots.length);
      shrubInst.castShadow = true;
      shrubInst.receiveShadow = true;

      const dummy = new THREE.Object3D();
      const tint = new THREE.Color();
      spots.forEach((s, i) => {
        dummy.position.set(s.x, 0.0, s.z);
        dummy.scale.set(s.sx, s.sy, s.sz);
        dummy.rotation.set(0, s.yaw, 0);
        dummy.updateMatrix();
        shrubInst.setMatrixAt(i, dummy.matrix);
        tint.setHex(s.shade > 0.66 ? 0x4b873c : s.shade > 0.33 ? 0x3f7835 : 0x5d9442);
        shrubInst.setColorAt(i, tint);
      });
      shrubInst.instanceMatrix.needsUpdate = true;
      if (shrubInst.instanceColor) shrubInst.instanceColor.needsUpdate = true;
      overlaysGroup.add(shrubInst);
    }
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
  // Lightweight sunlit lawn placeholder while compressed GLB loads/parses
  // -------------------------------------------------------------------------
  let placeholderGroup = null;
  function buildPlaceholderGroup() {
    const ph = new THREE.Group();
    ph.name = 'fcu-lawn-placeholder';
    const lawn = new THREE.Mesh(
      trackGeo(new THREE.PlaneGeometry(FCU_BOUNDS.halfX * 2, FCU_BOUNDS.halfZ * 2)),
      trackMat(new THREE.MeshStandardMaterial({ color: '#6b8e50', roughness: 0.94, metalness: 0 })),
    );
    lawn.rotation.x = -Math.PI / 2;
    lawn.receiveShadow = true;
    ph.add(lawn);
    const plaza = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(FCU_FOUNTAIN.plazaR, FCU_FOUNTAIN.plazaR, 0.04, 32)),
      trackMat(new THREE.MeshStandardMaterial({ color: '#cfc6b5', roughness: 0.88, metalness: 0 })),
    );
    plaza.position.set(FCU_FOUNTAIN.x, 0.02, FCU_FOUNTAIN.z);
    plaza.receiveShadow = true;
    ph.add(plaza);
    return ph;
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
    if (shrubInst) shrubInst.visible = showDetails;
    if (grassInst) {
      grassInst.visible = showDetails;
      grassInst.count = currentQuality === 'high' ? grassTotalCount : Math.floor(grassTotalCount * 0.45);
    }
  }

  function attachGlbTemplate(templateScene) {
    const instance = templateScene.clone(true);
    lowHiddenGlbNodes = collectGlbLayerNodesAndConfigureShadows(instance);
    glbMountGroup.clear();
    glbMountGroup.add(instance);
    syncLowDetailVisibility();

    if (placeholderGroup) {
      placeholderGroup.visible = false;
      if (placeholderGroup.parent === root) {
        root.remove(placeholderGroup);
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
    placeholderGroup = buildPlaceholderGroup();
    root.add(placeholderGroup);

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
    sharedTimeUniform.value = elapsedSec;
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
      sunLight.shadow.camera.left = -96;
      sunLight.shadow.camera.right = 96;
      sunLight.shadow.camera.top = 96;
      sunLight.shadow.camera.bottom = -96;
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
      sunLight.shadow.camera.left = -96;
      sunLight.shadow.camera.right = 96;
      sunLight.shadow.camera.top = 96;
      sunLight.shadow.camera.bottom = -96;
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
