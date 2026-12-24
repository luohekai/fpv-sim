/**
 * Zero-dependency 3D vector and quaternion math utilities.
 * Right-handed Y-up coordinate convention matching Three.js:
 *   +X = Right, +Y = Up, -Z = Forward (Nose).
 */

export const DEG2RAD = Math.PI / 180;
export const RAD2DEG = 180 / Math.PI;
export const GRAVITY = 9.80665;

export function clamp(value, min, max) {
  return value < min ? min : value > max ? max : value;
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function vec3Clone(v) {
  return [v[0], v[1], v[2]];
}

export function vec3Copy(out, v) {
  out[0] = v[0];
  out[1] = v[1];
  out[2] = v[2];
  return out;
}

export function vec3Dot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function vec3LengthSq(v) {
  return v[0] * v[0] + v[1] * v[1] + v[2] * v[2];
}

export function vec3Length(v) {
  return Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
}

export function vec3Lerp(out, a, b, t) {
  out[0] = a[0] + (b[0] - a[0]) * t;
  out[1] = a[1] + (b[1] - a[1]) * t;
  out[2] = a[2] + (b[2] - a[2]) * t;
  return out;
}

export function quatClone(q) {
  return [q[0], q[1], q[2], q[3]];
}

export function quatCopy(out, q) {
  out[0] = q[0];
  out[1] = q[1];
  out[2] = q[2];
  out[3] = q[3];
  return out;
}

export function quatIdentity(out = [0, 0, 0, 1]) {
  out[0] = 0;
  out[1] = 0;
  out[2] = 0;
  out[3] = 1;
  return out;
}

export function quatNormalize(out, q = out) {
  const len = Math.sqrt(q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3]);
  if (len > 1e-12) {
    const inv = 1 / len;
    out[0] = q[0] * inv;
    out[1] = q[1] * inv;
    out[2] = q[2] * inv;
    out[3] = q[3] * inv;
  } else {
    out[0] = 0;
    out[1] = 0;
    out[2] = 0;
    out[3] = 1;
  }
  return out;
}

export function quatConjugate(out, q) {
  out[0] = -q[0];
  out[1] = -q[1];
  out[2] = -q[2];
  out[3] = q[3];
  return out;
}

export function quatMultiply(out, a, b) {
  const ax = a[0];
  const ay = a[1];
  const az = a[2];
  const aw = a[3];
  const bx = b[0];
  const by = b[1];
  const bz = b[2];
  const bw = b[3];

  out[0] = aw * bx + ax * bw + ay * bz - az * by;
  out[1] = aw * by - ax * bz + ay * bw + az * bx;
  out[2] = aw * bz + ax * by - ay * bx + az * bw;
  out[3] = aw * bw - ax * bx - ay * by - az * bz;
  return out;
}

/**
 * Rotate vector v from body frame into world frame using unit quaternion q.
 */
export function quatRotateVec3(out, q, v) {
  const qx = q[0];
  const qy = q[1];
  const qz = q[2];
  const qw = q[3];
  const vx = v[0];
  const vy = v[1];
  const vz = v[2];

  // t = 2 * (q.xyz x v)
  const tx = 2 * (qy * vz - qz * vy);
  const ty = 2 * (qz * vx - qx * vz);
  const tz = 2 * (qx * vy - qy * vx);

  // v' = v + qw * t + (q.xyz x t)
  out[0] = vx + qw * tx + (qy * tz - qz * ty);
  out[1] = vy + qw * ty + (qz * tx - qx * tz);
  out[2] = vz + qw * tz + (qx * ty - qy * tx);
  return out;
}

/**
 * Rotate vector v from world frame into body frame (multiply by conjugate(q)).
 */
export function quatInvRotateVec3(out, q, v) {
  const qx = -q[0];
  const qy = -q[1];
  const qz = -q[2];
  const qw = q[3];
  const vx = v[0];
  const vy = v[1];
  const vz = v[2];

  const tx = 2 * (qy * vz - qz * vy);
  const ty = 2 * (qz * vx - qx * vz);
  const tz = 2 * (qx * vy - qy * vx);

  out[0] = vx + qw * tx + (qy * tz - qz * ty);
  out[1] = vy + qw * ty + (qz * tx - qx * tz);
  out[2] = vz + qw * tz + (qx * ty - qy * tx);
  return out;
}

export function quatFromAxisAngle(out, axis, angleRad) {
  const half = angleRad * 0.5;
  const s = Math.sin(half);
  const len = vec3Length(axis);
  if (len > 1e-12) {
    const inv = s / len;
    out[0] = axis[0] * inv;
    out[1] = axis[1] * inv;
    out[2] = axis[2] * inv;
  } else {
    out[0] = 0;
    out[1] = 0;
    out[2] = 0;
  }
  out[3] = Math.cos(half);
  return out;
}

