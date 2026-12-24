// Procedural sunlit 3D FPV airfield arena builder.
// Imports exact layout specs from ./collision.js so visuals and hitboxes stay
// 100% synchronized with zero external textures or models.

import * as THREE from 'three';
import {
  ARENA_BOUNDS,
  LAUNCH_PAD,
  GATE_DEFS,
  HANGAR_DEF,
  DIVE_TOWER_DEF,
  SLALOM_FLAGS,
  CONCRETE_BLOCKS,
  WINDSOCK_MAST,
  PERIMETER_TREES,
  PERIMETER_BOLLARDS,
} from './collision.js';

function makeCanvas(w, h) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  return canvas;
}

function makeTurfTexture() {
  const size = 512;
  const c = makeCanvas(size, size);
  const ctx = c.getContext('2d');

  // Alternating mowed airfield stripes
  const stripeW = size / 8;
  for (let i = 0; i < 8; i++) {
    ctx.fillStyle = i % 2 === 0 ? '#5b8242' : '#507539';
    ctx.fillRect(i * stripeW, 0, stripeW, size);
  }

  // Fine organic blade noise for speed reference close to ground
  let seed = 4219;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < 9000; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const v = rand();
    ctx.fillStyle = v > 0.5 ? 'rgba(130, 166, 92, 0.22)' : 'rgba(54, 78, 36, 0.22)';
    ctx.fillRect(x, y, 2, 3 + rand() * 3);
  }

  // Subtle cross-field dry loam flecks
  for (let i = 0; i < 900; i++) {
    const x = rand() * size;
    const y = rand() * size;
    ctx.fillStyle = 'rgba(154, 146, 96, 0.14)';
    ctx.fillRect(x, y, 3, 2);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(22, 22);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function makeLaunchPadTexture() {
  const s = 512;
  const c = makeCanvas(s, s);
  const ctx = c.getContext('2d');

  // Weathered light concrete
  ctx.fillStyle = '#a8adb0';
  ctx.fillRect(0, 0, s, s);
  for (let i = 0; i < 3200; i++) {
    const x = Math.random() * s;
    const y = Math.random() * s;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.06)' : 'rgba(40,48,56,0.08)';
    ctx.fillRect(x, y, 3, 3);
  }

  // Outer painted safety border
  ctx.strokeStyle = '#f2a326';
  ctx.lineWidth = 18;
  ctx.strokeRect(24, 24, s - 48, s - 48);

  // Inner circle
  ctx.strokeStyle = '#f4f6f8';
  ctx.lineWidth = 12;
  ctx.beginPath();
  ctx.arc(s * 0.5, s * 0.5, 165, 0, Math.PI * 2);
  ctx.stroke();

  // Crisp H landing mark
  ctx.fillStyle = '#f4f6f8';
  ctx.fillRect(s * 0.5 - 86, s * 0.5 - 92, 34, 184);
  ctx.fillRect(s * 0.5 + 52, s * 0.5 - 92, 34, 184);
  ctx.fillRect(s * 0.5 - 86, s * 0.5 - 17, 172, 34);

  // North forward chevrons (top of canvas = -Z in world)
  ctx.strokeStyle = '#f2a326';
  ctx.lineWidth = 12;
  ctx.beginPath();
  ctx.moveTo(s * 0.5 - 48, 86);
  ctx.lineTo(s * 0.5, 48);
  ctx.lineTo(s * 0.5 + 48, 86);
  ctx.stroke();

  // FPV stencil at south edge
  ctx.fillStyle = '#25303c';
  ctx.font = '700 44px "Inter", "Segoe UI", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('FPV PAD', s * 0.5, s - 66);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function makeConcreteTexture() {
  const s = 256;
  const c = makeCanvas(s, s);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#b4b9be';
  ctx.fillRect(0, 0, s, s);

  // Formwork panel joints
  ctx.strokeStyle = 'rgba(72, 80, 88, 0.25)';
  ctx.lineWidth = 2;
  for (let y = 0; y < s; y += 64) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(s, y); ctx.stroke();
  }
  for (let x = 0; x < s; x += 128) {
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, s); ctx.stroke();
  }

  for (let i = 0; i < 1600; i++) {
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.06)' : 'rgba(55,62,70,0.06)';
    ctx.fillRect(Math.random() * s, Math.random() * s, 2, 2);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 2);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeHazardStripeTexture(primary = '#f29e24', secondary = '#f4f6f8') {
  const s = 256;
  const c = makeCanvas(s, s);
  const ctx = c.getContext('2d');
  ctx.fillStyle = secondary;
  ctx.fillRect(0, 0, s, s);
  ctx.fillStyle = primary;
  for (let i = -s; i < s * 2; i += 64) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + 32, 0);
    ctx.lineTo(i + 32 - s, s);
    ctx.lineTo(i - s, s);
    ctx.closePath();
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeGateNumberTexture(num, accentHex) {
  const c = makeCanvas(192, 96);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#18202c';
  ctx.fillRect(0, 0, 192, 96);
  ctx.strokeStyle = accentHex;
  ctx.lineWidth = 6;
  ctx.strokeRect(5, 5, 182, 86);
  ctx.fillStyle = '#f8fafc';
  ctx.font = '800 56px "JetBrains Mono", "Consolas", monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(num).padStart(2, '0'), 96, 51);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeSkyDome(sunDir) {
  const geo = new THREE.SphereGeometry(290, 32, 20);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uSunDir: { value: sunDir.clone().normalize() },
      uZenithColor: { value: new THREE.Color('#2866ad') },
      uMidColor: { value: new THREE.Color('#7db4df') },
      uHorizonColor: { value: new THREE.Color('#e6e6de') },
      uWarmGlow: { value: new THREE.Color('#ffd89c') },
      uGroundColor: { value: new THREE.Color('#8ea276') },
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
          float t1 = smoothstep(0.0, 0.28, h);
          float t2 = smoothstep(0.18, 0.88, h);
          col = mix(uHorizonColor, uMidColor, t1);
          col = mix(col, uZenithColor, t2);
        } else {
          col = mix(uHorizonColor, uGroundColor, smoothstep(0.0, -0.35, h));
        }

        float sunAmt = max(dot(d, normalize(uSunDir)), 0.0);
        // Soft golden morning horizon scatter
        float horizonBand = exp(-abs(h) * 6.5) * pow(sunAmt, 2.0);
        col += uWarmGlow * horizonBand * 0.42;
        // Solar halo + crisp sun disc
        col += uWarmGlow * pow(sunAmt, 28.0) * 0.55;
        col += vec3(1.0, 0.98, 0.90) * smoothstep(0.9985, 0.9996, sunAmt) * 1.6;

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  return new THREE.Mesh(geo, mat);
}

