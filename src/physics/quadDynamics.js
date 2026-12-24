/**
 * Pure-JS 6DOF quadcopter rigid-body simulator running on a fixed 1000 Hz timestep.
 * Zero external dependencies and zero DOM APIs.
 */

import {
  GRAVITY,
  RAD2DEG,
  clamp,
  lerp,
  quatCopy,
  quatFromYawDeg,
  quatIntegrateBody,
  quatInvRotateVec3,
  quatNormalize,
  quatRotateVec3,
  quatSlerp,
  quatToEulerDeg,
  vec3Copy,
  vec3Length,
  vec3Lerp,
} from './math3d.js';
import { DEFAULT_QUAD_PARAMS, FEEL_PRESETS, deepClone, deepMerge } from './presets.js';
import { createFlightController, resolveDampingConfig } from './flightController.js';

const FIXED_DT = 0.001; // 1000 Hz physics loop
const MAX_FRAME_DT = 0.05; // Clamp frame hitch delta to 50 ms
const TWO_PI = Math.PI * 2;
const RPM_TO_RAD = TWO_PI / 60;
const RAD_TO_RPM = 60 / TWO_PI;

// Motor reaction-torque signs around body +Y axis:
// m1 (RR, CCW): -1, m2 (FR, CW): +1, m3 (RL, CW): +1, m4 (FL, CCW): -1
const MOTOR_SPIN_DIR = [-1, 1, 1, -1];
// Motor XY/XZ position signs [sx, sz] multiplied by armHalfSpan
const MOTOR_POS_SIGN = [
  [1, 1], // m1 Rear Right (+X, +Z)
  [1, -1], // m2 Front Right (+X, -Z)
  [-1, 1], // m3 Rear Left (-X, +Z)
  [-1, -1], // m4 Front Left (-X, -Z)
];

// Piecewise-linear 6S LiPo open-circuit cell voltage curve vs SoC [0..1]
const LIPO_OCV_CURVE = [
  [0.0, 3.2],
  [0.05, 3.5],
  [0.15, 3.68],
  [0.35, 3.78],
  [0.6, 3.88],
  [0.85, 4.06],
  [1.0, 4.2],
];

function socToCellVoltage(soc01, cellFull = 4.2, cellEmpty = 3.2) {
  const s = clamp(soc01, 0, 1);
  for (let i = 1; i < LIPO_OCV_CURVE.length; i++) {
    const [s1, v1] = LIPO_OCV_CURVE[i];
    if (s <= s1) {
      const [s0, v0] = LIPO_OCV_CURVE[i - 1];
      const t = (s - s0) / (s1 - s0);
      const rawV = lerp(v0, v1, t);
      // Scale cleanly if custom cellFull/cellEmpty configured
      const norm = (rawV - 3.2) / (4.2 - 3.2);
      return cellEmpty + norm * (cellFull - cellEmpty);
    }
  }
  return cellFull;
}

