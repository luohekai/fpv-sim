/**
 * Betaflight-inspired FPV flight controller:
 * - Acro, Angle, and Horizon flight modes
 * - Actual & Betaflight rates
 * - Damping Feel mapping + advanced overrides
 * - Derivative-on-measurement D-term, feedforward, TPA, and Airmode mixer
 */

import {
  DEG2RAD,
  RAD2DEG,
  clamp,
  extractYawRad,
  quatConjugate,
  quatFromAxisAngle,
  quatMultiply,
} from './math3d.js';
import { evaluateRateDegPerSec } from './rates.js';

const X_AXIS = [1, 0, 0];
const Y_AXIS = [0, 1, 0];
const Z_AXIS = [0, 0, 1];

/**
 * Derive effective damping parameters from master `dampingFeel` (0..1)
 * and `dampingAdvanced` multipliers/overrides.
 */
export function resolveDampingConfig(params) {
  const d = clamp(Number(params.dampingFeel ?? 0.25), 0, 1);
  const adv = params.dampingAdvanced || {};

  const rotMult = Math.max(0.05, Number(adv.rotDampingScale ?? 1.0));
  const linMult = Math.max(0.05, Number(adv.linearDragScale ?? 1.0));
  const motMult = Math.max(0.1, Number(adv.motorSmoothScale ?? 1.0));
  const dTermMult = Math.max(0.0, Number(adv.dTermScale ?? 1.0));

  const hasRcOverride =
    adv.rcSmoothingMs !== null &&
    adv.rcSmoothingMs !== undefined &&
    adv.rcSmoothingMs !== '' &&
    Number.isFinite(Number(adv.rcSmoothingMs));

  return {
    dampingFeel: d,
    // Rotational aerodynamic damping (linear c1 + quadratic c2) increases strongly with d
    rotDampingC1: (0.002 + 0.026 * d) * rotMult,
    rotDampingC2: (0.00025 + 0.0028 * d) * rotMult,
    // Linear/disc drag scale: 1.0x at d=0 -> 1.6x at d=1
    linearDragScale: (1.0 + 0.6 * d) * linMult,
    // Motor lag smoothing scale: 1.0x at d=0 -> 1.3x at d=1
    motorSmoothScale: (1.0 + 0.3 * d) * motMult,
    // D-term gain scale: 1.0x at d=0 -> 1.4x at d=1
    dTermScale: (1.0 + 0.4 * d) * dTermMult,
    // Active P-lock stiffness scales smoothly with dampingFeel (soft/loose at 0, crisp locked-in at 1)
    pLockScale: 0.52 + 1.45 * d,
    // RC smoothing filter constant: 0 ms at d=0 -> 16 ms at d=1
    rcSmoothingMs: hasRcOverride ? clamp(Number(adv.rcSmoothingMs), 0, 60) : 16 * d,
  };
}

