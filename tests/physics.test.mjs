import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_QUAD_PARAMS,
  FEEL_PRESETS,
  evaluateRateDegPerSec,
  sampleRateCurve,
  computeMaxRateDeg,
  createQuadSimulator,
} from '../src/physics/index.js';

function approxEqual(actual, expected, tol, message) {
  assert.ok(
    Math.abs(actual - expected) <= tol,
    `${message ? message + ': ' : ''}expected ${actual} to be within ${tol} of ${expected}`
  );
}

test('1. Free-fall gravity when unarmed in air matches g ≈ 9.80665 m/s^2', () => {
  const sim = createQuadSimulator();
  sim.reset({ position: [0, 50, 0], yawDeg: 0 });

  // First 0.25s: minimal aerodynamic drag, very close to ideal g
  const dt = 1 / 60;
  for (let i = 0; i < 15; i++) {
    const s = sim.step(dt, { armed: false, throttle: 1.0, roll: 0, pitch: 0, yaw: 0, flightMode: 'acro' });
    assert.equal(s.armed, false);
    assert.equal(s.motorRpm[0], 0);
  }
  const s = sim.getState();
  const elapsed = s.simTimeSec;
  const measuredG = -s.velocity[1] / elapsed;
  approxEqual(measuredG, 9.80665, 0.2, 'free-fall acceleration');
  assert.ok(s.gForce < 0.05, `expected near-zero proper G in free-fall, got ${s.gForce}`);
});

test('2. Hover throttle sits cleanly in 0.22..0.38 and keeps vertical velocity near zero', () => {
  const sim = createQuadSimulator();

  function measureVyAtThrottle(thr) {
    sim.reset({ position: [0, 20, 0], yawDeg: 0 }); // well above ground effect
    for (let i = 0; i < 60; i++) {
      sim.step(1 / 60, { armed: true, throttle: thr, roll: 0, pitch: 0, yaw: 0, flightMode: 'acro' });
    }
    return sim.getState().velocity[1];
  }

  // Binary search equilibrium hover throttle
  let lo = 0.05;
  let hi = 0.65;
  for (let iter = 0; iter < 18; iter++) {
    const mid = 0.5 * (lo + hi);
    const vy = measureVyAtThrottle(mid);
    if (vy < 0) lo = mid;
    else hi = mid;
  }
  const hoverThrottle = 0.5 * (lo + hi);
  const hoverVy = measureVyAtThrottle(hoverThrottle);

  assert.ok(
    hoverThrottle >= 0.22 && hoverThrottle <= 0.38,
    `hover throttle ${hoverThrottle.toFixed(4)} must be within [0.22, 0.38]`
  );
  approxEqual(hoverVy, 0, 0.15, 'vertical velocity at hover throttle');
});

test('3. Full-throttle climb acceleration exceeds 65 m/s^2 (~9:1 TWR)', () => {
  const sim = createQuadSimulator();
  sim.reset({ position: [0, 10, 0], yawDeg: 0 });

  let maxAccel = 0;
  let prevVy = 0;
  const dt = 0.01;
  for (let i = 0; i < 30; i++) {
    const s = sim.step(dt, { armed: true, throttle: 1.0, roll: 0, pitch: 0, yaw: 0, flightMode: 'acro' });
    const a = (s.velocity[1] - prevVy) / dt;
    if (a > maxAccel) maxAccel = a;
    prevVy = s.velocity[1];
  }

  assert.ok(maxAccel > 65, `expected peak vertical climb accel > 65 m/s^2, got ${maxAccel.toFixed(2)}`);
});

