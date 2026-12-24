/**
 * Zero-hardware Mode 2 Keyboard + Virtual Touch/Mouse Dual-Stick adapter.
 * Controls:
 *   W / S       : Throttle up / down (smooth ramp; X snaps throttle to 0%)
 *   A / D       : Yaw left / right
 *   ArrowUp/Dn  : Pitch forward / back
 *   ArrowL/R    : Roll left / right
 *   Space       : Toggle arm
 *   1 / 2 / 3   : Acro / Angle / Horizon mode
 *   M           : Cycle flight mode
 *   R           : Reset drone
 *   C           : Cycle camera
 */

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function defaultNowMs() {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function isTypingTarget(target) {
  if (!target) return false;
  const tag = String(target.tagName || '').toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  return false;
}

const THROTTLE_RATE_PER_SEC = 0.85;
const STICK_RISE_PER_SEC = 10.0;
const STICK_RETURN_PER_SEC = 12.0;

/**
 * Create a keyboard and virtual dual-stick input adapter.
 * @param {{
 *   target?: EventTarget|null,
 *   nowMs?: () => number,
 *   onArmToggle?: () => void,
 *   onModeSelect?: (mode: 'acro'|'angle'|'horizon') => void,
 *   onModeCycle?: () => void,
 *   onReset?: () => void,
 *   onCameraCycle?: () => void,
 * }} [options]
 */
export function createKeyboardAdapter(options = {}) {
  const target = options.target !== undefined
    ? options.target
    : (typeof window !== 'undefined' ? window : null);
  const clock = options.nowMs ?? defaultNowMs;

  const held = new Set();
  let lastPollMs = clock();

  let throttle = 0;
  let yaw = 0;
  let pitch = 0;
  let roll = 0;

  let virtualLeft = null; // { x: yaw (-1..1), y: throttleStick (-1..1) }
  let virtualRight = null; // { x: roll (-1..1), y: pitch (-1..1) }

  let resetPending = false;
  let cameraPending = false;

  function moveTowards(current, goal, maxDelta) {
    if (current < goal) return Math.min(goal, current + maxDelta);
    if (current > goal) return Math.max(goal, current - maxDelta);
    return current;
  }

  function handleKeyDown(event) {
    if (!event || isTypingTarget(event.target)) return;
    const code = event.code || '';
    const key = String(event.key || '').toLowerCase();

    if (
      code === 'Space' ||
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight'
    ) {
      event.preventDefault?.();
    }

    const isRepeat = Boolean(event.repeat);
    if (code) held.add(code);
    if (key) held.add(`key:${key}`);

    // Hand control back to keyboard seamlessly when pilot presses flight keys after using virtual gimbals
    if (
      code === 'KeyW' || key === 'w' ||
      code === 'KeyS' || key === 's' ||
      code === 'KeyA' || key === 'a' ||
      code === 'KeyD' || key === 'd' ||
      code === 'KeyX' || key === 'x'
    ) {
      virtualLeft = null;
    } else if (
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight'
    ) {
      virtualRight = null;
    }

    if (!isRepeat) {
      if (code === 'Space') {
        options.onArmToggle?.();
      } else if (code === 'KeyX' || key === 'x') {
        throttle = 0;
      } else if (key === '1') {
        options.onModeSelect?.('acro');
      } else if (key === '2') {
        options.onModeSelect?.('angle');
      } else if (key === '3') {
        options.onModeSelect?.('horizon');
      } else if (key === 'm') {
        options.onModeCycle?.();
      } else if (key === 'r') {
        resetPending = true;
        options.onReset?.();
      } else if (key === 'c') {
        cameraPending = true;
        options.onCameraCycle?.();
      }
    }
  }

  function handleKeyUp(event) {
    if (!event) return;
    if (event.code) held.delete(event.code);
    if (event.key) held.delete(`key:${String(event.key).toLowerCase()}`);
  }

  function handleBlur() {
    held.clear();
  }

  function isDown(code, keyFallback) {
    return held.has(code) || (keyFallback ? held.has(`key:${keyFallback}`) : false);
  }

  if (target && typeof target.addEventListener === 'function') {
    target.addEventListener('keydown', handleKeyDown);
    target.addEventListener('keyup', handleKeyUp);
    target.addEventListener('blur', handleBlur);
  }

  return {
    isSupported() {
      return true;
    },

    setVirtualStick(stickName, x, y) {
      const nx = clamp(Number.isFinite(x) ? x : 0, -1, 1);
      const ny = clamp(Number.isFinite(y) ? y : 0, -1, 1);
      if (stickName === 'left') {
        virtualLeft = { x: nx, y: ny };
        throttle = clamp((ny + 1) * 0.5, 0, 1);
        yaw = nx;
      } else if (stickName === 'right') {
        virtualRight = { x: nx, y: ny };
        roll = nx;
        pitch = ny;
      }
    },

    clearVirtualSticks() {
      virtualLeft = null;
      virtualRight = null;
    },

    resetThrottle() {
      throttle = 0;
      if (virtualLeft) virtualLeft = { ...virtualLeft, y: -1 };
    },

    consumeResetTriggered() {
      const val = resetPending;
      resetPending = false;
      return val;
    },

    consumeCameraCycleTriggered() {
      const val = cameraPending;
      cameraPending = false;
      return val;
    },

    poll(nowMs = clock()) {
      const dtSec = clamp((nowMs - lastPollMs) / 1000, 0, 0.05);
      lastPollMs = nowMs;

      if (virtualLeft) {
        yaw = virtualLeft.x;
        throttle = clamp((virtualLeft.y + 1) * 0.5, 0, 1);
      } else {
        const thrDir = (isDown('KeyW', 'w') ? 1 : 0) - (isDown('KeyS', 's') ? 1 : 0);
        if (thrDir !== 0) {
          throttle = clamp(throttle + thrDir * THROTTLE_RATE_PER_SEC * dtSec, 0, 1);
          if (throttle < 0.005 && thrDir < 0) throttle = 0;
        }
        const yawGoal = (isDown('KeyD', 'd') ? 1 : 0) - (isDown('KeyA', 'a') ? 1 : 0);
        const yawRate = yawGoal === 0 ? STICK_RETURN_PER_SEC : STICK_RISE_PER_SEC;
        yaw = moveTowards(yaw, yawGoal, yawRate * dtSec);
      }

      if (virtualRight) {
        roll = virtualRight.x;
        pitch = virtualRight.y;
      } else {
        const pitchGoal = (isDown('ArrowUp') ? 1 : 0) - (isDown('ArrowDown') ? 1 : 0);
        const rollGoal = (isDown('ArrowRight') ? 1 : 0) - (isDown('ArrowLeft') ? 1 : 0);
        pitch = moveTowards(pitch, pitchGoal, (pitchGoal === 0 ? STICK_RETURN_PER_SEC : STICK_RISE_PER_SEC) * dtSec);
        roll = moveTowards(roll, rollGoal, (rollGoal === 0 ? STICK_RETURN_PER_SEC : STICK_RISE_PER_SEC) * dtSec);
      }

      const rawAxes = [roll, pitch, throttle * 2 - 1, yaw];

      return {
        connected: true,
        throttle,
        roll,
        pitch,
        yaw,
        rawAxes,
        rawButtons: [],
        deviceName: virtualLeft || virtualRight ? 'Virtual Dual-Stick' : 'Keyboard (Mode 2)',
        vidPid: null,
        isStandardGamepad: false,
        updateRateHz: dtSec > 0 ? Math.min(240, Math.round((1 / dtSec) * 10) / 10) : 0,
        packetAgeMs: 0,
        linkQuality: 100,
        failsafe: false,
      };
    },

    dispose() {
      if (target && typeof target.removeEventListener === 'function') {
        target.removeEventListener('keydown', handleKeyDown);
        target.removeEventListener('keyup', handleKeyUp);
        target.removeEventListener('blur', handleBlur);
      }
      held.clear();
      virtualLeft = null;
      virtualRight = null;
    },
  };
}
