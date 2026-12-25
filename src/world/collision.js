// Pure-JS track layout, analytical collision shapes, sphere-world resolver,
// and gate-crossing / lap timing tracker. Zero Three.js or DOM dependencies so
// physics and track invariants can be tested directly in Node.

export const SPAWN_POSE = Object.freeze({
  position: Object.freeze([0, 0.35, 18]),
  yawDeg: 0,
});

export const DRONE_RADIUS = 0.18;

export const ARENA_BOUNDS = Object.freeze({
  halfX: 82,
  halfZ: 82,
  ceilY: 85,
  turfHalfSize: 125,
  fenceHalfX: 74,
  fenceHalfZ: 74,
});

export const LAUNCH_PAD = Object.freeze({
  x: 0,
  z: 18,
  width: 6.4,
  depth: 6.4,
  height: 0.04,
});

function normalize2D(x, z) {
  const len = Math.hypot(x, z) || 1;
  return [x / len, z / len];
}

function yawFromNormal(nx, nz) {
  // Local forward is -Z: (-sin(yaw), 0, -cos(yaw)) = (nx, 0, nz)
  return Math.atan2(-nx, -nz);
}

function defineGate({ id, label, x, bottomY = 0, z, dirX, dirZ, width = 6.4, height = 4.4, style = 'arch', color = 'amber' }) {
  const [nx, nz] = normalize2D(dirX, dirZ);
  const yawRad = yawFromNormal(nx, nz);
  // right = normal x up (0, 1, 0) = (-nz, 0, nx)
  const rx = -nz;
  const rz = nx;
  return Object.freeze({
    id,
    label,
    x,
    bottomY,
    z,
    center: Object.freeze([x, bottomY + height * 0.5, z]),
    normal: Object.freeze([nx, 0, nz]),
    right: Object.freeze([rx, 0, rz]),
    yawRad,
    width,
    height,
    style,
    color,
    postRadius: style === 'hoop' ? 0.24 : 0.26,
  });
}

// 8-gate flowing clockwise FPV circuit:
// Spawn (0,0.35,18) -> Gate 1 -> Open Hangar -> Gate 2 -> NE Sweeper ->
// Elevated East Hoop -> SE Drop -> South Backstretch -> SW Hook -> Final Arch -> Gate 1
export const GATE_DEFS = Object.freeze([
  defineGate({ id: 1, label: 'START / FINISH', x: 0, bottomY: 0, z: 2, dirX: 0, dirZ: -1, width: 6.8, height: 4.5, style: 'arch', color: 'amber' }),
  defineGate({ id: 2, label: 'HANGAR EXIT', x: 0, bottomY: 0, z: -37, dirX: 0, dirZ: -1, width: 6.6, height: 4.4, style: 'arch', color: 'cyan' }),
  defineGate({ id: 3, label: 'NE SWEEPER', x: 24, bottomY: 0, z: -52, dirX: 0.9, dirZ: 0.44, width: 6.6, height: 4.4, style: 'arch', color: 'amber' }),
  defineGate({ id: 4, label: 'ELEVATED HOOP', x: 42, bottomY: 3.8, z: -20, dirX: 0, dirZ: 1, width: 6.2, height: 5.4, style: 'hoop', color: 'cyan' }),
  defineGate({ id: 5, label: 'SE STRAIGHT', x: 38, bottomY: 0, z: 16, dirX: -0.34, dirZ: 0.94, width: 6.6, height: 4.4, style: 'arch', color: 'amber' }),
  defineGate({ id: 6, label: 'SOUTH RETURN', x: 16, bottomY: 0, z: 44, dirX: -0.98, dirZ: 0.2, width: 6.6, height: 4.4, style: 'arch', color: 'cyan' }),
  defineGate({ id: 7, label: 'SW APEX', x: -14, bottomY: 0, z: 38, dirX: -0.55, dirZ: -0.835, width: 6.6, height: 4.4, style: 'arch', color: 'amber' }),
  defineGate({ id: 8, label: 'FINAL ARCH', x: -12, bottomY: 0, z: 14, dirX: 0.52, dirZ: -0.85, width: 6.6, height: 4.4, style: 'arch', color: 'cyan' }),
]);

