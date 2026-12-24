/**
 * Default 5-inch 6S freestyle quadcopter parameters and flight feel presets.
 */

export const DEFAULT_QUAD_PARAMS = {
  mass: 0.65, // kg (AUW with 6S 1300mAh LiPo + action cam)
  // Right-handed Y-up: X = pitch axis, Y = yaw axis (largest), Z = roll axis (narrowest)
  inertia: [0.0035, 0.0055, 0.0030], // [Ixx, Iyy, Izz] kg*m^2
  armHalfSpan: 0.078, // m in X and Z (true-X ~220mm diagonal wheelbase)
  propRadius: 0.0635, // m (5-inch propeller)
  propPitch: 0.114, // m (~4.5" pitch)
  rotorInertia: 1.5e-5, // kg*m^2 (bell + 5" tri-blade prop)

  kv: 1950, // RPM / V (2207 1950KV 6S freestyle)
  loadedRpmFactor: 0.85, // loaded max RPM ratio vs no-load kv * V
  kT: 1.05e-6, // N / (rad/s)^2
  kQ: 1.28e-8, // N*m / (rad/s)^2
  idleThrottle: 0.035, // armed motor idle command
  tauUp: 0.025, // s asymmetric spin-up lag
  tauDown: 0.035, // s asymmetric spin-down lag
  thrustScale: 1.0, // user thrust multiplier

  rateType: 'actual', // 'actual' | 'betaflight'
  rates: {
    roll: {
      centerSensitivity: 180,
      maxRate: 670,
      expo: 0.45,
      rcRate: 1.0,
      superRate: 0.7,
      rcExpo: 0.0,
    },
    pitch: {
      centerSensitivity: 180,
      maxRate: 670,
      expo: 0.45,
      rcRate: 1.0,
      superRate: 0.7,
      rcExpo: 0.0,
    },
    yaw: {
      centerSensitivity: 160,
      maxRate: 560,
      expo: 0.4,
      rcRate: 0.9,
      superRate: 0.68,
      rcExpo: 0.0,
    },
  },

  dampingFeel: 0.25, // 0 = crisp/loose raw acro, 1 = heavily damped/cinematic
  dampingAdvanced: {
    rotDampingScale: 1.0, // multiplier on mapped rotational drag
    linearDragScale: 1.0, // multiplier on mapped linear/disc drag
    motorSmoothScale: 1.0, // multiplier on mapped motor lag scale
    dTermScale: 1.0, // multiplier on mapped D-term gain scale
    rcSmoothingMs: null, // null = derived from dampingFeel (0..16 ms), number overrides
  },

  airmode: true,
  propWashEnabled: true,
  maxAngleDeg: 55,

  // Inner PID rate loop gains (normalized mixer demand per rad/s error)
  // Scaled for 5" 6S torque Jacobian at hover (tau_roll/du ~ 3.5 N*m, Izz = 0.0030)
  pid: {
    roll: { kp: 0.045, ki: 0.085, kd: 0.0014, ff: 0.0012 },
    pitch: { kp: 0.052, ki: 0.095, kd: 0.0016, ff: 0.0013 },
    yaw: { kp: 0.12, ki: 0.22, kd: 0.0008, ff: 0.0005 },
    angleKp: 8.5, // outer Angle/Horizon P gain (rad/s per rad error)
    maxAngleRateDeg: 480,
  },

  battery: {
    cells: 6,
    capacityMah: 1300,
    internalResistanceOhm: 0.028, // whole-pack internal resistance (~4.7 mOhm/cell)
    cellFullVoltage: 4.2,
    cellEmptyVoltage: 3.2,
    motorEfficiency: 0.82,
    noLoadCurrentPerMotor: 0.25,
    avionicsCurrentAmps: 0.35,
  },
};