export function createQuadSimulator(initialParams = {}) {
  const params = deepClone(DEFAULT_QUAD_PARAMS);
  deepMerge(params, initialParams);

  const fc = createFlightController();

  // Mutable internal physics state (exposed directly to collisionResolver each substep)
  const internalState = {
    position: [0, 0.35, 0],
    velocity: [0, 0, 0],
    quaternion: [0, 0, 0, 1],
    angularVelocity: [0, 0, 0], // body frame rad/s [wx, wy, wz]
    crashed: false,
    crashSpeedMs: 0,
  };

  // Previous substep snapshot for smooth render interpolation
  const prevPos = [0, 0.35, 0];
  const prevVel = [0, 0, 0];
  const prevQuat = [0, 0, 0, 1];
  const prevOmega = [0, 0, 0];

  // Dynamic actuator & battery state
  const motorOmega = [0, 0, 0, 0]; // rad/s
  const motorNormalized = [0, 0, 0, 0];
  const prevMotorOmega = [0, 0, 0, 0];
  const lastTargetRateDeg = [0, 0, 0];

  let batteryVoltage = params.battery.cells * params.battery.cellFullVoltage;
  let batteryCurrentAmps = 0;
  let mahUsed = 0;
  let socPct = 100;

  let accumulator = 0;
  let simTimeSec = 0;
  let lastArmed = false;
  let lastFlightMode = 'acro';
  let lastGForce = 1.0;

  // Scratch vectors to minimize GC overhead at 1000 Hz
  const velBody = [0, 0, 0];
  const dragBody = [0, 0, 0];
  const thrustBody = [0, 0, 0];
  const forceBody = [0, 0, 0];
  const forceWorld = [0, 0, 0];
  const torqueBody = [0, 0, 0];
  const properAccelWorld = [0, GRAVITY, 0];

  function reset(pose = { position: [0, 0.35, 0], yawDeg: 0 }) {
    const pos = pose?.position || [0, 0.35, 0];
    const yawDeg = Number(pose?.yawDeg ?? 0);

    internalState.position[0] = Number(pos[0] ?? 0);
    internalState.position[1] = Number(pos[1] ?? 0.35);
    internalState.position[2] = Number(pos[2] ?? 0);
    internalState.velocity[0] = 0;
    internalState.velocity[1] = 0;
    internalState.velocity[2] = 0;
    quatFromYawDeg(yawDeg, internalState.quaternion);
    internalState.angularVelocity[0] = 0;
    internalState.angularVelocity[1] = 0;
    internalState.angularVelocity[2] = 0;
    internalState.crashed = false;
    internalState.crashSpeedMs = 0;

    vec3Copy(prevPos, internalState.position);
    vec3Copy(prevVel, internalState.velocity);
    quatCopy(prevQuat, internalState.quaternion);
    vec3Copy(prevOmega, internalState.angularVelocity);

    for (let i = 0; i < 4; i++) {
      motorOmega[i] = 0;
      prevMotorOmega[i] = 0;
      motorNormalized[i] = 0;
    }

    lastTargetRateDeg[0] = lastTargetRateDeg[1] = lastTargetRateDeg[2] = 0;

    const batt = params.battery;
    mahUsed = 0;
    socPct = 100;
    batteryVoltage = batt.cells * batt.cellFullVoltage;
    batteryCurrentAmps = 0;
    accumulator = 0;
    simTimeSec = 0;
    lastArmed = false;
    lastGForce = 1.0;
    fc.reset();

    return buildState(1.0);
  }

  function setParams(patch) {
    if (!patch || typeof patch !== 'object') return;
    deepMerge(params, patch);
    if (params.dampingFeel !== undefined) {
      params.dampingFeel = clamp(Number(params.dampingFeel), 0, 1);
    }
    // Keep battery voltage synced cleanly if idle and battery params updated
    if (patch.battery && batteryCurrentAmps < 0.5) {
      const batt = params.battery;
      const soc01 = clamp(1 - mahUsed / Math.max(1, batt.capacityMah), 0, 1);
      batteryVoltage = batt.cells * socToCellVoltage(soc01, batt.cellFullVoltage, batt.cellEmptyVoltage);
    }
  }

  function getParams() {
    return deepClone(params);
  }

  function applyPreset(presetKey) {
    const preset = FEEL_PRESETS[presetKey];
    if (!preset) return false;
    const { label, description, ...patch } = preset;
    setParams(patch);
    return true;
  }

  function stepSubstep(controlFrame, collisionResolver) {
    // Save previous substep for interpolation
    vec3Copy(prevPos, internalState.position);
    vec3Copy(prevVel, internalState.velocity);
    quatCopy(prevQuat, internalState.quaternion);
    vec3Copy(prevOmega, internalState.angularVelocity);

    const armed = Boolean(controlFrame?.armed) && !internalState.crashed;
    lastArmed = armed;
    lastFlightMode = String(controlFrame?.flightMode || 'acro').toLowerCase();

    const mass = Math.max(0.1, Number(params.mass));
    const inertia = params.inertia || [0.0035, 0.0055, 0.0030];
    const Ixx = Math.max(1e-4, inertia[0]);
    const Iyy = Math.max(1e-4, inertia[1]);
    const Izz = Math.max(1e-4, inertia[2]);
    const L = Math.max(0.03, Number(params.armHalfSpan ?? 0.078));
    const propR = Math.max(0.02, Number(params.propRadius ?? 0.0635));
    const propDiam = propR * 2;
    const propPitch = Math.max(0.02, Number(params.propPitch ?? 0.114));
    const jRotor = Math.max(0, Number(params.rotorInertia ?? 1.5e-5));
    const thrustScale = Math.max(0.1, Number(params.thrustScale ?? 1.0));
    const kT = Number(params.kT ?? 1.05e-6) * thrustScale;
    const kQ = Number(params.kQ ?? 1.28e-8) * thrustScale;
    const kv = Number(params.kv ?? 1950);
    const loadedFactor = clamp(Number(params.loadedRpmFactor ?? 0.85), 0.5, 1.0);
    const dampingCfg = resolveDampingConfig(params);

    const batt = params.battery;
    const cells = Math.max(1, batt.cells ?? 6);
    const capacityMah = Math.max(100, batt.capacityMah ?? 1300);
    const rInt = Math.max(0.001, batt.internalResistanceOhm ?? 0.028);
    const etaMotor = clamp(batt.motorEfficiency ?? 0.82, 0.3, 0.98);
    const iNoLoad = Math.max(0, batt.noLoadCurrentPerMotor ?? 0.25);
    const iAvionics = Math.max(0, batt.avionicsCurrentAmps ?? 0.35);

    const soc01 = clamp(1 - mahUsed / capacityMah, 0, 1);
    const cellOcv = socToCellVoltage(soc01, batt.cellFullVoltage ?? 4.2, batt.cellEmptyVoltage ?? 3.2);
    const packOcv = cells * cellOcv;

    // Effective loaded max rotor angular velocity at current sagged pack voltage
    const omegaMaxVoltage = Math.max(0, kv * Math.max(batteryVoltage, 0) * loadedFactor * RPM_TO_RAD);
    const omegaRef = Math.max(100, kv * packOcv * loadedFactor * RPM_TO_RAD);

    let meanMotorNorm = 0;
    for (let i = 0; i < 4; i++) {
      meanMotorNorm += motorNormalized[i];
    }
    meanMotorNorm *= 0.25;

    const effectiveControl = armed
      ? controlFrame
      : { throttle: 0, roll: 0, pitch: 0, yaw: 0, armed: false, flightMode: lastFlightMode };

    const fcOut = fc.update(
      effectiveControl,
      internalState.angularVelocity,
      internalState.quaternion,
      meanMotorNorm,
      params,
      dampingCfg,
      FIXED_DT
    );
    lastTargetRateDeg[0] = fcOut.targetRateDeg[0];
    lastTargetRateDeg[1] = fcOut.targetRateDeg[1];
    lastTargetRateDeg[2] = fcOut.targetRateDeg[2];

    const tauUp = Math.max(0.005, Number(params.tauUp ?? 0.025) * dampingCfg.motorSmoothScale);
    const tauDown = Math.max(0.005, Number(params.tauDown ?? 0.035) * dampingCfg.motorSmoothScale);
    const tauBrake = 0.04;

    // Velocity in body frame for inflow & anisotropic drag
    quatInvRotateVec3(velBody, internalState.quaternion, internalState.velocity);
    const vHorizWorld = Math.sqrt(
      internalState.velocity[0] * internalState.velocity[0] +
        internalState.velocity[2] * internalState.velocity[2]
    );

    // Smooth Cheeseman-Bennett ground effect below 2 * prop diameter
    const alt = internalState.position[1];
    let geFactor = 1.0;
    if (alt >= 0 && alt < 2 * propDiam) {
      const hEff = Math.max(alt, 0.09);
      const ratio = propR / (4 * hEff);
      const rawGe = clamp(1 / Math.max(0.5, 1 - ratio * ratio), 1.0, 1.32);
      const fade = clamp(1 - alt / (2 * propDiam), 0, 1);
      geFactor = 1 + (rawGe - 1) * fade * fade;
    }

    // Prop-wash turbulence during rapid vertical descent at low horizontal speed
    let washStrength = 0;
    if (params.propWashEnabled && armed && internalState.velocity[1] < -1.0) {
      const descentFactor = clamp((-velBody[1] - 1.5) / 6.0, 0, 1);
      const lowHorizFactor = clamp(1 - vHorizWorld / 10.0, 0, 1);
      washStrength = descentFactor * lowHorizFactor;
    }

    let totalThrust = 0;
    let totalCurrent = armed ? iAvionics : iAvionics * 0.35;
    let tauX = 0;
    let tauY = 0;
    let tauZ = 0;
    let sumOmega = 0;
    let netRotorH = 0;

    for (let i = 0; i < 4; i++) {
      prevMotorOmega[i] = motorOmega[i];
      const targetOmega = armed ? fcOut.motorCmd[i] * omegaMaxVoltage : 0;
      const tau = !armed ? tauBrake : targetOmega >= motorOmega[i] ? tauUp : tauDown;
      const alpha = FIXED_DT / (tau + FIXED_DT);
      motorOmega[i] += alpha * (targetOmega - motorOmega[i]);
      if (!armed && motorOmega[i] < 1.0) motorOmega[i] = 0;

      const dOmegaDt = (motorOmega[i] - prevMotorOmega[i]) / FIXED_DT;
      const w = motorOmega[i];
      sumOmega += w;
      motorNormalized[i] = clamp(w / omegaRef, 0, 1.2);

      // Cut thrust immediately when disarmed so free-fall matches pure gravity
      let thrust = 0;
      let aeroQ = 0;
      if (armed) {
        const w2 = w * w;
        const vPitch = Math.max(5.0, w * (propPitch / TWO_PI));
        const advanceRatio = velBody[1] / vPitch;
        const inflowMult =
          velBody[1] >= 0
            ? clamp(1 - 0.55 * advanceRatio, 0.25, 1.0)
            : clamp(1 - 0.22 * advanceRatio, 1.0, 1.12);

        let washThrustMult = 1.0;
        if (washStrength > 0) {
          washThrustMult = 1 - 0.1 * washStrength * (0.5 + 0.5 * Math.sin(simTimeSec * 42 + i * 1.7));
        }

        thrust = kT * w2 * inflowMult * geFactor * washThrustMult;
        aeroQ = kQ * w2;

        const pMech = aeroQ * w;
        totalCurrent += iNoLoad + pMech / (Math.max(batteryVoltage, 12.0) * etaMotor);
      }

      totalThrust += thrust;
      const [sx, sz] = MOTOR_POS_SIGN[i];
      // r x F where r = (sx*L, 0, sz*L) and F = (0, thrust, 0):
      //   tau_x = -sz * L * thrust
      //   tau_z = +sx * L * thrust
      tauX += -sz * L * thrust;
      tauZ += sx * L * thrust;

      // Reaction torque from aerodynamic drag + rotor angular acceleration inertia
      const spinDir = MOTOR_SPIN_DIR[i];
      tauY += spinDir * (aeroQ + jRotor * dOmegaDt);
      // Spin angular momentum along body +Y is opposite reaction torque sign
      netRotorH += -spinDir * jRotor * w;
    }

    // Update 6S LiPo battery voltage sag & mAh drain
    batteryCurrentAmps = clamp(totalCurrent, 0, 220);
    const targetBattV = clamp(packOcv - batteryCurrentAmps * rInt, cells * 2.8, cells * 4.22);
    const battAlpha = FIXED_DT / (0.008 + FIXED_DT);
    batteryVoltage += battAlpha * (targetBattV - batteryVoltage);
    mahUsed += (batteryCurrentAmps * 1000) * (FIXED_DT / 3600);
    socPct = clamp((1 - mahUsed / capacityMah) * 100, 0, 100);

    // Deterministic prop-wash wobble torque during rapid vertical descent
    if (washStrength > 0) {
      const washTorqueScale = mass * GRAVITY * 0.045 * washStrength;
      tauX += washTorqueScale * (0.65 * Math.sin(simTimeSec * 53.0) + 0.35 * Math.cos(simTimeSec * 89.0));
      tauZ += washTorqueScale * (0.65 * Math.cos(simTimeSec * 61.0) + 0.35 * Math.sin(simTimeSec * 97.0));
    }

    // Anisotropic 3-axis body/disc aerodynamic drag in body frame
    const linScale = dampingCfg.linearDragScale;
    const rotorDragFactor = clamp(sumOmega / (4 * 1500), 0, 2.5);
    const cLinX = (0.03 + 0.06 * rotorDragFactor) * linScale;
    const cLinY = (0.008 + 0.025 * rotorDragFactor) * linScale;
    const cLinZ = (0.03 + 0.06 * rotorDragFactor) * linScale;
    const kQuadX = 0.011 * linScale;
    const kQuadY = (armed ? 0.018 : 0.011) * linScale;
    const kQuadZ = 0.01 * linScale;

    dragBody[0] = -(cLinX * velBody[0] + kQuadX * Math.abs(velBody[0]) * velBody[0]);
    dragBody[1] = -(cLinY * velBody[1] + kQuadY * Math.abs(velBody[1]) * velBody[1]);
    dragBody[2] = -(cLinZ * velBody[2] + kQuadZ * Math.abs(velBody[2]) * velBody[2]);

    thrustBody[0] = 0;
    thrustBody[1] = totalThrust;
    thrustBody[2] = 0;

    forceBody[0] = thrustBody[0] + dragBody[0];
    forceBody[1] = thrustBody[1] + dragBody[1];
    forceBody[2] = thrustBody[2] + dragBody[2];

    quatRotateVec3(forceWorld, internalState.quaternion, forceBody);

    // Proper acceleration (specific force) for accelerometer G-force telemetry
    properAccelWorld[0] = forceWorld[0] / mass;
    properAccelWorld[1] = forceWorld[1] / mass;
    properAccelWorld[2] = forceWorld[2] / mass;
    lastGForce = vec3Length(properAccelWorld) / GRAVITY;

    // Translational semi-implicit Euler integration
    const ax = properAccelWorld[0];
    const ay = properAccelWorld[1] - GRAVITY;
    const az = properAccelWorld[2];

    internalState.velocity[0] += ax * FIXED_DT;
    internalState.velocity[1] += ay * FIXED_DT;
    internalState.velocity[2] += az * FIXED_DT;

    internalState.position[0] += internalState.velocity[0] * FIXED_DT;
    internalState.position[1] += internalState.velocity[1] * FIXED_DT;
    internalState.position[2] += internalState.velocity[2] * FIXED_DT;

    // Rotational dynamics: aerodynamic damping + rotor gyroscopic precession + Euler coupling
    const wx = internalState.angularVelocity[0];
    const wy = internalState.angularVelocity[1];
    const wz = internalState.angularVelocity[2];

    const c1 = dampingCfg.rotDampingC1;
    const c2 = dampingCfg.rotDampingC2;
    const yawDampMult = 1.25;

    torqueBody[0] = tauX - (c1 * wx + c2 * Math.abs(wx) * wx) - wz * netRotorH;
    torqueBody[1] = tauY - (c1 * wy + c2 * Math.abs(wy) * wy) * yawDampMult;
    torqueBody[2] = tauZ - (c1 * wz + c2 * Math.abs(wz) * wz) + wx * netRotorH;

    // Euler's rigid body equations for diagonal inertia [Ixx, Iyy, Izz]
    const dWx = (torqueBody[0] - (Izz - Iyy) * wy * wz) / Ixx;
    const dWy = (torqueBody[1] - (Ixx - Izz) * wz * wx) / Iyy;
    const dWz = (torqueBody[2] - (Iyy - Ixx) * wx * wy) / Izz;

    internalState.angularVelocity[0] = clamp(wx + dWx * FIXED_DT, -60, 60);
    internalState.angularVelocity[1] = clamp(wy + dWy * FIXED_DT, -60, 60);
    internalState.angularVelocity[2] = clamp(wz + dWz * FIXED_DT, -60, 60);

    // Exact exponential-map quaternion integration
    quatIntegrateBody(internalState.quaternion, internalState.quaternion, internalState.angularVelocity, FIXED_DT);

    // Invoke external analytical collision resolver each 1000 Hz substep
    if (typeof collisionResolver === 'function') {
      collisionResolver(internalState);
      quatNormalize(internalState.quaternion);
    }

    simTimeSec += FIXED_DT;
  }

  function buildState(alpha = 1.0) {
    const t = clamp(alpha, 0, 1);
    const pos = vec3Lerp([0, 0, 0], prevPos, internalState.position, t);
    const vel = vec3Lerp([0, 0, 0], prevVel, internalState.velocity, t);
    const quat = quatSlerp([0, 0, 0, 1], prevQuat, internalState.quaternion, t);
    const omega = vec3Lerp([0, 0, 0], prevOmega, internalState.angularVelocity, t);
    const speedMs = vec3Length(vel);
    const cells = Math.max(1, params.battery.cells ?? 6);

    return {
      position: pos,
      velocity: vel,
      quaternion: quat,
      angularVelocity: omega,
      targetRateDeg: [lastTargetRateDeg[0], lastTargetRateDeg[1], lastTargetRateDeg[2]],
      actualRateDeg: [omega[0] * RAD2DEG, omega[1] * RAD2DEG, omega[2] * RAD2DEG],
      eulerDeg: quatToEulerDeg(quat),
      motorRpm: [
        motorOmega[0] * RAD_TO_RPM,
        motorOmega[1] * RAD_TO_RPM,
        motorOmega[2] * RAD_TO_RPM,
        motorOmega[3] * RAD_TO_RPM,
      ],
      motorNormalized: [
        motorNormalized[0],
        motorNormalized[1],
        motorNormalized[2],
        motorNormalized[3],
      ],
      speedMs,
      speedKmh: speedMs * 3.6,
      altitudeM: pos[1],
      gForce: lastGForce,
      battery: {
        voltage: batteryVoltage,
        cellVoltage: batteryVoltage / cells,
        currentAmps: batteryCurrentAmps,
        mahUsed,
        socPct,
      },
      armed: lastArmed,
      flightMode: lastFlightMode,
      crashed: Boolean(internalState.crashed),
      crashSpeedMs: Number(internalState.crashSpeedMs || 0),
      simTimeSec,
    };
  }

  function step(dtSec, controlFrame = {}, collisionResolver) {
    const dtClamped = Number.isFinite(dtSec) ? clamp(dtSec, 0, MAX_FRAME_DT) : 0;
    accumulator += dtClamped;

    while (accumulator >= FIXED_DT - 1e-12) {
      stepSubstep(controlFrame, collisionResolver);
      accumulator -= FIXED_DT;
      if (accumulator < 0) accumulator = 0;
    }

    const alpha = clamp(accumulator / FIXED_DT, 0, 1);
    return buildState(alpha);
  }

  function getState() {
    return buildState(1.0);
  }

  // Initialize cleanly
  reset();

  return {
    reset,
    setParams,
    getParams,
    applyPreset,
    step,
    getState,
  };
}