test('4. Actual & Betaflight rates match Betaflight Configurator reference within <1%', () => {
  // Reference points from Betaflight src/main/fc/rc.c applyActualRates (center=70, max=670, expo=0.5)
  const actualAxis = { centerSensitivity: 70, maxRate: 670, expo: 0.5 };
  const actualRef = [
    [0.0, 0.0],
    [0.1, 10.0],
    [0.25, 36.32],
    [0.5, 114.69],
    [0.75, 274.64],
    [1.0, 670.0],
    [-1.0, -670.0],
  ];
  for (const [stick, expected] of actualRef) {
    const got = evaluateRateDegPerSec(stick, actualAxis, 'actual');
    const tol = Math.max(0.25, Math.abs(expected) * 0.01);
    approxEqual(got, expected, tol, `Actual rate stick=${stick}`);
  }
  approxEqual(computeMaxRateDeg(actualAxis, 'actual'), 670, 0.01, 'Actual max rate');

  // Verify center slope (sensitivity at small deflection) matches 70 deg/s per unit stick
  const eps = 1e-4;
  const actualCenterSlope = evaluateRateDegPerSec(eps, actualAxis, 'actual') / eps;
  approxEqual(actualCenterSlope, 70, 0.7, 'Actual center slope');

  // Reference points from Betaflight src/main/fc/rc.c applyBetaflightRates (rcRate=1.0, superRate=0.70, rcExpo=0.0)
  const bfAxis = { rcRate: 1.0, superRate: 0.7, rcExpo: 0.0 };
  const bfRef = [
    [0.0, 0.0],
    [0.1, 21.51],
    [0.25, 60.61],
    [0.5, 153.85],
    [0.75, 315.79],
    [0.9, 486.49],
    [1.0, 666.67],
    [-0.5, -153.85],
  ];
  for (const [stick, expected] of bfRef) {
    const got = evaluateRateDegPerSec(stick, bfAxis, 'betaflight');
    const tol = Math.max(0.25, Math.abs(expected) * 0.01);
    approxEqual(got, expected, tol, `Betaflight rate stick=${stick}`);
  }
  approxEqual(computeMaxRateDeg(bfAxis, 'betaflight'), 666.6667, 0.5, 'Betaflight max rate');

  // Verify Betaflight rcExpo center slope: 200 * rcRate * (1 - rcExpo)
  const bfExpoAxis = { rcRate: 1.0, superRate: 0.7, rcExpo: 0.3 };
  const bfCenterSlope = evaluateRateDegPerSec(eps, bfExpoAxis, 'betaflight') / eps;
  approxEqual(bfCenterSlope, 140, 1.4, 'Betaflight center slope with expo=0.3');

  // Verify curve sampling contract
  const curve = sampleRateCurve(actualAxis, 'actual', 101);
  assert.equal(curve.length, 101);
  approxEqual(curve[0].stick, -1, 1e-9);
  approxEqual(curve[50].stick, 0, 1e-9);
  approxEqual(curve[100].stick, 1, 1e-9);
  approxEqual(curve[100].dps, 670, 1e-6);
});

test('5. Right-handed Y-up control signs: roll right -> +vx, pitch forward -> -vz, yaw right -> +X nose turn', () => {
  // Roll right -> banks right wing down (omega.z < 0) -> accelerates +vx
  {
    const sim = createQuadSimulator();
    sim.reset({ position: [0, 20, 0], yawDeg: 0 });
    for (let i = 0; i < 30; i++) {
      sim.step(0.01, { armed: true, throttle: 0.45, roll: 1, pitch: 0, yaw: 0, flightMode: 'angle' });
    }
    const s = sim.getState();
    assert.ok(s.velocity[0] > 1.0, `roll right should produce +vx, got ${s.velocity[0]}`);
    assert.ok(s.eulerDeg.roll < -5, `roll right should give negative YXZ roll, got ${s.eulerDeg.roll}`);
  }

  // Pitch forward -> nose (-Z) down (omega.x < 0) -> accelerates -vz
  {
    const sim = createQuadSimulator();
    sim.reset({ position: [0, 20, 0], yawDeg: 0 });
    for (let i = 0; i < 30; i++) {
      sim.step(0.01, { armed: true, throttle: 0.45, roll: 0, pitch: 1, yaw: 0, flightMode: 'angle' });
    }
    const s = sim.getState();
    assert.ok(s.velocity[2] < -1.0, `pitch forward should produce -vz, got ${s.velocity[2]}`);
    assert.ok(s.eulerDeg.pitch < -5, `pitch forward should give negative YXZ pitch, got ${s.eulerDeg.pitch}`);
  }

  // Yaw right -> nose rotates clockwise toward +X (omega.y < 0, eulerDeg.yaw decreases)
  {
    const sim = createQuadSimulator();
    sim.reset({ position: [0, 20, 0], yawDeg: 0 });
    for (let i = 0; i < 20; i++) {
      sim.step(0.01, { armed: true, throttle: 0.35, roll: 0, pitch: 0, yaw: 1, flightMode: 'acro' });
    }
    const s = sim.getState();
    assert.ok(s.angularVelocity[1] < -2.0, `yaw right should give negative omega.y, got ${s.angularVelocity[1]}`);
    assert.ok(s.eulerDeg.yaw < -10, `yaw right should decrease yawDeg toward +X, got ${s.eulerDeg.yaw}`);
    // Verify forward vector (0, 0, -1) rotated by quaternion has +X component
    const [qx, qy, qz, qw] = s.quaternion;
    const noseX = -2 * (qx * qz + qy * qw);
    assert.ok(noseX > 0.15, `yaw right should rotate nose (-Z) toward +X, got noseX=${noseX}`);
  }
});

