/**
 * Public exports for the pure-JS 6DOF FPV physics & flight controller core.
 */

export { DEFAULT_QUAD_PARAMS, FEEL_PRESETS } from './presets.js';
export { evaluateRateDegPerSec, sampleRateCurve, computeMaxRateDeg } from './rates.js';
export { createQuadSimulator } from './quadDynamics.js';