export function quatFromYawDeg(yawDeg, out = [0, 0, 0, 1]) {
  const half = yawDeg * DEG2RAD * 0.5;
  out[0] = 0;
  out[1] = Math.sin(half);
  out[2] = 0;
  out[3] = Math.cos(half);
  return out;
}

/**
 * Integrate unit quaternion using body-frame angular velocity omegaBody (rad/s)
 * via exact exponential map: q_next = q * exp(0.5 * omegaBody * dt).
 */
export function quatIntegrateBody(out, q, omegaBody, dt) {
  const wx = omegaBody[0];
  const wy = omegaBody[1];
  const wz = omegaBody[2];
  const mag = Math.sqrt(wx * wx + wy * wy + wz * wz);
  const halfAngle = 0.5 * mag * dt;

  let dq0 = 0;
  let dq1 = 0;
  let dq2 = 0;
  let dq3 = 1;

  if (mag > 1e-9) {
    const s = Math.sin(halfAngle) / mag;
    dq0 = wx * s;
    dq1 = wy * s;
    dq2 = wz * s;
    dq3 = Math.cos(halfAngle);
  }

  const qx = q[0];
  const qy = q[1];
  const qz = q[2];
  const qw = q[3];

  out[0] = qw * dq0 + qx * dq3 + qy * dq2 - qz * dq1;
  out[1] = qw * dq1 - qx * dq2 + qy * dq3 + qz * dq0;
  out[2] = qw * dq2 + qx * dq1 - qy * dq0 + qz * dq3;
  out[3] = qw * dq3 - qx * dq0 - qy * dq1 - qz * dq2;
  return quatNormalize(out);
}

export function quatSlerp(out, a, b, t) {
  let ax = a[0];
  let ay = a[1];
  let az = a[2];
  let aw = a[3];
  let bx = b[0];
  let by = b[1];
  let bz = b[2];
  let bw = b[3];

  let dot = ax * bx + ay * by + az * bz + aw * bw;
  if (dot < 0) {
    dot = -dot;
    bx = -bx;
    by = -by;
    bz = -bz;
    bw = -bw;
  }

  if (dot > 0.9995) {
    out[0] = ax + (bx - ax) * t;
    out[1] = ay + (by - ay) * t;
    out[2] = az + (bz - az) * t;
    out[3] = aw + (bw - aw) * t;
    return quatNormalize(out);
  }

  const theta0 = Math.acos(clamp(dot, -1, 1));
  const sinTheta0 = Math.sin(theta0);
  const theta = theta0 * t;
  const s0 = Math.cos(theta) - dot * (Math.sin(theta) / sinTheta0);
  const s1 = Math.sin(theta) / sinTheta0;

  out[0] = s0 * ax + s1 * bx;
  out[1] = s0 * ay + s1 * by;
  out[2] = s0 * az + s1 * bz;
  out[3] = s0 * aw + s1 * bw;
  return quatNormalize(out);
}

/**
 * Extract Three.js YXZ Euler angles (degrees) from unit quaternion:
 *   R = Ry(yaw) * Rx(pitch) * Rz(roll)
 * Sign conventions (right-handed Y-up, nose -Z):
 *   yaw < 0 when nose turns right (+X)
 *   pitch < 0 when nose tilts down
 *   roll < 0 when right wing tilts down
 */
export function quatToEulerDeg(q) {
  const x = q[0];
  const y = q[1];
  const z = q[2];
  const w = q[3];

  const r12 = 2 * (y * z - x * w);
  const sinPitch = clamp(-r12, -1, 1);
  const pitch = Math.asin(sinPitch);

  let yaw;
  let roll;
  if (Math.abs(sinPitch) < 0.99999) {
    const r02 = 2 * (x * z + y * w);
    const r22 = 1 - 2 * (x * x + y * y);
    yaw = Math.atan2(r02, r22);

    const r10 = 2 * (x * y + z * w);
    const r11 = 1 - 2 * (x * x + z * z);
    roll = Math.atan2(r10, r11);
  } else {
    // Gimbal lock fallback near +/-90 deg pitch
    const r20 = 2 * (x * z - y * w);
    const r00 = 1 - 2 * (y * y + z * z);
    yaw = Math.atan2(-r20, r00);
    roll = 0;
  }

  return {
    roll: roll * RAD2DEG,
    pitch: pitch * RAD2DEG,
    yaw: yaw * RAD2DEG,
  };
}

/**
 * Extract yaw heading (radians) robustly from quaternion for self-leveling target frame.
 */
export function extractYawRad(q) {
  const x = q[0];
  const y = q[1];
  const z = q[2];
  const w = q[3];
  const r02 = 2 * (x * z + y * w);
  const r22 = 1 - 2 * (x * x + y * y);
  if (r02 * r02 + r22 * r22 > 1e-4) {
    return Math.atan2(r02, r22);
  }
  const r00 = 1 - 2 * (y * y + z * z);
  const r20 = 2 * (x * z - y * w);
  return Math.atan2(-r20, r00);
}