test('6. Angle mode self-levels and clamps tilt to maxAngleDeg', () => {
  const sim = createQuadSimulator({ maxAngleDeg: 40 });
  sim.reset({ position: [0, 25, 0], yawDeg: 0 });

  for (let i = 0; i < 150; i++) {
    sim.step(0.01, { armed: true, throttle: 0.45, roll: 1, pitch: 0, yaw: 0, flightMode: 'angle' });
  }
  const banked = sim.getState();
  approxEqual(Math.abs(banked.eulerDeg.roll), 40, 2.5, 'Angle mode maxAngleDeg clamp');

  // Release stick -> quad returns cleanly to level
  for (let i = 0; i < 150; i++) {
    sim.step(0.01, { armed: true, throttle: 0.35, roll: 0, pitch: 0, yaw: 0, flightMode: 'angle' });
  }
  const leveled = sim.getState();
  assert.ok(Math.abs(leveled.eulerDeg.roll) < 1.5, `expected self-level roll near 0, got ${leveled.eulerDeg.roll}`);
  assert.ok(Math.abs(leveled.eulerDeg.pitch) < 1.5, `expected self-level pitch near 0, got ${leveled.eulerDeg.pitch}`);
});

test('7. 6S LiPo battery sags under load and drains mAh vs 25.2V idle', () => {
  const sim = createQuadSimulator();
  const idle = sim.reset({ position: [0, 10, 0], yawDeg: 0 });
  approxEqual(idle.battery.voltage, 25.2, 0.01, '6S full idle voltage');
  approxEqual(idle.battery.cellVoltage, 4.2, 0.01, '6S full cell voltage');
  assert.equal(idle.battery.socPct, 100);

  for (let i = 0; i < 50; i++) {
    sim.step(0.01, { armed: true, throttle: 1.0, roll: 0, pitch: 0, yaw: 0, flightMode: 'acro' });
  }
  const loaded = sim.getState();
  assert.ok(
    loaded.battery.voltage < idle.battery.voltage - 2.0,
    `expected significant voltage sag (>2V drop), idle=${idle.battery.voltage}, loaded=${loaded.battery.voltage}`
  );
  assert.ok(loaded.battery.currentAmps > 80, `expected high full-throttle current, got ${loaded.battery.currentAmps}`);
  assert.ok(loaded.battery.mahUsed > 10, `expected mAh drain under punch, got ${loaded.battery.mahUsed}`);
  assert.ok(loaded.battery.socPct < 100, `expected SoC < 100%, got ${loaded.battery.socPct}`);
});