// Open concrete fly-through hangar positioned cleanly between Gate 1 (z=2) and Gate 2 (z=-37)
export const HANGAR_DEF = Object.freeze({
  x: 0,
  z: -19,
  outerWidth: 16.0,
  depth: 14.0,
  innerHeight: 6.2,
  wallThickness: 0.75,
  roofThickness: 0.7,
  pillarDepth: 1.6,
});

// Iconic Split-S Dive Tower on the west infield for freestyle dives & power-loops
export const DIVE_TOWER_DEF = Object.freeze({
  x: -36,
  z: -10,
  width: 11.0,
  depth: 11.0,
  colSize: 0.75,
  lowerDeckY: 6.2,
  upperDeckY: 13.4,
  beamHeight: 0.65,
});

// Tall slalom racing flags for crisp speed sensation on straightaways & infield corners
export const SLALOM_FLAGS = Object.freeze([
  { x: 47.5, z: -6, color: 'amber', height: 4.4 },
  { x: 35.5, z: 2, color: 'cyan', height: 4.4 },
  { x: 46.5, z: 10, color: 'amber', height: 4.4 },
  { x: 27, z: 33, color: 'cyan', height: 4.0 },
  { x: -24, z: 22, color: 'amber', height: 4.2 },
  { x: -24, z: -30, color: 'cyan', height: 4.2 },
  { x: 11, z: -28, color: 'amber', height: 4.0 },
  { x: -11, z: -28, color: 'cyan', height: 4.0 },
  { x: 10, z: 18, color: 'amber', height: 3.6 },
]);

// Decorative concrete blocks / barriers framing corners outside racing line
export const CONCRETE_BLOCKS = Object.freeze([
  { x: 14, y: 0.45, z: -18, sx: 1.2, sy: 0.9, sz: 4.2, yawRad: 0.0 },
  { x: -14, y: 0.45, z: -18, sx: 1.2, sy: 0.9, sz: 4.2, yawRad: 0.0 },
  { x: 21, y: 0.5, z: 6, sx: 1.2, sy: 1.0, sz: 4.6, yawRad: 0.35 },
  { x: 21, y: 1.5, z: 6, sx: 1.0, sy: 1.0, sz: 3.0, yawRad: 0.35 },
  { x: -26, y: 0.45, z: 12, sx: 3.6, sy: 0.9, sz: 1.1, yawRad: 0.4 },
  { x: 26, y: 0.45, z: -34, sx: 3.8, sy: 0.9, sz: 1.1, yawRad: -0.6 },
]);

// Radio windsock / mast landmark on the infield (well clear of racing line)
export const WINDSOCK_MAST = Object.freeze({
  x: 19,
  z: -12,
  height: 7.4,
  poleRadius: 0.14,
});

// Deterministic pseudo-random generator for reproducible tree/bollard placement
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

export const PERIMETER_TREES = Object.freeze((() => {
  const rand = mulberry32(20260517);
  const trees = [];
  // Two staggered belts of conifers around the airfield perimeter
  const ringCount = 56;
  for (let i = 0; i < ringCount; i++) {
    const angle = (i / ringCount) * Math.PI * 2 + (rand() - 0.5) * 0.08;
    const baseDist = 83 + (i % 2) * 10 + rand() * 14;
    const x = Math.cos(angle) * baseDist;
    const z = Math.sin(angle) * baseDist;
    // Keep away from outer corners past turf
    if (Math.abs(x) > 112 || Math.abs(z) > 112) continue;
    const height = 7.5 + rand() * 6.5;
    const radius = 2.0 + rand() * 1.4;
    trees.push(Object.freeze({ x, z, height, radius, trunkRadius: 0.28 + rand() * 0.12 }));
  }
  return trees;
})());

export const PERIMETER_BOLLARDS = Object.freeze((() => {
  const list = [];
  const step = 12;
  const h = ARENA_BOUNDS.fenceHalfX;
  for (let p = -h; p <= h; p += step) {
    list.push(Object.freeze({ x: p, z: -h }));
    list.push(Object.freeze({ x: p, z: h }));
    if (Math.abs(p) < h) {
      list.push(Object.freeze({ x: -h, z: p }));
      list.push(Object.freeze({ x: h, z: p }));
    }
  }
  return list;
})());

/**
 * Builds the flat list of analytical collision shapes derived straight from the
 * shared track definition constants.
 */