function makeCourseGuideLine() {
  // Subtle painted ground ribbon linking gate centers in racing order
  const pts = GATE_DEFS.map((g) => new THREE.Vector3(g.x, 0.03, g.z));
  const curve = new THREE.CatmullRomCurve3(pts, true, 'catmullrom', 0.45);
  const segs = 220;
  const positions = [];
  const halfW = 0.22;
  const up = new THREE.Vector3(0, 1, 0);

  for (let i = 0; i < segs; i++) {
    // Dashed rhythm: skip every 3rd segment for crisp aviation dash feel
    if (i % 3 === 2) continue;
    const p0 = curve.getPointAt(i / segs);
    const p1 = curve.getPointAt((i + 1) / segs);
    const t0 = curve.getTangentAt(i / segs).setY(0).normalize();
    const t1 = curve.getTangentAt((i + 1) / segs).setY(0).normalize();
    const r0 = new THREE.Vector3().crossVectors(t0, up).normalize().multiplyScalar(halfW);
    const r1 = new THREE.Vector3().crossVectors(t1, up).normalize().multiplyScalar(halfW);

    const a = p0.clone().sub(r0);
    const b = p0.clone().add(r0);
    const c = p1.clone().add(r1);
    const d = p1.clone().sub(r1);
    positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    positions.push(a.x, a.y, a.z, c.x, c.y, c.z, d.x, d.y, d.z);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.computeVertexNormals();
  const mat = new THREE.MeshBasicMaterial({
    color: '#f2f4f6',
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
  });
  return new THREE.Mesh(geo, mat);
}

function buildDistantHills() {
  const group = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({
    color: '#6b876a',
    roughness: 0.96,
    metalness: 0.0,
  });
  const count = 18;
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2;
    const dist = 165 + (i % 3) * 18;
    const r = 34 + (i % 4) * 14;
    const h = 16 + (i % 3) * 9;
    const hill = new THREE.Mesh(new THREE.ConeGeometry(r, h, 7), mat);
    hill.position.set(Math.cos(angle) * dist, h * 0.44 - 2.0, Math.sin(angle) * dist);
    hill.scale.set(1.4, 0.72, 1.0);
    hill.rotation.y = angle + 0.4;
    group.add(hill);
  }
  return group;
}