test('8. Monotonic angular decay speedup as dampingFeel increases from 0 to 1', () => {
  const levels = [0.0, 0.25, 0.5, 0.75, 1.0];
  const activeTimes = [];
  const passiveTimes = [];

  for (const d of levels) {
    // Active acro stick-release test
    {
      const sim = createQuadSimulator({ dampingFeel: d });
      sim.reset({ position: [0, 50, 0], yawDeg: 0 });
      for (let i = 0; i < 40; i++) {
        sim.step(0.01, { armed: true, throttle: 0.4, roll: 1, pitch: 0, yaw: 0, flightMode: 'acro' });
      }
      const peak = Math.abs(sim.getState().angularVelocity[2]);
      assert.ok(peak > 8.0, `expected strong spin-up at d=${d}, got ${peak} rad/s`);
      let t10 = null;
      for (let ms = 1; ms <= 1500; ms++) {
        const s = sim.step(0.001, { armed: true, throttle: 0.4, roll: 0, pitch: 0, yaw: 0, flightMode: 'acro' });
        if (Math.abs(s.angularVelocity[2]) <= 0.1 * peak) {
          t10 = ms;
          break;
        }
      }
      assert.ok(t10 !== null, `active decay failed to reach 10% at d=${d}`);
      activeTimes.push(t10);
    }

    // Passive rotational drag decay test (motors cut after spin-up)
    {
      const sim = createQuadSimulator({ dampingFeel: d });
      sim.reset({ position: [0, 50, 0], yawDeg: 0 });
      for (let i = 0; i < 40; i++) {
        sim.step(0.01, { armed: true, throttle: 0.4, roll: 1, pitch: 0, yaw: 0, flightMode: 'acro' });
      }
      const peak = Math.abs(sim.getState().angularVelocity[2]);
      let t10 = null;
      for (let ms = 1; ms <= 3000; ms++) {
        const s = sim.step(0.001, { armed: false, throttle: 0, roll: 0, pitch: 0, yaw: 0, flightMode: 'acro' });
        if (Math.abs(s.angularVelocity[2]) <= 0.1 * peak) {
          t10 = ms;
          break;
        }
      }
      assert.ok(t10 !== null, `passive decay failed to reach 10% at d=${d}`);
      passiveTimes.push(t10);
    }
  }

  for (let i = 1; i < levels.length; i++) {
    assert.ok(
      activeTimes[i] < activeTimes[i - 1],
      `active decay time must strictly decrease: d=${levels[i - 1]}(${activeTimes[i - 1]}ms) vs d=${levels[i]}(${activeTimes[i]}ms)`
    );
    assert.ok(
      passiveTimes[i] < passiveTimes[i - 1],
      `passive decay time must strictly decrease: d=${levels[i - 1]}(${passiveTimes[i - 1]}ms) vs d=${levels[i]}(${passiveTimes[i]}ms)`
    );
  }
});

