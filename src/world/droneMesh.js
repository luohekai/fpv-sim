// Procedural 5-inch freestyle quadcopter mesh with carbon-fiber X frame,
// tilted FPV camera cage, brushless bell motors, spinning 3-blade props with
// RPM motion-blur discs, 6S LiPo battery pack, and status LED bar.

import * as THREE from 'three';

function makeCarbonTexture() {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#14171c';
  ctx.fillRect(0, 0, 64, 64);

  // Subtle 2x2 diagonal twill weave
  for (let y = 0; y < 64; y += 8) {
    for (let x = 0; x < 64; x += 8) {
      const diag = ((x + y) / 8) % 2 === 0;
      ctx.fillStyle = diag ? '#252b34' : '#181c22';
      ctx.fillRect(x, y, 7, 4);
      ctx.fillStyle = diag ? '#1a1f26' : '#2c333e';
      ctx.fillRect(x + 1, y + 4, 7, 4);
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeLipoTexture() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 64;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#1f2630';
  ctx.fillRect(0, 0, 128, 64);
  ctx.fillStyle = '#f29e24';
  ctx.fillRect(0, 0, 128, 12);
  ctx.fillStyle = '#17a7be';
  ctx.fillRect(0, 54, 128, 10);
  ctx.fillStyle = '#f1f5f9';
  ctx.font = '700 22px "Inter", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('6S 1300', 64, 34);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createDroneMesh() {
  const group = new THREE.Group();
  const disposables = [];
  const track = (obj) => { disposables.push(obj); return obj; };

  const carbonTex = track(makeCarbonTexture());
  const lipoTex = track(makeLipoTexture());

  const carbonMat = track(new THREE.MeshStandardMaterial({
    map: carbonTex,
    roughness: 0.42,
    metalness: 0.25,
  }));
  const aluMat = track(new THREE.MeshStandardMaterial({
    color: '#c2ccd6',
    roughness: 0.28,
    metalness: 0.85,
  }));
  const amberAnodizedMat = track(new THREE.MeshStandardMaterial({
    color: '#e5921c',
    roughness: 0.3,
    metalness: 0.72,
  }));
  const motorBellMat = track(new THREE.MeshStandardMaterial({
    color: '#252c36',
    roughness: 0.32,
    metalness: 0.78,
  }));
  const copperMat = track(new THREE.MeshStandardMaterial({
    color: '#b86c36',
    roughness: 0.42,
    metalness: 0.82,
  }));
  const frontPropMat = track(new THREE.MeshStandardMaterial({
    color: '#19bed6',
    roughness: 0.38,
    metalness: 0.08,
    transparent: true,
    opacity: 0.92,
  }));
  const rearPropMat = track(new THREE.MeshStandardMaterial({
    color: '#f29e24',
    roughness: 0.38,
    metalness: 0.08,
    transparent: true,
    opacity: 0.92,
  }));
  const ledMat = track(new THREE.MeshStandardMaterial({
    color: '#f5a623',
    emissive: new THREE.Color('#f5a623'),
    emissiveIntensity: 1.6,
    roughness: 0.2,
  }));

  // Bottom & top carbon plates
  const plateBottom = new THREE.Mesh(track(new THREE.BoxGeometry(0.056, 0.005, 0.145)), carbonMat);
  plateBottom.position.y = -0.012;
  plateBottom.castShadow = true;
  group.add(plateBottom);

  const plateTop = new THREE.Mesh(track(new THREE.BoxGeometry(0.050, 0.004, 0.132)), carbonMat);
  plateTop.position.y = 0.016;
  plateTop.castShadow = true;
  group.add(plateTop);

  // FC/ESC flight stack block between plates
  const stack = new THREE.Mesh(
    track(new THREE.BoxGeometry(0.036, 0.022, 0.036)),
    track(new THREE.MeshStandardMaterial({ color: '#1b2836', roughness: 0.6 })),
  );
  stack.position.y = 0.002;
  group.add(stack);

  // 4 anodized standoffs
  const standoffGeo = track(new THREE.CylinderGeometry(0.003, 0.003, 0.028, 8));
  for (const sx of [-0.021, 0.021]) {
    for (const sz of [-0.052, 0.052]) {
      const s = new THREE.Mesh(standoffGeo, amberAnodizedMat);
      s.position.set(sx, 0.002, sz);
      group.add(s);
    }
  }

  // 6S LiPo battery pack strapped on top
  const lipo = new THREE.Mesh(
    track(new THREE.BoxGeometry(0.042, 0.034, 0.082)),
    track(new THREE.MeshStandardMaterial({ map: lipoTex, roughness: 0.55 })),
  );
  lipo.position.set(0, 0.035, 0.012);
  lipo.castShadow = true;
  group.add(lipo);

  const strap = new THREE.Mesh(
    track(new THREE.BoxGeometry(0.046, 0.038, 0.016)),
    track(new THREE.MeshStandardMaterial({ color: '#12151a', roughness: 0.9 })),
  );
  strap.position.set(0, 0.035, 0.012);
  group.add(strap);

  // Forward FPV Camera cage tilted up by tiltDeg (body nose = -Z)
  const camPivot = new THREE.Group();
  camPivot.position.set(0, 0.005, -0.058);
  const camBody = new THREE.Mesh(
    track(new THREE.BoxGeometry(0.022, 0.022, 0.020)),
    motorBellMat,
  );
  camPivot.add(camBody);
  const camLens = new THREE.Mesh(
    track(new THREE.CylinderGeometry(0.0085, 0.0095, 0.012, 12)),
    track(new THREE.MeshStandardMaterial({ color: '#0c1118', roughness: 0.12, metalness: 0.6 })),
  );
  camLens.rotation.x = Math.PI / 2;
  camLens.position.z = -0.012;
  camPivot.add(camLens);
  group.add(camPivot);

  // Camera side aluminum plates (subtle orientation cues)
  const sidePlateGeo = track(new THREE.BoxGeometry(0.004, 0.028, 0.026));
  for (const sx of [-0.016, 0.016]) {
    const sp = new THREE.Mesh(sidePlateGeo, amberAnodizedMat);
    sp.position.set(sx, 0.004, -0.055);
    group.add(sp);
  }

  // Rear status LED bar + subtle VTX antenna whip
  const ledBar = new THREE.Mesh(track(new THREE.BoxGeometry(0.038, 0.008, 0.006)), ledMat);
  ledBar.position.set(0, 0.002, 0.072);
  group.add(ledBar);

  const antStem = new THREE.Mesh(
    track(new THREE.CylinderGeometry(0.0025, 0.003, 0.06, 8)),
    track(new THREE.MeshStandardMaterial({ color: '#181d24', roughness: 0.7 })),
  );
  antStem.position.set(0, 0.034, 0.080);
  antStem.rotation.x = -0.42;
  group.add(antStem);

  const antTip = new THREE.Mesh(
    track(new THREE.CylinderGeometry(0.009, 0.007, 0.016, 10)),
    amberAnodizedMat,
  );
  antTip.position.set(0, 0.062, 0.092);
  antTip.rotation.x = -0.42;
  group.add(antTip);

  // 4 Arms, Motors, 3-Blade Propellers & Blurred Discs
  // Matching Quad-X geometry: [FR, RR, FL, RL] -> map cleanly to motorRpm[0..3]
  const motorSpecs = [
    { x: 0.088, z: 0.088, isFront: false, dir: 1 },   // Rear Right
    { x: 0.088, z: -0.088, isFront: true, dir: -1 },  // Front Right
    { x: -0.088, z: 0.088, isFront: false, dir: -1 }, // Rear Left
    { x: -0.088, z: -0.088, isFront: true, dir: 1 },  // Front Left
  ];

  const armGeo = track(new THREE.BoxGeometry(0.145, 0.006, 0.014));
  const statorGeo = track(new THREE.CylinderGeometry(0.012, 0.012, 0.008, 12));
  const bellGeo = track(new THREE.CylinderGeometry(0.014, 0.014, 0.013, 14));
  const nutGeo = track(new THREE.CylinderGeometry(0.004, 0.0055, 0.008, 8));
  const bladeGeo = track(new THREE.BoxGeometry(0.066, 0.0018, 0.012));
  const blurDiscGeo = track(new THREE.CylinderGeometry(0.064, 0.064, 0.0015, 22));

  const propRefs = [];
  for (let i = 0; i < motorSpecs.length; i++) {
    const ms = motorSpecs[i];
    const armLen = Math.hypot(ms.x, ms.z);
    const armAngle = Math.atan2(ms.z, ms.x);
    const arm = new THREE.Mesh(armGeo, carbonMat);
    arm.position.set(ms.x * 0.5, -0.010, ms.z * 0.5);
    arm.rotation.y = -armAngle;
    arm.scale.x = armLen / 0.145;
    arm.castShadow = true;
    group.add(arm);

    const motorGroup = new THREE.Group();
    motorGroup.position.set(ms.x, 0.0, ms.z);

    const stator = new THREE.Mesh(statorGeo, copperMat);
    stator.position.y = -0.002;
    motorGroup.add(stator);

    const bell = new THREE.Mesh(bellGeo, motorBellMat);
    bell.position.y = 0.006;
    bell.castShadow = true;
    motorGroup.add(bell);

    // 3-blade prop hub
    const propPivot = new THREE.Group();
    propPivot.position.y = 0.015;
    const pMat = ms.isFront ? frontPropMat : rearPropMat;
    for (let b = 0; b < 3; b++) {
      const bladeWrap = new THREE.Group();
      bladeWrap.rotation.y = (b / 3) * Math.PI * 2;
      const blade = new THREE.Mesh(bladeGeo, pMat);
      blade.position.x = 0.032;
      blade.rotation.x = ms.dir * 0.22;
      bladeWrap.add(blade);
      propPivot.add(bladeWrap);
    }
    const nut = new THREE.Mesh(nutGeo, aluMat);
    nut.position.y = 0.003;
    propPivot.add(nut);
    motorGroup.add(propPivot);

    // Translucent motion-blur prop disc (scales visibility with RPM)
    const blurMat = track(new THREE.MeshBasicMaterial({
      color: ms.isFront ? '#5ce4f7' : '#ffcb74',
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
      side: THREE.DoubleSide,
    }));
    const blurDisc = new THREE.Mesh(blurDiscGeo, blurMat);
    blurDisc.position.y = 0.015;
    motorGroup.add(blurDisc);

    group.add(motorGroup);
    propRefs.push({ propPivot, blurMat, dir: ms.dir, angle: i * 0.8 });
  }

  function setCameraTilt(tiltDeg) {
    // Rotating around +X by +rad pitches local -Z (forward) UP toward +Y
    const clamped = Math.max(0, Math.min(55, Number(tiltDeg) || 0));
    camPivot.rotation.x = THREE.MathUtils.degToRad(clamped);
  }

  setCameraTilt(28);

  function update(physicsState, dtSec) {
    if (!physicsState) return;
    if (physicsState.position) {
      group.position.set(
        physicsState.position[0],
        physicsState.position[1],
        physicsState.position[2],
      );
    }
    if (physicsState.quaternion) {
      group.quaternion.set(
        physicsState.quaternion[0],
        physicsState.quaternion[1],
        physicsState.quaternion[2],
        physicsState.quaternion[3],
      );
    }

    // Rear LED status color
    if (physicsState.crashed) {
      ledMat.color.set('#e8483c');
      ledMat.emissive.set('#e8483c');
      ledMat.emissiveIntensity = 2.6;
    } else if (physicsState.armed) {
      ledMat.color.set('#1cd480');
      ledMat.emissive.set('#1cd480');
      ledMat.emissiveIntensity = 2.0;
    } else {
      ledMat.color.set('#f5a623');
      ledMat.emissive.set('#f5a623');
      ledMat.emissiveIntensity = 1.1;
    }

    const dt = Math.min(Math.max(dtSec || 0.016, 0), 0.05);
    const rpms = physicsState.motorRpm || [0, 0, 0, 0];
    const norms = physicsState.motorNormalized || [0, 0, 0, 0];
    for (let i = 0; i < propRefs.length; i++) {
      const p = propRefs[i];
      const rpm = Math.max(0, rpms[i] || 0);
      const norm = Math.max(0, Math.min(1, norms[i] || 0));
      // Visually alias-safe spin speed representing RPM clearly
      const visualOmega = Math.min(rpm * 0.032, 48);
      p.angle = (p.angle + p.dir * visualOmega * dt) % (Math.PI * 2);
      p.propPivot.rotation.y = p.angle;
      p.blurMat.opacity = norm > 0.04 ? Math.min(0.32, 0.05 + norm * 0.28) : 0.0;
    }
  }

  function dispose() {
    for (const d of disposables) {
      if (d && typeof d.dispose === 'function') d.dispose();
    }
  }

  return { group, setCameraTilt, update, dispose };
}