export function buildArenaScene(scene) {
  const disposables = [];
  const trackTex = (tex) => { disposables.push(tex); return tex; };
  const trackGeo = (geo) => { disposables.push(geo); return geo; };
  const trackMat = (mat) => { disposables.push(mat); return mat; };

  // Sun direction: golden morning light coming from SE-South high enough for crisp reads
  const sunDir = new THREE.Vector3(55, 62, 42).normalize();
  const skyDome = makeSkyDome(sunDir);
  trackGeo(skyDome.geometry);
  trackMat(skyDome.material);
  scene.add(skyDome);

  // Subtle atmospheric horizon fog matching sky horizon band
  scene.fog = new THREE.Fog('#dfe4df', 72, 235);

  // Lighting rig
  const hemiLight = new THREE.HemisphereLight('#a4ccf0', '#5b6c46', 0.95);
  scene.add(hemiLight);

  const sunLight = new THREE.DirectionalLight('#fff2d6', 2.45);
  sunLight.position.copy(sunDir).multiplyScalar(110);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.camera.near = 18;
  sunLight.shadow.camera.far = 240;
  sunLight.shadow.camera.left = -82;
  sunLight.shadow.camera.right = 82;
  sunLight.shadow.camera.top = 82;
  sunLight.shadow.camera.bottom = -82;
  sunLight.shadow.bias = -0.0006;
  sunLight.shadow.normalBias = 0.04;
  scene.add(sunLight);

  // Ground turf airfield
  const turfTex = trackTex(makeTurfTexture());
  const turfGeo = trackGeo(new THREE.PlaneGeometry(ARENA_BOUNDS.turfHalfSize * 2.4, ARENA_BOUNDS.turfHalfSize * 2.4));
  turfGeo.rotateX(-Math.PI / 2);
  const turfMat = trackMat(new THREE.MeshStandardMaterial({
    map: turfTex,
    roughness: 0.94,
    metalness: 0.0,
  }));
  const turf = new THREE.Mesh(turfGeo, turfMat);
  turf.receiveShadow = true;
  scene.add(turf);

  // Subtle airfield boundary painted runway frame
  const fieldLineMat = trackMat(new THREE.MeshBasicMaterial({
    color: '#edf2f4',
    transparent: true,
    opacity: 0.28,
    depthWrite: false,
  }));
  const borderN = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(ARENA_BOUNDS.fenceHalfX * 2, 0.35)), fieldLineMat);
  borderN.rotation.x = -Math.PI / 2; borderN.position.set(0, 0.02, -ARENA_BOUNDS.fenceHalfZ); scene.add(borderN);
  const borderS = borderN.clone(); borderS.position.z = ARENA_BOUNDS.fenceHalfZ; scene.add(borderS);
  const borderE = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(0.35, ARENA_BOUNDS.fenceHalfZ * 2)), fieldLineMat);
  borderE.rotation.x = -Math.PI / 2; borderE.position.set(ARENA_BOUNDS.fenceHalfX, 0.02, 0); scene.add(borderE);
  const borderW = borderE.clone(); borderW.position.x = -ARENA_BOUNDS.fenceHalfX; scene.add(borderW);

  // Painted racing centerline dashes connecting the 8 gates
  const courseLine = makeCourseGuideLine();
  trackGeo(courseLine.geometry);
  trackMat(courseLine.material);
  scene.add(courseLine);

  // Concrete Launch Pad
  const padTex = trackTex(makeLaunchPadTexture());
  const padGeo = trackGeo(new THREE.BoxGeometry(LAUNCH_PAD.width, LAUNCH_PAD.height, LAUNCH_PAD.depth));
  const padMat = trackMat(new THREE.MeshStandardMaterial({
    map: padTex,
    roughness: 0.85,
    metalness: 0.04,
  }));
  const padSideMat = trackMat(new THREE.MeshStandardMaterial({ color: '#788086', roughness: 0.9 }));
  const pad = new THREE.Mesh(padGeo, [padSideMat, padSideMat, padMat, padSideMat, padSideMat, padSideMat]);
  pad.position.set(LAUNCH_PAD.x, LAUNCH_PAD.height * 0.5, LAUNCH_PAD.z);
  pad.receiveShadow = true;
  scene.add(pad);

  // Shared materials for gates & obstacles
  const amberStripeTex = trackTex(makeHazardStripeTexture('#f29e24', '#f8fafc'));
  const cyanStripeTex = trackTex(makeHazardStripeTexture('#17a7be', '#f4f8fa'));
  const concreteTex = trackTex(makeConcreteTexture());

  const concreteMat = trackMat(new THREE.MeshStandardMaterial({
    map: concreteTex,
    roughness: 0.88,
    metalness: 0.04,
  }));
  const darkSteelMat = trackMat(new THREE.MeshStandardMaterial({
    color: '#2c3540',
    roughness: 0.45,
    metalness: 0.62,
  }));
  const amberSolidMat = trackMat(new THREE.MeshStandardMaterial({
    color: '#f29e24',
    roughness: 0.55,
    metalness: 0.08,
  }));
  const cyanSolidMat = trackMat(new THREE.MeshStandardMaterial({
    color: '#17a7be',
    roughness: 0.55,
    metalness: 0.08,
  }));
  const whiteMat = trackMat(new THREE.MeshStandardMaterial({
    color: '#f1f5f9',
    roughness: 0.68,
    metalness: 0.02,
  }));
  const amberFabricMat = trackMat(new THREE.MeshStandardMaterial({
    map: amberStripeTex,
    roughness: 0.72,
    metalness: 0.02,
  }));
  const cyanFabricMat = trackMat(new THREE.MeshStandardMaterial({
    map: cyanStripeTex,
    roughness: 0.72,
    metalness: 0.02,
  }));

  // Build 8 FPV racing arch gates & elevated hoop, storing active-LED references
  const gateVisuals = [];
  for (let i = 0; i < GATE_DEFS.length; i++) {
    const g = GATE_DEFS[i];
    const group = new THREE.Group();
    group.position.set(g.x, 0, g.z);
    group.rotation.y = g.yawRad;

    const hw = g.width * 0.5;
    const isAmber = g.color === 'amber';
    const fabricMat = isAmber ? amberFabricMat : cyanFabricMat;
    const accentHex = isAmber ? '#f5a524' : '#1ec2da';
    const postOffset = hw + g.postRadius * 0.72;

    const ledMat = trackMat(new THREE.MeshStandardMaterial({
      color: accentHex,
      emissive: new THREE.Color(accentHex),
      emissiveIntensity: 0.2,
      roughness: 0.3,
    }));

    const chevronGroup = new THREE.Group();

    if (g.style === 'hoop') {
      // Twin ground steel legs supporting the elevated air hoop
      const legGeo = trackGeo(new THREE.CylinderGeometry(0.16, 0.21, g.bottomY + g.height + 0.3, 12));
      const legL = new THREE.Mesh(legGeo, darkSteelMat);
      legL.position.set(-postOffset, (g.bottomY + g.height + 0.3) * 0.5, 0);
      legL.castShadow = true;
      legL.receiveShadow = true;
      group.add(legL);

      const legR = legL.clone();
      legR.position.x = postOffset;
      group.add(legR);

      // Horizontal bottom & top hoop frame bars
      const barGeo = trackGeo(new THREE.BoxGeometry(g.width + 0.9, 0.44, 0.56));
      const botBar = new THREE.Mesh(barGeo, fabricMat);
      botBar.position.set(0, g.bottomY - 0.16, 0);
      botBar.castShadow = true;
      group.add(botBar);

      const topBar = new THREE.Mesh(barGeo, fabricMat);
      topBar.position.set(0, g.bottomY + g.height + 0.2, 0);
      topBar.castShadow = true;
      group.add(topBar);

      // Corner diagonal struts framing the opening cleanly
      const sideH = g.height + 0.4;
      const sideBarGeo = trackGeo(new THREE.BoxGeometry(0.46, sideH, 0.56));
      const sideL = new THREE.Mesh(sideBarGeo, fabricMat);
      sideL.position.set(-postOffset, g.bottomY + g.height * 0.5, 0);
      sideL.castShadow = true;
      group.add(sideL);

      const sideR = sideL.clone();
      sideR.position.x = postOffset;
      group.add(sideR);

      // Glowing inner LED ring facing approach side (+Z local)
      const ledHorizGeo = trackGeo(new THREE.BoxGeometry(g.width - 0.15, 0.16, 0.14));
      const ledVertGeo = trackGeo(new THREE.BoxGeometry(0.16, g.height - 0.15, 0.14));
      const lt = new THREE.Mesh(ledHorizGeo, ledMat); lt.position.set(0, g.bottomY + g.height - 0.04, 0.28); chevronGroup.add(lt);
      const lb = new THREE.Mesh(ledHorizGeo, ledMat); lb.position.set(0, g.bottomY + 0.04, 0.28); chevronGroup.add(lb);
      const ll = new THREE.Mesh(ledVertGeo, ledMat); ll.position.set(-hw + 0.05, g.bottomY + g.height * 0.5, 0.28); chevronGroup.add(ll);
      const lr = new THREE.Mesh(ledVertGeo, ledMat); lr.position.set(hw - 0.05, g.bottomY + g.height * 0.5, 0.28); chevronGroup.add(lr);
    } else {
      // Standard high-visibility racing fabric arch gate
      const postGeo = trackGeo(new THREE.BoxGeometry(0.56, g.height + 0.2, 0.82));
      const postL = new THREE.Mesh(postGeo, fabricMat);
      postL.position.set(-postOffset, g.height * 0.5 + 0.1, 0);
      postL.castShadow = true;
      postL.receiveShadow = true;
      group.add(postL);

      const postR = postL.clone();
      postR.position.x = postOffset;
      group.add(postR);

      const topGeo = trackGeo(new THREE.BoxGeometry(g.width + 1.48, 0.58, 0.88));
      const topBar = new THREE.Mesh(topGeo, fabricMat);
      topBar.position.set(0, g.height + 0.28, 0);
      topBar.castShadow = true;
      topBar.receiveShadow = true;
      group.add(topBar);

      // Weighted dark base sandbags/anchors
      const footGeo = trackGeo(new THREE.BoxGeometry(1.1, 0.22, 1.35));
      const footL = new THREE.Mesh(footGeo, darkSteelMat); footL.position.set(-postOffset, 0.11, 0); group.add(footL);
      const footR = footL.clone(); footR.position.x = postOffset; group.add(footR);

      // Inner glowing directional LED bars on both approach (+Z) and exit (-Z) edges
      const ledPostGeo = trackGeo(new THREE.BoxGeometry(0.14, g.height - 0.3, 0.16));
      const ledTopGeo = trackGeo(new THREE.BoxGeometry(g.width + 0.1, 0.16, 0.16));
      for (const sideZ of [0.42, -0.42]) {
        const ll = new THREE.Mesh(ledPostGeo, ledMat); ll.position.set(-hw + 0.02, g.height * 0.5, sideZ); chevronGroup.add(ll);
        const lr = new THREE.Mesh(ledPostGeo, ledMat); lr.position.set(hw - 0.02, g.height * 0.5, sideZ); chevronGroup.add(lr);
        const lt = new THREE.Mesh(ledTopGeo, ledMat); lt.position.set(0, g.height - 0.02, sideZ); chevronGroup.add(lt);
      }

      // Floating directional arrow chevrons pointing UP/IN on approach face when active
      const arrowGeo = trackGeo(new THREE.BoxGeometry(0.85, 0.18, 0.14));
      for (const ax of [-1.4, 0, 1.4]) {
        const ch = new THREE.Mesh(arrowGeo, ledMat);
        ch.position.set(ax, g.height + 0.85, 0.32);
        ch.rotation.z = ax < 0 ? -0.35 : ax > 0 ? 0.35 : 0;
        chevronGroup.add(ch);
      }
    }

    // Crisp numbered placard mounted above gate center (double-sided)
    const numTex = trackTex(makeGateNumberTexture(g.id, accentHex));
    const numMat = trackMat(new THREE.MeshBasicMaterial({ map: numTex }));
    const numGeo = trackGeo(new THREE.PlaneGeometry(1.75, 0.88));
    const placardFront = new THREE.Mesh(numGeo, numMat);
    placardFront.position.set(0, g.bottomY + g.height + (g.style === 'hoop' ? 0.96 : 1.05), 0.45);
    group.add(placardFront);

    const placardBack = new THREE.Mesh(numGeo, numMat);
    placardBack.position.set(0, g.bottomY + g.height + (g.style === 'hoop' ? 0.96 : 1.05), -0.45);
    placardBack.rotation.y = Math.PI;
    group.add(placardBack);

    group.add(chevronGroup);
    scene.add(group);
    gateVisuals.push({ ledMat, baseColor: new THREE.Color(accentHex), chevronGroup });
  }

  // Build Open Concrete Fly-Through Hangar
  {
    const H = HANGAR_DEF;
    const hGroup = new THREE.Group();
    hGroup.position.set(H.x, 0, H.z);

    // Concrete floor slab inside hangar
    const floor = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(H.outerWidth + 1.0, 0.05, H.depth + 2.0)),
      concreteMat,
    );
    floor.position.y = 0.025;
    floor.receiveShadow = true;
    hGroup.add(floor);

    // Runway guide stripe through hangar floor
    const stripe = new THREE.Mesh(
      trackGeo(new THREE.PlaneGeometry(0.45, H.depth + 1.8)),
      trackMat(new THREE.MeshBasicMaterial({ color: '#f2a326' })),
    );
    stripe.rotation.x = -Math.PI / 2;
    stripe.position.y = 0.056;
    hGroup.add(stripe);

    const halfW = H.outerWidth * 0.5;
    const halfD = H.depth * 0.5;
    const wt = H.wallThickness;
    const segLen = (H.depth - 5.2) * 0.5;

    for (const sx of [-1, 1]) {
      const wx = sx * (halfW - wt * 0.5);
      const wallN = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(wt, H.innerHeight, segLen)), concreteMat);
      wallN.position.set(wx, H.innerHeight * 0.5, -halfD + segLen * 0.5);
      wallN.castShadow = true; wallN.receiveShadow = true;
      hGroup.add(wallN);

      const wallS = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(wt, H.innerHeight, segLen)), concreteMat);
      wallS.position.set(wx, H.innerHeight * 0.5, halfD - segLen * 0.5);
      wallS.castShadow = true; wallS.receiveShadow = true;
      hGroup.add(wallS);

      // Low knee wall under side opening
      const knee = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(wt, 1.4, 5.2)), concreteMat);
      knee.position.set(wx, 0.7, 0);
      knee.castShadow = true; knee.receiveShadow = true;
      hGroup.add(knee);

      // Header above side opening
      const header = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(wt, H.innerHeight - 4.9, 5.2)), concreteMat);
      header.position.set(wx, (4.9 + H.innerHeight) * 0.5, 0);
      header.castShadow = true; header.receiveShadow = true;
      hGroup.add(header);

      // High-visibility amber corner bumpers on south & north entrances
      const bumperGeo = trackGeo(new THREE.BoxGeometry(wt + 0.14, 2.2, 0.55));
      for (const sz of [-1, 1]) {
        const b = new THREE.Mesh(bumperGeo, amberFabricMat);
        b.position.set(wx, 1.1, sz * (halfD - 0.12));
        hGroup.add(b);
      }
    }

    // Slatted skylight roof beams casting dramatic sunlit stripes!
    const roofY = H.innerHeight + H.roofThickness * 0.5;
    const beamN = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(H.outerWidth + 0.4, H.roofThickness, 2.4)), concreteMat);
    beamN.position.set(0, roofY, -halfD + 1.2); beamN.castShadow = true; beamN.receiveShadow = true; hGroup.add(beamN);

    const beamMid = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(H.outerWidth + 0.4, H.roofThickness, 3.2)), concreteMat);
    beamMid.position.set(0, roofY, 0); beamMid.castShadow = true; beamMid.receiveShadow = true; hGroup.add(beamMid);

    const beamS = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(H.outerWidth + 0.4, H.roofThickness, 2.4)), concreteMat);
    beamS.position.set(0, roofY, halfD - 1.2); beamS.castShadow = true; beamS.receiveShadow = true; hGroup.add(beamS);

    for (const sx of [-1, 1]) {
      const eave = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(2.4, H.roofThickness, H.depth)), concreteMat);
      eave.position.set(sx * (halfW - 1.2), roofY, 0); eave.castShadow = true; eave.receiveShadow = true; hGroup.add(eave);
    }

    // Steel fascia warning stripe facing south entrance
    const fascia = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(H.outerWidth + 0.5, 0.34, 0.16)),
      amberSolidMat,
    );
    fascia.position.set(0, H.innerHeight + 0.12, halfD + 0.08);
    hGroup.add(fascia);
    const fasciaBack = fascia.clone();
    fasciaBack.position.z = -halfD - 0.08;
    hGroup.add(fasciaBack);

    scene.add(hGroup);
  }

  // Build Split-S Dive Tower
  {
    const T = DIVE_TOWER_DEF;
    const tGroup = new THREE.Group();
    tGroup.position.set(T.x, 0, T.z);
    const hw = T.width * 0.5;
    const hd = T.depth * 0.5;
    const hc = T.colSize * 0.5;
    const topY = T.upperDeckY + T.beamHeight * 0.5;

    // Gravel concrete pad under dive tower
    const tPad = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(T.width + 1.8, 0.05, T.depth + 1.8)),
      concreteMat,
    );
    tPad.position.y = 0.025;
    tPad.receiveShadow = true;
    tGroup.add(tPad);

    const colGeo = trackGeo(new THREE.BoxGeometry(T.colSize, topY, T.colSize));
    const capGeo = trackGeo(new THREE.BoxGeometry(T.colSize + 0.16, 1.4, T.colSize + 0.16));
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const col = new THREE.Mesh(colGeo, darkSteelMat);
        col.position.set(sx * (hw - hc), topY * 0.5, sz * (hd - hc));
        col.castShadow = true; col.receiveShadow = true;
        tGroup.add(col);

        const cap = new THREE.Mesh(capGeo, amberSolidMat);
        cap.position.set(sx * (hw - hc), topY - 0.7, sz * (hd - hc));
        tGroup.add(cap);
      }
    }

    for (const [idx, deckY] of [T.lowerDeckY, T.upperDeckY].entries()) {
      const mat = idx === 1 ? amberFabricMat : whiteMat;
      const bXGeo = trackGeo(new THREE.BoxGeometry(T.width, T.beamHeight, T.colSize));
      const bZGeo = trackGeo(new THREE.BoxGeometry(T.colSize, T.beamHeight, T.depth));

      const bn = new THREE.Mesh(bXGeo, mat); bn.position.set(0, deckY, -hd + hc); bn.castShadow = true; tGroup.add(bn);
      const bs = new THREE.Mesh(bXGeo, mat); bs.position.set(0, deckY, hd - hc); bs.castShadow = true; tGroup.add(bs);
      const bw = new THREE.Mesh(bZGeo, mat); bw.position.set(-hw + hc, deckY, 0); bw.castShadow = true; tGroup.add(bw);
      const be = new THREE.Mesh(bZGeo, mat); be.position.set(hw - hc, deckY, 0); be.castShadow = true; tGroup.add(be);
    }

    scene.add(tGroup);
  }

  // Concrete corner blocks
  for (const b of CONCRETE_BLOCKS) {
    const mesh = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(b.sx, b.sy, b.sz)), concreteMat);
    mesh.position.set(b.x, b.y, b.z);
    mesh.rotation.y = b.yawRad;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
  }

  // Animated slalom racing flags
  const flagMeshes = [];
  for (let i = 0; i < SLALOM_FLAGS.length; i++) {
    const f = SLALOM_FLAGS[i];
    const pole = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.035, 0.055, f.height, 8)),
      darkSteelMat,
    );
    pole.position.set(f.x, f.height * 0.5, f.z);
    pole.castShadow = true;
    scene.add(pole);

    const banner = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.68, f.height * 0.66, 0.04)),
      f.color === 'amber' ? amberSolidMat : cyanSolidMat,
    );
    banner.position.set(f.x + 0.36, f.height * 0.62, f.z);
    banner.castShadow = true;
    scene.add(banner);
    flagMeshes.push({ banner, baseX: f.x, baseZ: f.z, phase: i * 1.3 });
  }

  // Animated windsock mast
  const mastPole = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.09, 0.14, WINDSOCK_MAST.height, 10)),
    whiteMat,
  );
  mastPole.position.set(WINDSOCK_MAST.x, WINDSOCK_MAST.height * 0.5, WINDSOCK_MAST.z);
  mastPole.castShadow = true;
  scene.add(mastPole);

  const sockPivot = new THREE.Group();
  sockPivot.position.set(WINDSOCK_MAST.x, WINDSOCK_MAST.height - 0.18, WINDSOCK_MAST.z);
  const sockGeo = trackGeo(new THREE.ConeGeometry(0.46, 2.35, 12, 1, true));
  sockGeo.rotateZ(-Math.PI / 2);
  sockGeo.translate(1.22, -0.1, 0);
  const sockMat = trackMat(new THREE.MeshStandardMaterial({
    map: amberStripeTex,
    side: THREE.DoubleSide,
    roughness: 0.78,
  }));
  const sock = new THREE.Mesh(sockGeo, sockMat);
  sock.castShadow = true;
  sockPivot.add(sock);
  scene.add(sockPivot);

  // Instanced Perimeter Bollards + low rail feel
  {
    const bollardGeo = trackGeo(new THREE.CylinderGeometry(0.14, 0.16, 1.35, 8));
    const bollardMat = trackMat(new THREE.MeshStandardMaterial({ color: '#e6eaee', roughness: 0.75 }));
    const inst = new THREE.InstancedMesh(bollardGeo, bollardMat, PERIMETER_BOLLARDS.length);
    const capInst = new THREE.InstancedMesh(
      trackGeo(new THREE.CylinderGeometry(0.145, 0.145, 0.22, 8)),
      amberSolidMat,
      PERIMETER_BOLLARDS.length,
    );
    const dummy = new THREE.Object3D();
    PERIMETER_BOLLARDS.forEach((p, idx) => {
      dummy.position.set(p.x, 0.675, p.z);
      dummy.updateMatrix();
      inst.setMatrixAt(idx, dummy.matrix);
      dummy.position.set(p.x, 1.24, p.z);
      dummy.updateMatrix();
      capInst.setMatrixAt(idx, dummy.matrix);
    });
    inst.receiveShadow = true;
    inst.castShadow = true;
    scene.add(inst);
    scene.add(capInst);
  }

  // Instanced Perimeter Trees (trunks + dual conifer tiers with subtle natural variation)
  const treeGroup = new THREE.Group();
  {
    const count = PERIMETER_TREES.length;
    const trunkInst = new THREE.InstancedMesh(
      trackGeo(new THREE.CylinderGeometry(0.24, 0.34, 1.0, 7)),
      trackMat(new THREE.MeshStandardMaterial({ color: '#5c4632', roughness: 0.95 })),
      count,
    );
    const foliageLowInst = new THREE.InstancedMesh(
      trackGeo(new THREE.ConeGeometry(1.0, 1.0, 7)),
      trackMat(new THREE.MeshStandardMaterial({ color: '#335a34', roughness: 0.92 })),
      count,
    );
    const foliageTopInst = new THREE.InstancedMesh(
      trackGeo(new THREE.ConeGeometry(0.76, 1.0, 7)),
      trackMat(new THREE.MeshStandardMaterial({ color: '#3e6b3d', roughness: 0.9 })),
      count,
    );

    const dummy = new THREE.Object3D();
    const tint = new THREE.Color();
    PERIMETER_TREES.forEach((t, i) => {
      const trunkH = t.height * 0.32;
      dummy.position.set(t.x, trunkH * 0.5, t.z);
      dummy.scale.set(t.trunkRadius / 0.28, trunkH, t.trunkRadius / 0.28);
      dummy.rotation.set(0, i * 0.7, 0);
      dummy.updateMatrix();
      trunkInst.setMatrixAt(i, dummy.matrix);

      const lowH = t.height * 0.56;
      dummy.position.set(t.x, trunkH + lowH * 0.38, t.z);
      dummy.scale.set(t.radius, lowH, t.radius);
      dummy.updateMatrix();
      foliageLowInst.setMatrixAt(i, dummy.matrix);

      const topH = t.height * 0.44;
      dummy.position.set(t.x, trunkH + lowH * 0.68 + topH * 0.32, t.z);
      dummy.scale.set(t.radius * 0.85, topH, t.radius * 0.85);
      dummy.updateMatrix();
      foliageTopInst.setMatrixAt(i, dummy.matrix);

      const shade = 0.88 + ((i * 37) % 100) / 400;
      tint.setRGB(shade * 0.92, shade, shade * 0.9);
      foliageLowInst.setColorAt(i, tint);
      foliageTopInst.setColorAt(i, tint);
    });
    trunkInst.castShadow = true;
    foliageLowInst.castShadow = true;
    foliageLowInst.receiveShadow = true;
    foliageTopInst.castShadow = true;
    if (foliageLowInst.instanceColor) foliageLowInst.instanceColor.needsUpdate = true;
    if (foliageTopInst.instanceColor) foliageTopInst.instanceColor.needsUpdate = true;

    treeGroup.add(trunkInst, foliageLowInst, foliageTopInst);
    scene.add(treeGroup);
  }

  // Distant valley hills ring
  const hills = buildDistantHills();
  hills.traverse((child) => {
    if (child.isMesh) {
      trackGeo(child.geometry);
      trackMat(child.material);
    }
  });
  scene.add(hills);

  function setActiveGate(activeIndex, raceActive, elapsedSec) {
    const pulse = 0.5 + 0.5 * Math.sin(elapsedSec * 7.5);
    for (let i = 0; i < gateVisuals.length; i++) {
      const gv = gateVisuals[i];
      if (raceActive && i === activeIndex) {
        gv.ledMat.emissive.set('#22ff88');
        gv.ledMat.color.set('#55ffaa');
        gv.ledMat.emissiveIntensity = 1.45 + pulse * 1.15;
      } else if (!raceActive && i === 0) {
        // Gentle welcome pulse on Start/Finish arch in free flight
        gv.ledMat.emissive.copy(gv.baseColor);
        gv.ledMat.color.copy(gv.baseColor);
        gv.ledMat.emissiveIntensity = 0.55 + pulse * 0.4;
      } else {
        gv.ledMat.emissive.copy(gv.baseColor);
        gv.ledMat.color.copy(gv.baseColor);
        gv.ledMat.emissiveIntensity = raceActive ? 0.14 : 0.25;
      }
    }
  }

  function updateAmbient(elapsedSec) {
    // Gentle breeze ripple on slalom flags and windsock
    for (let i = 0; i < flagMeshes.length; i++) {
      const fm = flagMeshes[i];
      fm.banner.rotation.y = Math.sin(elapsedSec * 3.1 + fm.phase) * 0.18;
    }
    sockPivot.rotation.y = -0.35 + Math.sin(elapsedSec * 1.4) * 0.18;
    sock.rotation.z = Math.sin(elapsedSec * 5.2) * 0.05;
  }

  function applyQuality(quality) {
    if (quality === 'low') {
      sunLight.castShadow = false;
      scene.fog.near = 60;
      scene.fog.far = 175;
      hills.visible = false;
    } else if (quality === 'medium') {
      sunLight.castShadow = true;
      sunLight.shadow.mapSize.set(1024, 1024);
      if (sunLight.shadow.map) { sunLight.shadow.map.dispose(); sunLight.shadow.map = null; }
      scene.fog.near = 70;
      scene.fog.far = 215;
      hills.visible = true;
    } else {
      sunLight.castShadow = true;
      sunLight.shadow.mapSize.set(2048, 2048);
      if (sunLight.shadow.map) { sunLight.shadow.map.dispose(); sunLight.shadow.map = null; }
      scene.fog.near = 78;
      scene.fog.far = 245;
      hills.visible = true;
    }
  }

  function dispose() {
    for (const d of disposables) {
      if (d && typeof d.dispose === 'function') d.dispose();
    }
  }

  return {
    sunLight,
    setActiveGate,
    updateAmbient,
    applyQuality,
    dispose,
  };
}