export function createFlightController() {
  const integral = [0, 0, 0];
  const prevOmega = [0, 0, 0];
  const filteredDGyro = [0, 0, 0];
  const smoothedTarget = [0, 0, 0];
  const prevTarget = [0, 0, 0];
  const lastTargetRateDeg = [0, 0, 0];
  const motorCmd = [0, 0, 0, 0];

  // Scratch quaternions (avoid GC allocations at 1000 Hz)
  const qYaw = [0, 0, 0, 1];
  const qPitch = [0, 0, 0, 1];
  const qRoll = [0, 0, 0, 1];
  const qTemp = [0, 0, 0, 1];
  const qDesired = [0, 0, 0, 1];
  const qConj = [0, 0, 0, 1];
  const qErr = [0, 0, 0, 1];
  const angleErr = [0, 0, 0];
  const rawTarget = [0, 0, 0];
  const pidOut = [0, 0, 0];
  const rawMix = [0, 0, 0, 0];

  let prevSaturated = false;

  function reset() {
    integral[0] = integral[1] = integral[2] = 0;
    prevOmega[0] = prevOmega[1] = prevOmega[2] = 0;
    filteredDGyro[0] = filteredDGyro[1] = filteredDGyro[2] = 0;
    smoothedTarget[0] = smoothedTarget[1] = smoothedTarget[2] = 0;
    prevTarget[0] = prevTarget[1] = prevTarget[2] = 0;
    lastTargetRateDeg[0] = lastTargetRateDeg[1] = lastTargetRateDeg[2] = 0;
    motorCmd[0] = motorCmd[1] = motorCmd[2] = motorCmd[3] = 0;
    prevSaturated = false;
  }

  /**
   * Compute shortest-arc body-frame tilt error from current quaternion to desired
   * yaw-preserving roll/pitch attitude.
   */
  function computeAngleError(outErr, qCurrent, rollStick, pitchStick, maxAngleRad) {
    const yawRad = extractYawRad(qCurrent);
    // Right-handed Y-up: +rollStick (right) -> -roll around +Z; +pitchStick (forward) -> -pitch around +X
    const targetPitchRad = -pitchStick * maxAngleRad;
    const targetRollRad = -rollStick * maxAngleRad;

    quatFromAxisAngle(qYaw, Y_AXIS, yawRad);
    quatFromAxisAngle(qPitch, X_AXIS, targetPitchRad);
    quatFromAxisAngle(qRoll, Z_AXIS, targetRollRad);

    quatMultiply(qTemp, qPitch, qRoll);
    quatMultiply(qDesired, qYaw, qTemp);
    quatConjugate(qConj, qCurrent);
    quatMultiply(qErr, qConj, qDesired);

    // Ensure shortest arc
    if (qErr[3] < 0) {
      qErr[0] = -qErr[0];
      qErr[1] = -qErr[1];
      qErr[2] = -qErr[2];
      qErr[3] = -qErr[3];
    }

    const vLen = Math.sqrt(qErr[0] * qErr[0] + qErr[1] * qErr[1] + qErr[2] * qErr[2]);
    if (vLen > 1e-8) {
      const angle = 2 * Math.atan2(vLen, qErr[3]);
      const scale = angle / vLen;
      outErr[0] = qErr[0] * scale;
      outErr[1] = qErr[1] * scale;
      outErr[2] = qErr[2] * scale;
    } else {
      outErr[0] = 0;
      outErr[1] = 0;
      outErr[2] = 0;
    }
  }

  /**
   * Execute one 1000 Hz flight-controller step.
   * Returns { motorCmd: [m1,m2,m3,m4], targetRateDeg: [rx,ry,rz] } (reused internal arrays).
   */
  function update(controlFrame, omegaBody, quaternion, meanMotorNorm, params, dampingCfg, dt) {
    const armed = Boolean(controlFrame?.armed);
    if (!armed) {
      integral[0] = integral[1] = integral[2] = 0;
      prevOmega[0] = omegaBody[0];
      prevOmega[1] = omegaBody[1];
      prevOmega[2] = omegaBody[2];
      filteredDGyro[0] = filteredDGyro[1] = filteredDGyro[2] = 0;
      smoothedTarget[0] = smoothedTarget[1] = smoothedTarget[2] = 0;
      prevTarget[0] = prevTarget[1] = prevTarget[2] = 0;
      lastTargetRateDeg[0] = lastTargetRateDeg[1] = lastTargetRateDeg[2] = 0;
      motorCmd[0] = motorCmd[1] = motorCmd[2] = motorCmd[3] = 0;
      prevSaturated = false;
      return { motorCmd, targetRateDeg: lastTargetRateDeg };
    }

    const throttle = clamp(Number(controlFrame?.throttle ?? 0), 0, 1);
    const rollStick = clamp(Number(controlFrame?.roll ?? 0), -1, 1);
    const pitchStick = clamp(Number(controlFrame?.pitch ?? 0), -1, 1);
    const yawStick = clamp(Number(controlFrame?.yaw ?? 0), -1, 1);
    const mode = String(controlFrame?.flightMode || 'acro').toLowerCase();

    const rateType = params.rateType || 'actual';
    const rates = params.rates || {};
    const pid = params.pid || {};
    const maxAngleRad = clamp(Number(params.maxAngleDeg ?? 55), 5, 85) * DEG2RAD;
    const maxAngleRateRad = Number(pid.maxAngleRateDeg ?? 480) * DEG2RAD;
    const angleKp = Number(pid.angleKp ?? 8.5);
    const airmode = Boolean(params.airmode);
    const idle = clamp(Number(params.idleThrottle ?? 0.035), 0.01, 0.12);

    // Acro target body angular rates (right-handed Y-up signs)
    const acroWx = -evaluateRateDegPerSec(pitchStick, rates.pitch, rateType) * DEG2RAD;
    const acroWy = -evaluateRateDegPerSec(yawStick, rates.yaw, rateType) * DEG2RAD;
    const acroWz = -evaluateRateDegPerSec(rollStick, rates.roll, rateType) * DEG2RAD;

    if (mode === 'angle') {
      computeAngleError(angleErr, quaternion, rollStick, pitchStick, maxAngleRad);
      rawTarget[0] = clamp(angleKp * angleErr[0], -maxAngleRateRad, maxAngleRateRad);
      rawTarget[1] = acroWy;
      rawTarget[2] = clamp(angleKp * angleErr[2], -maxAngleRateRad, maxAngleRateRad);
    } else if (mode === 'horizon') {
      computeAngleError(angleErr, quaternion, rollStick, pitchStick, maxAngleRad);
      const angleWx = clamp(angleKp * angleErr[0], -maxAngleRateRad, maxAngleRateRad);
      const angleWz = clamp(angleKp * angleErr[2], -maxAngleRateRad, maxAngleRateRad);
      const deflection = clamp(Math.max(Math.abs(rollStick), Math.abs(pitchStick)), 0, 1);
      // Smooth Betaflight-style blend: angle near center, pure acro at full stick
      const blend = Math.pow(deflection, 1.5);
      rawTarget[0] = angleWx + (acroWx - angleWx) * blend;
      rawTarget[1] = acroWy;
      rawTarget[2] = angleWz + (acroWz - angleWz) * blend;
    } else {
      // Acro mode
      rawTarget[0] = acroWx;
      rawTarget[1] = acroWy;
      rawTarget[2] = acroWz;
    }

    // RC smoothing filter (first-order LPF on target rate setpoint)
    const tauRc = dampingCfg.rcSmoothingMs / 1000;
    const alphaRc = tauRc > 1e-5 ? dt / (tauRc + dt) : 1.0;

    // Derivative-on-measurement low-pass filter (~90 Hz cutoff)
    const tauD = 1 / (2 * Math.PI * 90);
    const alphaD = dt / (tauD + dt);

    // Throttle PID Attenuation (TPA) compensates thrust-vs-throttle Jacobian growth with RPM
    const tpa = clamp(1 / (0.65 + 1.15 * meanMotorNorm), 0.5, 1.35);

    // Without airmode, smoothly gate PID authority down near zero throttle
    const lowThrAuthority = airmode ? 1.0 : clamp((throttle - 0.02) / 0.10, 0, 1);

    const axisGains = [
      pid.pitch || { kp: 0.052, ki: 0.095, kd: 0.0016, ff: 0.0013 }, // body X = pitch
      pid.yaw || { kp: 0.12, ki: 0.22, kd: 0.0008, ff: 0.0005 }, // body Y = yaw
      pid.roll || { kp: 0.045, ki: 0.085, kd: 0.0014, ff: 0.0012 }, // body Z = roll
    ];
    const iLimits = [0.22, 0.28, 0.22];

    const allowIntegral = (throttle > 0.05 || (airmode && (Math.abs(rollStick) > 0.02 || Math.abs(pitchStick) > 0.02 || Math.abs(yawStick) > 0.02))) && !prevSaturated;

    // Approximate torque-per-unit-mixer-delta around hover (scales cleanly with TPA)
    const torqueSlope = [3.5, 0.55, 3.5]; // [pitch X, yaw Y, roll Z]
    const yawDampMult = [1.0, 1.25, 1.0];

    for (let i = 0; i < 3; i++) {
      smoothedTarget[i] += alphaRc * (rawTarget[i] - smoothedTarget[i]);
      lastTargetRateDeg[i] = smoothedTarget[i] * RAD2DEG;

      const err = smoothedTarget[i] - omegaBody[i];
      const rawDGyro = (omegaBody[i] - prevOmega[i]) / dt;
      filteredDGyro[i] += alphaD * (rawDGyro - filteredDGyro[i]);
      prevOmega[i] = omegaBody[i];

      const ffRate = (smoothedTarget[i] - prevTarget[i]) / dt;
      prevTarget[i] = smoothedTarget[i];

      // Betaflight-style I-term relax: freeze/decay integral during rapid setpoint changes
      // so winding up during a flip/roll never fights stick-release stopping
      const relaxFactor = clamp(1 - Math.abs(ffRate) / 40.0, 0, 1);
      if (allowIntegral && relaxFactor > 0.05) {
        integral[i] = clamp(integral[i] + err * dt * relaxFactor, -iLimits[i], iLimits[i]);
      } else {
        integral[i] *= 0.99;
      }

      const g = axisGains[i];
      const pTerm = g.kp * dampingCfg.pLockScale * err;
      const iTerm = g.ki * integral[i];
      // D-term damps body angular velocity change (negative sign resists acceleration)
      const dTerm = -g.kd * dampingCfg.dTermScale * filteredDGyro[i];
      const ffTerm = g.ff * clamp(ffRate, -120, 120);

      // Feedforward cancels steady-state aerodynamic rotational drag so full rate is still reached
      // at high dampingFeel without relying on I-term windup
      const c1Axis = dampingCfg.rotDampingC1 * yawDampMult[i];
      const c2Axis = dampingCfg.rotDampingC2 * yawDampMult[i];
      const targetSp = smoothedTarget[i];
      const dragFf = clamp((c1Axis * targetSp + c2Axis * Math.abs(targetSp) * targetSp) / torqueSlope[i], -0.45, 0.45);

      pidOut[i] = (pTerm + iTerm + dTerm + ffTerm + dragFf) * tpa * lowThrAuthority;
    }

    const uPitch = pidOut[0]; // body +X torque
    const uYaw = pidOut[1]; // body +Y torque
    const uRoll = pidOut[2]; // body +Z torque

    // Quad-X mixer matching body coordinates (+X right, +Y up, -Z nose):
    //   m1 Rear Right  (+X, +Z), CCW spin -> -Y reaction torque: +roll -pitch -yaw
    //   m2 Front Right (+X, -Z), CW  spin -> +Y reaction torque: +roll +pitch +yaw
    //   m3 Rear Left   (-X, +Z), CW  spin -> +Y reaction torque: -roll -pitch +yaw
    //   m4 Front Left  (-X, -Z), CCW spin -> -Y reaction torque: -roll +pitch -yaw
    rawMix[0] = uRoll - uPitch - uYaw;
    rawMix[1] = uRoll + uPitch + uYaw;
    rawMix[2] = -uRoll - uPitch + uYaw;
    rawMix[3] = -uRoll + uPitch - uYaw;

    let minMix = rawMix[0];
    let maxMix = rawMix[0];
    for (let i = 1; i < 4; i++) {
      if (rawMix[i] < minMix) minMix = rawMix[i];
      if (rawMix[i] > maxMix) maxMix = rawMix[i];
    }

    const availRange = 1.0 - idle;
    const mixRange = maxMix - minMix;
    let baseThr = idle + throttle * availRange;

    if (airmode) {
      // Preserve attitude authority across full throttle range including idle/zero
      let scale = 1.0;
      if (mixRange > availRange) {
        scale = availRange / mixRange;
        for (let i = 0; i < 4; i++) rawMix[i] *= scale;
        minMix *= scale;
        maxMix *= scale;
      }
      if (baseThr + maxMix > 1.0) {
        baseThr = 1.0 - maxMix;
      }
      if (baseThr + minMix < idle) {
        baseThr = idle - minMix;
      }
      prevSaturated = scale < 0.999;
    } else {
      prevSaturated = baseThr + maxMix > 1.0 || baseThr + minMix < idle;
    }

    for (let i = 0; i < 4; i++) {
      motorCmd[i] = clamp(baseThr + rawMix[i], idle, 1.0);
    }

    return { motorCmd, targetRateDeg: lastTargetRateDeg };
  }

  return {
    reset,
    update,
  };
}
