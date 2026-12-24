/**
 * Calibration wizard state machine, axis normalization, deadzone shaping,
 * 2-pos / 3-pos switch hysteresis, and profile validation helpers.
 * Pure ES module with zero DOM dependencies.
 */

export const CALIBRATION_STEPS = [
  'throttle',
  'roll',
  'pitch',
  'yaw',
  'arm_switch',
  'mode_switch',
  'reset_switch',
  'verify',
];

export const AXIS_STEPS = ['throttle', 'roll', 'pitch', 'yaw'];
export const SWITCH_STEPS = ['arm_switch', 'mode_switch', 'reset_switch'];

const SWITCH_STEP_TO_KEY = {
  arm_switch: 'arm',
  mode_switch: 'mode',
  reset_switch: 'reset',
};

export const DEFAULT_PROFILE = {
  version: 1,
  calibrated: false,
  axes: {
    roll: { index: 0, min: -1, center: 0, max: 1, inverted: false, deadzone: 0.008 },
    pitch: { index: 1, min: -1, center: 0, max: 1, inverted: false, deadzone: 0.008 },
    throttle: { index: 2, min: -1, center: 0, max: 1, inverted: false, deadzone: 0 },
    yaw: { index: 3, min: -1, center: 0, max: 1, inverted: false, deadzone: 0.008 },
  },
  switches: {
    arm: { type: 'axis', index: 4, buttonIndex: null, inverted: false, positions: 2, threshold: 0, hysteresis: 0.12 },
    mode: { type: 'axis', index: 5, buttonIndex: null, inverted: false, positions: 3, lowThreshold: -0.33, highThreshold: 0.33, hysteresis: 0.08 },
    reset: { type: 'axis', index: 6, buttonIndex: null, inverted: false, positions: 2, threshold: 0, hysteresis: 0.12 },
  },
};

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export function cloneProfile(profile) {
  const src = profile ?? DEFAULT_PROFILE;
  return {
    version: src.version ?? 1,
    calibrated: Boolean(src.calibrated),
    axes: {
      roll: { ...DEFAULT_PROFILE.axes.roll, ...(src.axes?.roll || {}) },
      pitch: { ...DEFAULT_PROFILE.axes.pitch, ...(src.axes?.pitch || {}) },
      throttle: { ...DEFAULT_PROFILE.axes.throttle, ...(src.axes?.throttle || {}) },
      yaw: { ...DEFAULT_PROFILE.axes.yaw, ...(src.axes?.yaw || {}) },
    },
    switches: {
      arm: { ...DEFAULT_PROFILE.switches.arm, ...(src.switches?.arm || {}) },
      mode: { ...DEFAULT_PROFILE.switches.mode, ...(src.switches?.mode || {}) },
      reset: { ...DEFAULT_PROFILE.switches.reset, ...(src.switches?.reset || {}) },
    },
  };
}

export function mergeProfile(base, patch) {
  const out = cloneProfile(base);
  if (!patch || typeof patch !== 'object') return out;
  if (typeof patch.version === 'number') out.version = patch.version;
  if (typeof patch.calibrated === 'boolean') out.calibrated = patch.calibrated;
  if (patch.axes && typeof patch.axes === 'object') {
    for (const key of AXIS_STEPS) {
      if (patch.axes[key] && typeof patch.axes[key] === 'object') {
        out.axes[key] = { ...out.axes[key], ...patch.axes[key] };
      }
    }
  }
  if (patch.switches && typeof patch.switches === 'object') {
    for (const key of ['arm', 'mode', 'reset']) {
      if (patch.switches[key] && typeof patch.switches[key] === 'object') {
        out.switches[key] = { ...out.switches[key], ...patch.switches[key] };
      }
    }
  }
  return out;
}

export function validateAndParseProfile(jsonStr) {
  const parsed = JSON.parse(jsonStr);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Invalid profile JSON: expected an object.');
  }
  if (!parsed.axes || typeof parsed.axes !== 'object') {
    throw new Error('Invalid profile JSON: missing "axes" object.');
  }
  for (const key of AXIS_STEPS) {
    const ax = parsed.axes[key];
    if (ax !== undefined) {
      if (typeof ax !== 'object' || ax === null) {
        throw new Error(`Invalid profile axis "${key}".`);
      }
      if (ax.index !== undefined && (!Number.isInteger(ax.index) || ax.index < 0)) {
        throw new Error(`Invalid axis index for "${key}".`);
      }
      if (ax.deadzone !== undefined && (typeof ax.deadzone !== 'number' || ax.deadzone < 0 || ax.deadzone >= 0.5)) {
        throw new Error(`Invalid deadzone for "${key}".`);
      }
    }
  }
  return mergeProfile(DEFAULT_PROFILE, parsed);
}