export const FEEL_PRESETS = {
  freestyle: {
    label: 'Freestyle',
    description: 'Balanced 5" 6S tune with snappy flips, low damping, and full airmode.',
    rateType: 'actual',
    rates: {
      roll: { centerSensitivity: 180, maxRate: 670, expo: 0.45, rcRate: 1.0, superRate: 0.7, rcExpo: 0.0 },
      pitch: { centerSensitivity: 180, maxRate: 670, expo: 0.45, rcRate: 1.0, superRate: 0.7, rcExpo: 0.0 },
      yaw: { centerSensitivity: 160, maxRate: 560, expo: 0.4, rcRate: 0.9, superRate: 0.68, rcExpo: 0.0 },
    },
    dampingFeel: 0.25,
    dampingAdvanced: {
      rotDampingScale: 1.0,
      linearDragScale: 1.0,
      motorSmoothScale: 1.0,
      dTermScale: 1.0,
      rcSmoothingMs: null,
    },
    airmode: true,
    propWashEnabled: true,
    maxAngleDeg: 55,
    thrustScale: 1.0,
  },
  cinematic: {
    label: 'Cinematic',
    description: 'Silky stick response with higher damping and gentle camera lines.',
    rateType: 'actual',
    rates: {
      roll: { centerSensitivity: 90, maxRate: 360, expo: 0.5, rcRate: 0.65, superRate: 0.64, rcExpo: 0.3 },
      pitch: { centerSensitivity: 90, maxRate: 360, expo: 0.5, rcRate: 0.65, superRate: 0.64, rcExpo: 0.3 },
      yaw: { centerSensitivity: 80, maxRate: 280, expo: 0.45, rcRate: 0.55, superRate: 0.6, rcExpo: 0.25 },
    },
    dampingFeel: 0.78,
    dampingAdvanced: {
      rotDampingScale: 1.1,
      linearDragScale: 1.05,
      motorSmoothScale: 1.1,
      dTermScale: 1.0,
      rcSmoothingMs: null,
    },
    airmode: true,
    propWashEnabled: true,
    maxAngleDeg: 35,
    thrustScale: 0.85,
  },
  racing: {
    label: 'Racing',
    description: 'Locked-in, razor-sharp authority with crisp center response.',
    rateType: 'actual',
    rates: {
      roll: { centerSensitivity: 210, maxRate: 530, expo: 0.3, rcRate: 1.05, superRate: 0.6, rcExpo: 0.0 },
      pitch: { centerSensitivity: 210, maxRate: 530, expo: 0.3, rcRate: 1.05, superRate: 0.6, rcExpo: 0.0 },
      yaw: { centerSensitivity: 185, maxRate: 480, expo: 0.28, rcRate: 0.92, superRate: 0.62, rcExpo: 0.0 },
    },
    dampingFeel: 0.15,
    dampingAdvanced: {
      rotDampingScale: 0.95,
      linearDragScale: 0.95,
      motorSmoothScale: 0.9,
      dTermScale: 1.05,
      rcSmoothingMs: null,
    },
    airmode: true,
    propWashEnabled: true,
    maxAngleDeg: 65,
    thrustScale: 1.08,
  },
  beginner: {
    label: 'Beginner',
    description: 'Calm rates, generous self-leveling limit, and forgiving damping.',
    rateType: 'actual',
    rates: {
      roll: { centerSensitivity: 85, maxRate: 280, expo: 0.55, rcRate: 0.6, superRate: 0.57, rcExpo: 0.3 },
      pitch: { centerSensitivity: 85, maxRate: 280, expo: 0.55, rcRate: 0.6, superRate: 0.57, rcExpo: 0.3 },
      yaw: { centerSensitivity: 75, maxRate: 220, expo: 0.5, rcRate: 0.5, superRate: 0.54, rcExpo: 0.25 },
    },
    dampingFeel: 0.65,
    dampingAdvanced: {
      rotDampingScale: 1.0,
      linearDragScale: 1.1,
      motorSmoothScale: 1.0,
      dTermScale: 1.0,
      rcSmoothingMs: null,
    },
    airmode: true,
    propWashEnabled: false,
    maxAngleDeg: 35,
    thrustScale: 0.72,
  },
};

export function deepClone(obj) {
  if (obj === null || typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) return obj.map(deepClone);
  const out = {};
  for (const key of Object.keys(obj)) {
    out[key] = deepClone(obj[key]);
  }
  return out;
}

export function deepMerge(target, patch) {
  if (!patch || typeof patch !== 'object') return target;
  for (const key of Object.keys(patch)) {
    const val = patch[key];
    if (val === undefined) continue;
    if (Array.isArray(val)) {
      target[key] = val.slice();
    } else if (val !== null && typeof val === 'object' && target[key] !== null && typeof target[key] === 'object' && !Array.isArray(target[key])) {
      deepMerge(target[key], val);
    } else {
      target[key] = val;
    }
  }
  return target;
}
