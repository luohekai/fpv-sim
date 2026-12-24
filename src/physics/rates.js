/**
 * Exact Betaflight & Actual Rates formulas matching Betaflight src/main/fc/rc.c.
 */

import { clamp } from './math3d.js';

const BETAFLIGHT_RC_RATE_INCREMENTAL = 14.54;
const BETAFLIGHT_DEFAULT_RATE_LIMIT = 1998;

/**
 * Betaflight Actual Rates (default since Betaflight 4.3):
 *   expof = abs(s) * (s^5 * expo + s * (1 - expo))
 *   angleRate = s * centerSensitivity + max(0, maxRate - centerSensitivity) * expof
 */
function applyActualRates(stick, axisRates = {}) {
  const s = clamp(stick, -1, 1);
  const a = Math.abs(s);
  const centerSensitivity = Math.max(0, Number(axisRates.centerSensitivity ?? 70));
  const maxRate = Math.max(centerSensitivity, Number(axisRates.maxRate ?? 670));
  const expo = clamp(Number(axisRates.expo ?? 0), 0, 1);

  const s5 = s * s * s * s * s;
  const expof = a * (s5 * expo + s * (1 - expo));
  const stickMovement = Math.max(0, maxRate - centerSensitivity);
  return s * centerSensitivity + stickMovement * expof;
}

/**
 * Legacy Betaflight Rates (src/main/fc/rc.c applyBetaflightRates):
 *   rcCmd = s * |s|^3 * rcExpo + s * (1 - rcExpo)
 *   rcRateEff = rcRate > 2.0 ? rcRate + 14.54 * (rcRate - 2.0) : rcRate
 *   angleRate = 200 * rcRateEff * rcCmd / constrain(1 - |s| * superRate, 0.01, 1.0)
 */
function applyBetaflightRates(stick, axisRates = {}) {
  const s = clamp(stick, -1, 1);
  const a = Math.abs(s);
  let rcRate = Math.max(0, Number(axisRates.rcRate ?? 1.0));
  const superRate = clamp(Number(axisRates.superRate ?? 0.7), 0, 0.99);
  const rcExpo = clamp(Number(axisRates.rcExpo ?? 0), 0, 1);
  const rateLimit = Number(axisRates.rateLimit ?? BETAFLIGHT_DEFAULT_RATE_LIMIT);

  let rcCommandf = s;
  if (rcExpo > 0) {
    const a3 = a * a * a;
    rcCommandf = s * a3 * rcExpo + s * (1 - rcExpo);
  }

  if (rcRate > 2.0) {
    rcRate += BETAFLIGHT_RC_RATE_INCREMENTAL * (rcRate - 2.0);
  }

  let angleRate = 200.0 * rcRate * rcCommandf;
  if (superRate > 0) {
    const rcSuperfactor = 1.0 / clamp(1.0 - a * superRate, 0.01, 1.0);
    angleRate *= rcSuperfactor;
  }

  return clamp(angleRate, -rateLimit, rateLimit);
}

/**
 * Evaluate angular rate command in deg/s for a normalized stick input in [-1, 1].
 * @param {number} stick
 * @param {object} axisRates
 * @param {'actual' | 'betaflight'} rateType
 * @returns {number}
 */
export function evaluateRateDegPerSec(stick, axisRates, rateType = 'actual') {
  const normalizedType = String(rateType || 'actual').toLowerCase();
  if (normalizedType === 'betaflight') {
    return applyBetaflightRates(stick, axisRates);
  }
  return applyActualRates(stick, axisRates);
}

/**
 * Compute maximum angular rate (deg/s) at full stick deflection (stick = 1.0).
 */
export function computeMaxRateDeg(axisRates, rateType = 'actual') {
  return Math.abs(evaluateRateDegPerSec(1.0, axisRates, rateType));
}

/**
 * Sample a rate curve uniformly across stick in [-1, +1].
 * @returns {Array<{ stick: number, dps: number }>}
 */
export function sampleRateCurve(axisRates, rateType = 'actual', numPoints = 101) {
  const count = Math.max(2, Math.floor(numPoints));
  const points = new Array(count);
  for (let i = 0; i < count; i++) {
    const stick = -1 + (2 * i) / (count - 1);
    points[i] = {
      stick,
      dps: evaluateRateDegPerSec(stick, axisRates, rateType),
    };
  }
  return points;
}