/**
 * Apply min/center/max scaling, polarity inversion, and smooth deadzone shaping to a raw axis.
 * @param {number} rawValue
 * @param {{ min?: number, center?: number, max?: number, inverted?: boolean, deadzone?: number }} axisCfg
 * @param {boolean} [isThrottle=false]
 * @returns {number} [0, 1] for throttle, [-1, 1] for R/P/Y
 */
export function applyAxisCalibration(rawValue, axisCfg = {}, isThrottle = false) {
  if (!Number.isFinite(rawValue)) return 0;
  const min = Number.isFinite(axisCfg.min) ? axisCfg.min : -1;
  const max = Number.isFinite(axisCfg.max) ? axisCfg.max : 1;
  const center = Number.isFinite(axisCfg.center) ? axisCfg.center : (min + max) * 0.5;
  const deadzone = clamp(Number.isFinite(axisCfg.deadzone) ? axisCfg.deadzone : 0, 0, 0.45);
  const inverted = Boolean(axisCfg.inverted);

  if (isThrottle) {
    const span = Math.max(1e-5, max - min);
    let t = clamp((rawValue - min) / span, 0, 1);
    if (inverted) t = 1 - t;
    if (deadzone > 0) {
      if (t <= deadzone) return 0;
      t = (t - deadzone) / (1 - deadzone);
    }
    return clamp(t, 0, 1);
  }

  let n;
  if (rawValue >= center) {
    n = (rawValue - center) / Math.max(1e-5, max - center);
  } else {
    n = (rawValue - center) / Math.max(1e-5, center - min);
  }
  n = clamp(n, -1, 1);
  if (inverted) n = -n;

  if (deadzone > 0) {
    const abs = Math.abs(n);
    if (abs <= deadzone) return 0;
    n = Math.sign(n) * (abs - deadzone) / (1 - deadzone);
  }
  return clamp(n, -1, 1);
}

/**
 * Evaluate a 2-position switch with hysteresis to prevent boundary chatter.
 * @param {number} value - normalized axis value in [-1, 1]
 * @param {boolean|null|undefined} prevState
 * @param {{ threshold?: number, hysteresis?: number, inverted?: boolean }} [cfg]
 * @returns {boolean}
 */
export function evalTwoPosSwitch(value, prevState, cfg = {}) {
  const threshold = cfg.threshold ?? 0;
  const hysteresis = Math.max(0, cfg.hysteresis ?? 0.12);
  const v = (cfg.inverted ? -1 : 1) * (Number.isFinite(value) ? value : -1);

  if (prevState === true) {
    return v >= threshold - hysteresis;
  }
  if (prevState === false) {
    return v > threshold + hysteresis;
  }
  return v > threshold;
}

/**
 * Evaluate a 3-position switch with hysteresis around lowThreshold and highThreshold.
 * Returns state index: 0 (low / acro), 1 (mid / angle), 2 (high / horizon).
 * @param {number} value - normalized axis value in [-1, 1]
 * @param {number|null|undefined} prevIndex
 * @param {{ lowThreshold?: number, highThreshold?: number, hysteresis?: number, inverted?: boolean }} [cfg]
 * @returns {0|1|2}
 */
export function evalThreePosSwitch(value, prevIndex, cfg = {}) {
  const low = cfg.lowThreshold ?? -0.33;
  const high = cfg.highThreshold ?? 0.33;
  const h = Math.max(0, cfg.hysteresis ?? 0.08);
  const v = (cfg.inverted ? -1 : 1) * (Number.isFinite(value) ? value : 0);

  if (prevIndex === 0) {
    if (v > high + h) return 2;
    if (v > low + h) return 1;
    return 0;
  }
  if (prevIndex === 1) {
    if (v < low - h) return 0;
    if (v > high + h) return 2;
    return 1;
  }
  if (prevIndex === 2) {
    if (v < low - h) return 0;
    if (v < high - h) return 1;
    return 2;
  }
  if (v < low) return 0;
  if (v > high) return 2;
  return 1;
}