export function buildCollisionShapes() {
  const shapes = [];

  const pushBox = (cx, cy, cz, hx, hy, hz, yawRad, restitution, friction, tag) => {
    const cosY = Math.cos(yawRad);
    const sinY = Math.sin(yawRad);
    const boundR = Math.hypot(hx, hy, hz);
    shapes.push({
      type: 'box',
      cx, cy, cz,
      hx, hy, hz,
      cosY, sinY,
      boundR,
      restitution,
      friction,
      tag,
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
      restitution,
      friction,
      tag,
    });
  };

  // Gates: left/right posts, top bar, and bottom sill (if elevated hoop)
  for (const g of GATE_DEFS) {
    const hw = g.width * 0.5;
    const postOffset = hw + g.postRadius * 0.72;
    const lx = g.x - g.right[0] * postOffset;
    const lz = g.z - g.right[2] * postOffset;
    const rx = g.x + g.right[0] * postOffset;
    const rz = g.z + g.right[2] * postOffset;

    if (g.style === 'hoop') {
      // Elevated hoop mounted on two slim ground legs + framed ring box sides
      pushCylinder(lx, lz, 0, g.bottomY + g.height + 0.3, 0.22, 0.42, 0.16, `gate-${g.id}-leg-l`);
      pushCylinder(rx, rz, 0, g.bottomY + g.height + 0.3, 0.22, 0.42, 0.16, `gate-${g.id}-leg-r`);
      // Top crossbar
      pushBox(g.x, g.bottomY + g.height + 0.2, g.z, hw + 0.35, 0.24, 0.28, g.yawRad, 0.45, 0.18, `gate-${g.id}-top`);
      // Bottom crossbar
      pushBox(g.x, g.bottomY - 0.16, g.z, hw + 0.35, 0.22, 0.28, g.yawRad, 0.45, 0.18, `gate-${g.id}-bot`);
    } else {
      // Standard racing arch gate (forgiving slightly slimmer hitbox than fabric visual)
      pushBox(lx, g.height * 0.5, lz, 0.24, g.height * 0.5, 0.36, g.yawRad, 0.46, 0.2, `gate-${g.id}-left`);
      pushBox(rx, g.height * 0.5, rz, 0.24, g.height * 0.5, 0.36, g.yawRad, 0.46, 0.2, `gate-${g.id}-right`);
      pushBox(g.x, g.height + 0.22, g.z, hw + 0.45, 0.24, 0.38, g.yawRad, 0.46, 0.2, `gate-${g.id}-top`);
    }
  }

  // Open Concrete Hangar (pillars + side walls with central side window portal + roof beams)
  {
    const H = HANGAR_DEF;
    const halfW = H.outerWidth * 0.5;
    const halfD = H.depth * 0.5;
    const wt = H.wallThickness * 0.5;
    const roofY = H.innerHeight + H.roofThickness * 0.5;

    // 4 heavy corner piers (full height)
    for (const sx of [-1, 1]) {
      const wx = H.x + sx * (halfW - wt);
      // Front & rear side walls leaving an open 5.2m center side window for freestyle shots
      const segLen = (H.depth - 5.2) * 0.5;
      pushBox(wx, H.innerHeight * 0.5, H.z - halfD + segLen * 0.5, wt, H.innerHeight * 0.5, segLen * 0.5, 0, 0.36, 0.2, 'hangar-wall');
      pushBox(wx, H.innerHeight * 0.5, H.z + halfD - segLen * 0.5, wt, H.innerHeight * 0.5, segLen * 0.5, 0, 0.36, 0.2, 'hangar-wall');
      // Low knee wall under side opening (y = 0..1.4m)
      pushBox(wx, 0.7, H.z, wt, 0.7, 2.6, 0, 0.36, 0.2, 'hangar-knee');
      // Header above side opening (y = 4.9..innerHeight)
      pushBox(wx, (4.9 + H.innerHeight) * 0.5, H.z, wt, (H.innerHeight - 4.9) * 0.5, 2.6, 0, 0.36, 0.2, 'hangar-header');
    }

    // 3 heavy overhead roof trusses + roof deck strips (leaving sunlit skylight strips!)
    pushBox(H.x, roofY, H.z - halfD + 1.2, halfW, H.roofThickness * 0.5, 1.2, 0, 0.36, 0.2, 'hangar-roof-n');
    pushBox(H.x, roofY, H.z, halfW, H.roofThickness * 0.5, 1.6, 0, 0.36, 0.2, 'hangar-roof-mid');
    pushBox(H.x, roofY, H.z + halfD - 1.2, halfW, H.roofThickness * 0.5, 1.2, 0, 0.36, 0.2, 'hangar-roof-s');
    // Side eaves linking roof beams
    for (const sx of [-1, 1]) {
      pushBox(H.x + sx * (halfW - 1.2), roofY, H.z, 1.2, H.roofThickness * 0.5, halfD, 0, 0.36, 0.2, 'hangar-eave');
    }
  }

  // Split-S Dive Tower (4 corner columns + lower & upper horizontal ring beams)
  {
    const T = DIVE_TOWER_DEF;
    const hw = T.width * 0.5;
    const hd = T.depth * 0.5;
    const hc = T.colSize * 0.5;
    const topY = T.upperDeckY + T.beamHeight * 0.5;

    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        pushBox(T.x + sx * (hw - hc), topY * 0.5, T.z + sz * (hd - hc), hc, topY * 0.5, hc, 0, 0.38, 0.18, 'tower-col');
      }
    }

    for (const deckY of [T.lowerDeckY, T.upperDeckY]) {
      const hb = T.beamHeight * 0.5;
      pushBox(T.x, deckY, T.z - hd + hc, hw, hb, hc, 0, 0.38, 0.18, 'tower-beam');
      pushBox(T.x, deckY, T.z + hd - hc, hw, hb, hc, 0, 0.38, 0.18, 'tower-beam');
      pushBox(T.x - hw + hc, deckY, T.z, hc, hb, hd, 0, 0.38, 0.18, 'tower-beam');
      pushBox(T.x + hw - hc, deckY, T.z, hc, hb, hd, 0, 0.38, 0.18, 'tower-beam');
    }
  }

  // Slalom racing flag poles
  for (const f of SLALOM_FLAGS) {
    pushCylinder(f.x, f.z, 0, f.height, 0.08, 0.5, 0.12, 'slalom-flag');
  }

  // Concrete corner blocks
  for (const b of CONCRETE_BLOCKS) {
    pushBox(b.x, b.y, b.z, b.sx * 0.5, b.sy * 0.5, b.sz * 0.5, b.yawRad, 0.34, 0.25, 'concrete-block');
  }

  // Windsock mast
  pushCylinder(WINDSOCK_MAST.x, WINDSOCK_MAST.z, 0, WINDSOCK_MAST.height, WINDSOCK_MAST.poleRadius, 0.4, 0.15, 'windsock-mast');

  // Perimeter bollards
  for (const p of PERIMETER_BOLLARDS) {
    pushCylinder(p.x, p.z, 0, 1.35, 0.18, 0.35, 0.2, 'bollard');
  }

  // Perimeter trees (firm trunks)
  for (const t of PERIMETER_TREES) {
    pushCylinder(t.x, t.z, 0, t.height * 0.55, t.trunkRadius, 0.35, 0.22, 'tree-trunk');
  }

  return shapes;
}