test('9. Horizon mode blends angle/acro and Airmode preserves zero-throttle authority', () => {
  // Horizon: full deflection exceeds maxAngleDeg (flips freely), center stick self-levels
  {
    const sim = createQuadSimulator({ maxAngleDeg: 50 });
    sim.reset({ position: [0, 30, 0], yawDeg: 0 });
    let maxRollAbs = 0;
    for (let i = 0; i < 60; i++) {
      const s = sim.step(0.01, { armed: true, throttle: 0.45, roll: 1, pitch: 0, yaw: 0, flightMode: 'horizon' });
      maxRollAbs = Math.max(maxRollAbs, Math.abs(s.eulerDeg.roll));
    }
    assert.ok(maxRollAbs > 100, `horizon full deflection should roll past maxAngleDeg, got ${maxRollAbs}`);

    for (let i = 0; i < 150; i++) {
      sim.step(0.01, { armed: true, throttle: 0.4, roll: 0, pitch: 0, yaw: 0, flightMode: 'horizon' });
    }
    const leveled = sim.getState();
    assert.ok(Math.abs(leveled.eulerDeg.roll) < 2.0, `horizon centered should self-level, got ${leveled.eulerDeg.roll}`);
  }

  // Airmode ON vs OFF at throttle = 0, full roll stick
  {
    const simOn = createQuadSimulator({ airmode: true });
    simOn.reset({ position: [0, 50, 0], yawDeg: 0 });
    for (let i = 0; i < 20; i++) {
      simOn.step(0.01, { armed: true, throttle: 0.0, roll: 1, pitch: 0, yaw: 0, flightMode: 'acro' });
    }
    const sOn = simOn.getState();
    const spreadOn = Math.max(...sOn.motorNormalized) - Math.min(...sOn.motorNormalized);

    const simOff = createQuadSimulator({ airmode: false });
    simOff.reset({ position: [0, 50, 0], yawDeg: 0 });
    for (let i = 0; i < 20; i++) {
      simOff.step(0.01, { armed: true, throttle: 0.0, roll: 1, pitch: 0, yaw: 0, flightMode: 'acro' });
    }
    const sOff = simOff.getState();
    const spreadOff = Math.max(...sOff.motorNormalized) - Math.min(...sOff.motorNormalized);

    assert.ok(spreadOn > 0.15, `airmode ON should preserve differential thrust at thr=0, got spread=${spreadOn}`);
    assert.ok(Math.abs(sOn.actualRateDeg[2]) > 200, `airmode ON should command strong roll rate at thr=0, got ${sOn.actualRateDeg[2]}`);
    assert.ok(spreadOff < 0.05, `airmode OFF should have minimal authority at thr=0, got spread=${spreadOff}`);
  }
});

test('10. API contracts: exports, presets, dt clamp, collisionResolver, and prop-wash toggle', () => {
  // Check default params & presets exist
  assert.equal(DEFAULT_QUAD_PARAMS.dampingFeel, 0.25);
  assert.deepEqual(Object.keys(FEEL_PRESETS).sort(), ['beginner', 'cinematic', 'freestyle', 'racing']);

  const sim = createQuadSimulator();
  assert.equal(sim.applyPreset('cinematic'), true);
  assert.equal(sim.getParams().dampingFeel, FEEL_PRESETS.cinematic.dampingFeel);
  sim.setParams({ dampingAdvanced: { rcSmoothingMs: 5 } });
  assert.equal(sim.getParams().dampingAdvanced.rcSmoothingMs, 5);

  // Verify fixed-timestep substep clamping (dtSec=1.0 clamped to 0.05 -> 50 substeps)
  sim.reset({ position: [0, 10, 0], yawDeg: 0 });
  let resolverCalls = 0;
  const s = sim.step(1.0, { armed: false, throttle: 0 }, (internal) => {
    resolverCalls++;
    if (internal.position[1] < 9.99) {
      internal.position[1] = 9.99;
      internal.velocity[1] = 0;
      internal.crashed = true;
      internal.crashSpeedMs = 12.3;
    }
  });
  assert.equal(resolverCalls, 50, 'dtSec > 0.05 must clamp to 50 x 0.001s substeps');
  assert.equal(s.crashed, true);
  approxEqual(s.crashSpeedMs, 12.3, 1e-6);
  approxEqual(s.position[1], 9.99, 1e-6);

  // Verify deterministic prop-wash creates wobble when enabled vs smooth descent when disabled
  const runDescent = (propWashEnabled) => {
    const dSim = createQuadSimulator({ propWashEnabled });
    dSim.reset({ position: [0, 100, 0], yawDeg: 0 });
    // Enter fast descent
    for (let i = 0; i < 100; i++) {
      dSim.step(0.01, { armed: true, throttle: 0.05, roll: 0, pitch: 0, yaw: 0, flightMode: 'acro' });
    }
    const st = dSim.getState();
    return Math.hypot(st.actualRateDeg[0], st.actualRateDeg[2]);
  };
  const wobbleOn = runDescent(true);
  const wobbleOff = runDescent(false);
  assert.ok(wobbleOn > wobbleOff + 0.5, `propWashEnabled should induce descent wobble: on=${wobbleOn}, off=${wobbleOff}`);
});