/**
 * Stateful switch evaluator tracking previous positions for hysteresis.
 */
export function createSwitchEvaluator() {
  let armState = null;
  let modeIndex = null;
  let resetState = null;

  return {
    reset() {
      armState = null;
      modeIndex = null;
      resetState = null;
    },
    evalArm(value, cfg) {
      armState = evalTwoPosSwitch(value, armState, cfg);
      return armState;
    },
    evalMode(value, cfg) {
      modeIndex = evalThreePosSwitch(value, modeIndex, cfg);
      return modeIndex;
    },
    evalReset(value, cfg) {
      const prev = resetState;
      resetState = evalTwoPosSwitch(value, resetState, cfg);
      const risingEdge = prev === false && resetState === true;
      return { active: resetState, risingEdge };
    },
  };
}

/**
 * Create the interactive calibration wizard state machine.
 * @param {{
 *   getProfile: () => object,
 *   onSave: (profile: object) => void,
 *   onChange?: (state: object) => void,
 * }} options
 */
export function createCalibrationWizard(options) {
  let active = false;
  let stepIndex = 0;
  let draftProfile = cloneProfile(options.getProfile());
  let assignedAxes = new Set();

  // Per-step sample tracking
  let axisStats = [];
  let buttonBaseline = [];
  let buttonChanged = [];
  let detectedAxis = null;
  let detectedButton = null;
  let detectedType = 'axis';
  let inverted = false;
  let manualInvert = null;
  let liveRawAxes = [];
  let liveRawButtons = [];

  function currentStep() {
    return CALIBRATION_STEPS[stepIndex] ?? 'verify';
  }

  function currentDeadzone() {
    const step = currentStep();
    if (AXIS_STEPS.includes(step)) {
      return draftProfile.axes[step]?.deadzone ?? (step === 'throttle' ? 0 : 0.008);
    }
    return 0;
  }

  function resetStepTracking() {
    axisStats = [];
    buttonBaseline = [];
    buttonChanged = [];
    detectedAxis = null;
    detectedButton = null;
    detectedType = 'axis';
    inverted = false;
    manualInvert = null;

    const step = currentStep();
    if (AXIS_STEPS.includes(step)) {
      inverted = Boolean(draftProfile.axes[step]?.inverted);
    } else if (SWITCH_STEP_TO_KEY[step]) {
      const sw = draftProfile.switches[SWITCH_STEP_TO_KEY[step]];
      inverted = Boolean(sw?.inverted);
    }
  }

  function getTrackedBounds(axisIdx) {
    const st = axisStats[axisIdx];
    if (!st || st.count === 0) {
      const step = currentStep();
      const fallback = AXIS_STEPS.includes(step) ? draftProfile.axes[step] : null;
      return {
        min: fallback?.min ?? -1,
        center: fallback?.center ?? 0,
        max: fallback?.max ?? 1,
      };
    }
    const step = currentStep();
    const min = st.min;
    const max = st.max;
    const span = Math.max(1e-5, max - min);
    let center;
    if (step === 'throttle') {
      center = (min + max) * 0.5;
    } else {
      const midLow = min + span * 0.25;
      const midHigh = max - span * 0.25;
      center = st.baseline >= midLow && st.baseline <= midHigh ? st.baseline : (min + max) * 0.5;
    }
    return {
      min: Math.round(min * 10000) / 10000,
      center: Math.round(center * 10000) / 10000,
      max: Math.round(max * 10000) / 10000,
    };
  }

  function commitCurrentStep() {
    const step = currentStep();
    if (AXIS_STEPS.includes(step)) {
      if (detectedAxis !== null) {
        const bounds = getTrackedBounds(detectedAxis);
        draftProfile.axes[step] = {
          ...draftProfile.axes[step],
          index: detectedAxis,
          min: bounds.min,
          center: bounds.center,
          max: bounds.max,
          inverted,
          deadzone: currentDeadzone(),
        };
        assignedAxes.add(detectedAxis);
      } else {
        draftProfile.axes[step] = {
          ...draftProfile.axes[step],
          inverted,
          deadzone: currentDeadzone(),
        };
      }
    } else if (SWITCH_STEP_TO_KEY[step]) {
      const key = SWITCH_STEP_TO_KEY[step];
      if (detectedType === 'button' && detectedButton !== null) {
        draftProfile.switches[key] = {
          ...draftProfile.switches[key],
          type: 'button',
          buttonIndex: detectedButton,
          inverted,
        };
      } else if (detectedAxis !== null) {
        draftProfile.switches[key] = {
          ...draftProfile.switches[key],
          type: 'axis',
          index: detectedAxis,
          buttonIndex: null,
          inverted,
        };
        assignedAxes.add(detectedAxis);
      }
    }
  }

  function buildMappingPreview() {
    const step = currentStep();
    const bounds = detectedAxis !== null
      ? getTrackedBounds(detectedAxis)
      : (AXIS_STEPS.includes(step)
        ? {
            min: draftProfile.axes[step].min,
            center: draftProfile.axes[step].center,
            max: draftProfile.axes[step].max,
          }
        : { min: -1, center: 0, max: 1 });

    const previewControl = {
      throttle: applyAxisCalibration(liveRawAxes[draftProfile.axes.throttle.index], draftProfile.axes.throttle, true),
      roll: applyAxisCalibration(liveRawAxes[draftProfile.axes.roll.index], draftProfile.axes.roll, false),
      pitch: applyAxisCalibration(liveRawAxes[draftProfile.axes.pitch.index], draftProfile.axes.pitch, false),
      yaw: applyAxisCalibration(liveRawAxes[draftProfile.axes.yaw.index], draftProfile.axes.yaw, false),
    };

    return {
      ...bounds,
      deadzone: currentDeadzone(),
      detectedType,
      buttonIndex: detectedButton,
      liveAxisValue: detectedAxis !== null ? (liveRawAxes[detectedAxis] ?? 0) : 0,
      previewControl,
      draftProfile: cloneProfile(draftProfile),
    };
  }

  function getState() {
    return {
      active,
      step: currentStep(),
      stepIndex,
      totalSteps: CALIBRATION_STEPS.length,
      detectedAxis,
      inverted,
      progress01: active ? stepIndex / (CALIBRATION_STEPS.length - 1) : 0,
      mappingPreview: buildMappingPreview(),
    };
  }

  function emitChange() {
    options.onChange?.(getState());
  }

  function updateAxisDetection(rawAxes) {
    const step = currentStep();
    for (let i = 0; i < rawAxes.length; i++) {
      const val = Number.isFinite(rawAxes[i]) ? rawAxes[i] : 0;
      if (!axisStats[i]) {
        axisStats[i] = {
          baseline: val,
          min: val,
          max: val,
          sum: val,
          sumSq: val * val,
          count: 1,
          firstSign: 0,
        };
      } else {
        const st = axisStats[i];
        if (val < st.min) st.min = val;
        if (val > st.max) st.max = val;
        st.sum += val;
        st.sumSq += val * val;
        st.count++;
        if (st.firstSign === 0 && Math.abs(val - st.baseline) >= 0.35) {
          st.firstSign = val > st.baseline ? 1 : -1;
        }
      }
    }

    let bestUnassigned = -1;
    let bestUnassignedVar = -1;
    let bestAny = -1;
    let bestAnyVar = -1;

    for (let i = 0; i < axisStats.length; i++) {
      const st = axisStats[i];
      if (!st || st.count < 2) continue;
      const range = st.max - st.min;
      if (range < 0.15) continue;
      const mean = st.sum / st.count;
      const variance = Math.max(0, st.sumSq / st.count - mean * mean);
      if (variance > bestAnyVar) {
        bestAnyVar = variance;
        bestAny = i;
      }
      if (!assignedAxes.has(i) && variance > bestUnassignedVar) {
        bestUnassignedVar = variance;
        bestUnassigned = i;
      }
    }

    const picked = bestUnassigned >= 0 ? bestUnassigned : bestAny;
    if (picked >= 0) {
      detectedType = 'axis';
      detectedAxis = picked;
      const st = axisStats[picked];
      if (manualInvert === null) {
        if (step === 'throttle') {
          const downTravel = st.baseline - st.min;
          const upTravel = st.max - st.baseline;
          inverted = downTravel > upTravel;
        } else if (st.firstSign !== 0) {
          inverted = st.firstSign < 0;
        }
      }
    }
  }

  function updateSwitchDetection(rawAxes, rawButtons) {
    for (let i = 0; i < rawAxes.length; i++) {
      const val = Number.isFinite(rawAxes[i]) ? rawAxes[i] : 0;
      if (!axisStats[i]) {
        axisStats[i] = { baseline: val, min: val, max: val, sum: val, sumSq: val * val, count: 1, firstSign: 0 };
      } else {
        const st = axisStats[i];
        if (val < st.min) st.min = val;
        if (val > st.max) st.max = val;
        st.count++;
      }
    }

    let toggledBtn = -1;
    for (let i = 0; i < rawButtons.length; i++) {
      const b = Boolean(rawButtons[i]);
      if (buttonBaseline[i] === undefined) {
        buttonBaseline[i] = b;
        buttonChanged[i] = false;
      } else if (b !== buttonBaseline[i]) {
        buttonChanged[i] = true;
      }
      if (buttonChanged[i] && toggledBtn === -1) {
        toggledBtn = i;
      }
    }

    let bestAuxAxis = -1;
    let bestAuxRange = 0;
    let bestAnyAxis = -1;
    let bestAnyRange = 0;
    for (let i = 0; i < axisStats.length; i++) {
      const st = axisStats[i];
      if (!st || assignedAxes.has(i)) continue;
      const range = st.max - st.min;
      if (range < 0.4) continue;
      if (i >= 4 && range > bestAuxRange) {
        bestAuxRange = range;
        bestAuxAxis = i;
      }
      if (range > bestAnyRange) {
        bestAnyRange = range;
        bestAnyAxis = i;
      }
    }

    const pickedAxis = bestAuxAxis >= 0 ? bestAuxAxis : bestAnyAxis;
    if (pickedAxis >= 0) {
      detectedType = 'axis';
      detectedAxis = pickedAxis;
      detectedButton = null;
    } else if (toggledBtn >= 0) {
      detectedType = 'button';
      detectedButton = toggledBtn;
      detectedAxis = null;
    }
  }

  return {
    start() {
      active = true;
      stepIndex = 0;
      draftProfile = cloneProfile(options.getProfile());
      assignedAxes = new Set();
      resetStepTracking();
      emitChange();
      return getState();
    },

    cancel() {
      active = false;
      stepIndex = 0;
      draftProfile = cloneProfile(options.getProfile());
      assignedAxes = new Set();
      resetStepTracking();
      emitChange();
      return getState();
    },

    update(rawAxes = [], rawButtons = []) {
      liveRawAxes = Array.from(rawAxes);
      liveRawButtons = Array.from(rawButtons);
      if (!active) return;

      const step = currentStep();
      if (AXIS_STEPS.includes(step)) {
        updateAxisDetection(liveRawAxes);
      } else if (SWITCH_STEPS.includes(step)) {
        updateSwitchDetection(liveRawAxes, liveRawButtons);
      }
    },

    toggleInvert() {
      if (!active) return getState();
      inverted = !inverted;
      manualInvert = inverted;
      const step = currentStep();
      if (AXIS_STEPS.includes(step)) {
        draftProfile.axes[step].inverted = inverted;
      } else if (SWITCH_STEP_TO_KEY[step]) {
        draftProfile.switches[SWITCH_STEP_TO_KEY[step]].inverted = inverted;
      }
      emitChange();
      return getState();
    },

    setDeadzone(val) {
      if (!active) return getState();
      const dz = clamp(Number.isFinite(val) ? val : 0, 0, 0.4);
      const step = currentStep();
      if (AXIS_STEPS.includes(step)) {
        draftProfile.axes[step].deadzone = dz;
        emitChange();
      }
      return getState();
    },

    nextStep() {
      if (!active) return getState();
      const step = currentStep();
      if (step === 'verify') return getState();
      commitCurrentStep();
      stepIndex = Math.min(CALIBRATION_STEPS.length - 1, stepIndex + 1);
      resetStepTracking();
      emitChange();
      return getState();
    },

    skipSwitches() {
      if (!active) return getState();
      const step = currentStep();
      if (AXIS_STEPS.includes(step)) {
        commitCurrentStep();
      }
      stepIndex = CALIBRATION_STEPS.indexOf('verify');
      resetStepTracking();
      emitChange();
      return getState();
    },

    finishAndSave() {
      if (!active) return cloneProfile(options.getProfile());
      const step = currentStep();
      if (step !== 'verify') {
        commitCurrentStep();
      }
      draftProfile.calibrated = true;
      const finalized = cloneProfile(draftProfile);
      active = false;
      stepIndex = 0;
      resetStepTracking();
      options.onSave(finalized);
      emitChange();
      return finalized;
    },

    getState,
  };
}