function resolveSphereBox(pos, radius, box, outContact) {
  const dx = pos[0] - box.cx;
  const dy = pos[1] - box.cy;
  const dz = pos[2] - box.cz;

  // Quick broadphase check
  const maxD = box.boundR + radius;
  if (dx * dx + dy * dy + dz * dz > maxD * maxD) return false;

  // Transform sphere center to box local space (rotate by -yaw)
  // World rotation by +yaw: x' = cos*x + sin*z, z' = -sin*x + cos*z
  // Inverse rotation by -yaw: lx = cos*dx - sin*dz, lz = sin*dx + cos*dz
  const lx = box.cosY * dx - box.sinY * dz;
  const ly = dy;
  const lz = box.sinY * dx + box.cosY * dz;

  // Clamp to box extents
  const cx = lx < -box.hx ? -box.hx : lx > box.hx ? box.hx : lx;
  const cy = ly < -box.hy ? -box.hy : ly > box.hy ? box.hy : ly;
  const cz = lz < -box.hz ? -box.hz : lz > box.hz ? box.hz : lz;

  const ox = lx - cx;
  const oy = ly - cy;
  const oz = lz - cz;
  const distSq = ox * ox + oy * oy + oz * oz;

  if (distSq >= radius * radius) return false;

  let lnx = 0;
  let lny = 0;
  let lnz = 0;
  let depth = 0;

  if (distSq > 1e-10) {
    const dist = Math.sqrt(distSq);
    lnx = ox / dist;
    lny = oy / dist;
    lnz = oz / dist;
    depth = radius - dist;
  } else {
    // Center is inside the box: push out along nearest face
    const px = box.hx - Math.abs(lx);
    const py = box.hy - Math.abs(ly);
    const pz = box.hz - Math.abs(lz);
    if (px <= py && px <= pz) {
      lnx = lx >= 0 ? 1 : -1;
      depth = px + radius;
    } else if (py <= pz) {
      lny = ly >= 0 ? 1 : -1;
      depth = py + radius;
    } else {
      lnz = lz >= 0 ? 1 : -1;
      depth = pz + radius;
    }
  }

  // Rotate local normal back to world space (+yaw)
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
  const radialSq = dx * dx + dz * dz;
  const radialDist = Math.sqrt(radialSq);

  if (radialDist <= cyl.radius) {
    // Above/below cap or strictly inside column
    if (pos[1] >= cyl.yMax) {
      const depth = radius - oy;
      if (depth <= 0) return false;
      outContact.nx = 0; outContact.ny = 1; outContact.nz = 0;
      outContact.depth = depth;
    } else if (pos[1] <= cyl.yMin) {
      const depth = radius + oy;
      if (depth <= 0) return false;
      outContact.nx = 0; outContact.ny = -1; outContact.nz = 0;
      outContact.depth = depth;
    } else {
      const topDist = cyl.yMax - pos[1];
      const botDist = pos[1] - cyl.yMin;
      const sideDist = cyl.radius - radialDist;
      if (sideDist <= topDist && sideDist <= botDist) {
        if (radialDist > 1e-6) {
          outContact.nx = dx / radialDist; outContact.ny = 0; outContact.nz = dz / radialDist;
        } else {
          outContact.nx = 1; outContact.ny = 0; outContact.nz = 0;
        }
        outContact.depth = sideDist + radius;
      } else if (topDist <= botDist) {
        outContact.nx = 0; outContact.ny = 1; outContact.nz = 0;
        outContact.depth = topDist + radius;
      } else {
        outContact.nx = 0; outContact.ny = -1; outContact.nz = 0;
        outContact.depth = botDist + radius;
      }
    }
    outContact.restitution = cyl.restitution;
    outContact.friction = cyl.friction;
    return true;
  }

  // Outside cylinder side radius: closest point on outer rim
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
  // Suppress micro-bouncing when resting gently on ground / horizontal deck
  const effRestitution = (ny > 0.7 && impactSpeed < 1.6) ? 0.0 : restitution;

  const vtx = vel[0] - vn * nx;
  const vty = vel[1] - vn * ny;
  const vtz = vel[2] - vn * nz;

  const newVn = -vn * effRestitution;
  const damp = ny > 0.7 && impactSpeed < 1.0 ? Math.max(0, 1 - friction * 1.4) : (1 - friction);
  vel[0] = vtx * damp + nx * newVn;
  vel[1] = vty * damp + ny * newVn;
  vel[2] = vtz * damp + nz * newVn;

  // Settle tiny jitter on ground
  if (ny > 0.7 && Math.abs(vel[1]) < 0.04) vel[1] = 0;
  if (ny > 0.7 && impactSpeed < 0.6) {
    const hSpeed = Math.hypot(vel[0], vel[2]);
    if (hSpeed < 0.08) {
      vel[0] = 0;
      vel[2] = 0;
      if (angVel) {
        angVel[0] *= 0.8;
        angVel[1] *= 0.8;
        angVel[2] *= 0.8;
      }
    }
  }

  // Realistic angular kick from tangential friction on hard impacts
  if (angVel && impactSpeed > 1.2) {
    const kick = Math.min(impactSpeed * 0.42, 7.5);
    // Torque axis proportional to n x v_tangent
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

  if (onImpact && impactSpeed > 0.9) {
    onImpact(impactSpeed, contact);
  }
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Creates a fast collision resolver function bound to the shared track shapes.
 */
export function createCollisionResolver({
  crashDamage = false,
  droneRadius = DRONE_RADIUS,
  shapes = null,
  bounds = ARENA_BOUNDS,
  spawnPose = SPAWN_POSE,
  onImpact = null,
} = {}) {
  const activeShapes = shapes || buildCollisionShapes();
  const activeBounds = bounds || ARENA_BOUNDS;
  const fallbackPos = spawnPose?.position || SPAWN_POSE.position;
  const contact = { nx: 0, ny: 0, nz: 0, depth: 0, restitution: 0.25, friction: 0.2 };
  const wrapper = { pos: null, vel: null, angVel: null, raw: null };

  return function resolveCollision(mutablePhysicsState) {
    if (!mutablePhysicsState || !mutablePhysicsState.position || !mutablePhysicsState.velocity) return;

    const pos = mutablePhysicsState.position;
    const vel = mutablePhysicsState.velocity;
    const angVel = mutablePhysicsState.angularVelocity || null;
    wrapper.pos = pos;
    wrapper.vel = vel;
    wrapper.angVel = angVel;
    wrapper.raw = mutablePhysicsState;

    // Guard against upstream NaN propagation
    if (!Number.isFinite(pos[0]) || !Number.isFinite(pos[1]) || !Number.isFinite(pos[2])) {
      pos[0] = fallbackPos[0];
      pos[1] = fallbackPos[1];
      pos[2] = fallbackPos[2];
      vel[0] = 0; vel[1] = 0; vel[2] = 0;
      return;
    }

    // Two solver passes handle sharp corners cleanly without jitter
    for (let iter = 0; iter < 2; iter++) {
      // Ground plane y = 0
      if (pos[1] < droneRadius) {
        contact.nx = 0; contact.ny = 1; contact.nz = 0;
        contact.depth = droneRadius - pos[1];
        contact.restitution = 0.22;
        contact.friction = 0.30;
        applyContactResponse(wrapper, contact, crashDamage, iter === 0 ? onImpact : null);
      }

      // Arena perimeter bounds & ceiling
      if (pos[0] < -activeBounds.halfX + droneRadius) {
        contact.nx = 1; contact.ny = 0; contact.nz = 0;
        contact.depth = -activeBounds.halfX + droneRadius - pos[0];
        contact.restitution = 0.4; contact.friction = 0.15;
        applyContactResponse(wrapper, contact, crashDamage, iter === 0 ? onImpact : null);
      } else if (pos[0] > activeBounds.halfX - droneRadius) {
        contact.nx = -1; contact.ny = 0; contact.nz = 0;
        contact.depth = pos[0] - (activeBounds.halfX - droneRadius);
        contact.restitution = 0.4; contact.friction = 0.15;
        applyContactResponse(wrapper, contact, crashDamage, iter === 0 ? onImpact : null);
      }

      if (pos[2] < -activeBounds.halfZ + droneRadius) {
        contact.nx = 0; contact.ny = 0; contact.nz = 1;
        contact.depth = -activeBounds.halfZ + droneRadius - pos[2];
        contact.restitution = 0.4; contact.friction = 0.15;
        applyContactResponse(wrapper, contact, crashDamage, iter === 0 ? onImpact : null);
      } else if (pos[2] > activeBounds.halfZ - droneRadius) {
        contact.nx = 0; contact.ny = 0; contact.nz = -1;
        contact.depth = pos[2] - (activeBounds.halfZ - droneRadius);
        contact.restitution = 0.4; contact.friction = 0.15;
        applyContactResponse(wrapper, contact, crashDamage, iter === 0 ? onImpact : null);
      }

      if (pos[1] > activeBounds.ceilY - droneRadius) {
        contact.nx = 0; contact.ny = -1; contact.nz = 0;
        contact.depth = pos[1] - (activeBounds.ceilY - droneRadius);
        contact.restitution = 0.2; contact.friction = 0.05;
        applyContactResponse(wrapper, contact, false, null);
      }

      // Obstacles
      for (let i = 0; i < activeShapes.length; i++) {
        const s = activeShapes[i];
        const hit = s.type === 'box'
          ? resolveSphereBox(pos, droneRadius, s, contact)
          : resolveSphereCylinder(pos, droneRadius, s, contact);
        if (hit) {
          applyContactResponse(wrapper, contact, crashDamage, iter === 0 ? onImpact : null);
        }
      }
    }
  };
}

/**
 * Pure-JS forward plane-crossing test against a single gate's opening rectangle.
 */
export function testGateForwardCrossing(prevPos, currPos, gate, margin = 0.18) {
  if (!prevPos || !currPos || !gate) return false;
  const [cx, cy, cz] = gate.center;
  const [nx, ny, nz] = gate.normal;

  const d0 = (prevPos[0] - cx) * nx + (prevPos[1] - cy) * ny + (prevPos[2] - cz) * nz;
  const d1 = (currPos[0] - cx) * nx + (currPos[1] - cy) * ny + (currPos[2] - cz) * nz;

  // Must cross from negative/on-plane side strictly into positive (forward) side
  if (!(d0 <= 0 && d1 > 0)) return false;

  const denom = d1 - d0;
  if (denom < 1e-8) return false;
  const t = -d0 / denom;

  const hx = prevPos[0] + (currPos[0] - prevPos[0]) * t;
  const hy = prevPos[1] + (currPos[1] - prevPos[1]) * t;
  const hz = prevPos[2] + (currPos[2] - prevPos[2]) * t;

  const u = (hx - cx) * gate.right[0] + (hz - cz) * gate.right[2];
  const v = hy - cy;

  return (
    Math.abs(u) <= gate.width * 0.5 + margin &&
    Math.abs(v) <= gate.height * 0.5 + margin
  );
}

/**
 * Stateful time-trial & lap timer driven by consecutive drone positions.
 */
export function createGateTracker(gates = GATE_DEFS) {
  let active = false;
  let currentGateIndex = 0;
  let lap = 1;
  let totalLaps = 3;
  let lapStartTimeSec = null;
  let currentLapTimeSec = 0;
  let lastLapTimeSec = null;
  let bestLapTimeSec = null;

  function getRaceState(gateJustPassed = false, lapJustCompleted = false) {
    return {
      active,
      currentGateIndex,
      totalGates: gates.length,
      lap,
      totalLaps,
      currentLapTimeSec,
      lastLapTimeSec,
      bestLapTimeSec,
      gateJustPassed,
      lapJustCompleted,
    };
  }

  function startTimeTrial({ totalLaps: laps = 3 } = {}) {
    active = true;
    currentGateIndex = 0;
    lap = 1;
    totalLaps = Math.max(1, Math.round(laps));
    lapStartTimeSec = null;
    currentLapTimeSec = 0;
    lastLapTimeSec = null;
    return getRaceState(false, false);
  }

  function stopTimeTrial() {
    active = false;
    currentGateIndex = 0;
    currentLapTimeSec = 0;
    lapStartTimeSec = null;
    return getRaceState(false, false);
  }

  function checkGateProgress(prevPos, currPos, simTimeSec = 0) {
    if (!active) {
      return getRaceState(false, false);
    }

    if (lapStartTimeSec === null) {
      lapStartTimeSec = simTimeSec;
    }
    currentLapTimeSec = Math.max(0, simTimeSec - lapStartTimeSec);

    let gateJustPassed = false;
    let lapJustCompleted = false;

    const targetGate = gates[currentGateIndex];
    if (testGateForwardCrossing(prevPos, currPos, targetGate)) {
      gateJustPassed = true;
      if (currentGateIndex >= gates.length - 1) {
        // Completed a full lap
        lapJustCompleted = true;
        lastLapTimeSec = currentLapTimeSec;
        if (bestLapTimeSec === null || lastLapTimeSec < bestLapTimeSec) {
          bestLapTimeSec = lastLapTimeSec;
        }

        if (lap >= totalLaps) {
          active = false;
          currentGateIndex = 0;
        } else {
          lap += 1;
          currentGateIndex = 0;
          lapStartTimeSec = simTimeSec;
          currentLapTimeSec = 0;
        }
      } else {
        currentGateIndex += 1;
      }
    }

    return getRaceState(gateJustPassed, lapJustCompleted);
  }

  return {
    startTimeTrial,
    stopTimeTrial,
    checkGateProgress,
    getRaceState: () => getRaceState(false, false),
  };
}
