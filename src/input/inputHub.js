/**
 * Unified FPV controller input hub aggregating Gamepad API, WebHID, Web Serial (CRSF/SBUS),
 * and Mode 2 Keyboard/Virtual Dual-Stick adapters with Betaflight-style arming safety interlocks.
 */

import { createGamepadAdapter } from './adapters/gamepadAdapter.js';
import { createWebHidAdapter } from './adapters/webHidAdapter.js';
import { createWebSerialAdapter } from './adapters/webSerialAdapter.js';
import { createKeyboardAdapter } from './adapters/keyboardAdapter.js';
import {
  DEFAULT_PROFILE,
  cloneProfile,
  mergeProfile,
  validateAndParseProfile,
  applyAxisCalibration,
  createSwitchEvaluator,
  createCalibrationWizard,
} from './calibration.js';

const FLIGHT_MODES = ['acro', 'angle', 'horizon'];
const VALID_SOURCES = new Set(['auto', 'gamepad', 'webhid', 'webserial', 'keyboard']);
const DEFAULT_STORAGE_KEY = 'fpv-sim.inputProfile.v1';
const THROTTLE_ARM_LIMIT = 0.05;

function defaultNowMs() {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function getSafeLocalStorage() {
  try {
    if (typeof globalThis !== 'undefined' && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch {
    // Accessing localStorage can throw in restricted contexts
  }
  return null;
}

function isStandardGamepadDefault(axisKey) {
  switch (axisKey) {
    case 'yaw':
      return { index: 0, min: -1, center: 0, max: 1, inverted: false, deadzone: 0.05 };
    case 'throttle':
      return { index: 1, min: -1, center: 0, max: 1, inverted: true, deadzone: 0.02 };
    case 'roll':
      return { index: 2, min: -1, center: 0, max: 1, inverted: false, deadzone: 0.05 };
    case 'pitch':
      return { index: 3, min: -1, center: 0, max: 1, inverted: true, deadzone: 0.05 };
    default:
      return null;
  }
}

/**
 * Create the unified input hub.
 * @param {{
 *   adapters?: { gamepad?: object, webhid?: object, webserial?: object, keyboard?: object },
 *   capabilities?: { gamepad?: boolean, webhid?: boolean, webserial?: boolean, secureContext?: boolean },
 *   storage?: { getItem?: Function, setItem?: Function, removeItem?: Function } | null,
 *   storageKey?: string,
 *   profile?: object,
 *   nowMs?: () => number,
 * }} [options]
 */
export function createInputHub(options = {}) {
  const clock = options.nowMs ?? defaultNowMs;
  const storage = options.storage !== undefined ? options.storage : getSafeLocalStorage();
  const storageKey = options.storageKey ?? DEFAULT_STORAGE_KEY;

  // Event emitter
  const listeners = {
    devicechange: new Set(),
    disconnect: new Set(),
    calibrationchange: new Set(),
  };

  function emit(eventName, payload) {
    const set = listeners[eventName];
    if (!set) return;
    for (const handler of set) {
      try {
        handler(payload);
      } catch {
        // Isolate subscriber errors so input loop stays alive
      }
    }
  }

  // Profile persistence
  function loadProfile() {
    if (options.profile) return mergeProfile(DEFAULT_PROFILE, options.profile);
    if (storage && typeof storage.getItem === 'function') {
      try {
        const raw = storage.getItem(storageKey);
        if (raw) return validateAndParseProfile(raw);
      } catch {
        // Fall back to default profile if stored data is unreadable
      }
    }
    return cloneProfile(DEFAULT_PROFILE);
  }

  function persistProfile(nextProfile) {
    if (storage && typeof storage.setItem === 'function') {
      try {
        storage.setItem(storageKey, JSON.stringify(nextProfile));
      } catch {
        // Ignore storage quota or sandbox errors
      }
    }
  }

  let profile = loadProfile();

  // State machine
  let activeSourceMode = 'auto';
  let lastEffectiveSource = 'keyboard';
  let lastHardwareConnected = false;
  let lastDeviceKey = '';

  let flightMode = 'acro';
  let armed = false;
  let armBlockedReason = null;
  let prearmRequired = false;
  let disconnectFailsafe = false;
  let lastArmSwitchState = null;
  let lastModeSwitchIndex = null;
  let lastThrottle = 0;
  let pendingVirtualArmToggle = false;
  let hwArmSwitchEngaged = false;

  const switchEval = createSwitchEvaluator();

  function triggerDisconnectFailsafe(source, info = {}) {
    armed = false;
    disconnectFailsafe = true;
    armBlockedReason = 'failsafe';
    prearmRequired = true;
    lastArmSwitchState = null;
    lastModeSwitchIndex = null;
    hwArmSwitchEngaged = false;
    lastDeviceKey = '';
    lastHardwareConnected = false;
    switchEval.reset();
    emit('disconnect', {
      source,
      reason: info.reason || 'disconnected',
      deviceName: info.deviceName || '',
      vidPid: info.vidPid ?? null,
    });
    emit('devicechange', { connected: false, source, deviceName: '' });
  }

  function handleHardwareConnect(source, info = {}) {
    // Require prearm check whenever hardware (re)connects so an already-ON arm switch never spins props
    lastArmSwitchState = null;
    lastModeSwitchIndex = null;
    hwArmSwitchEngaged = false;
    lastDeviceKey = `${source}:${info.deviceName || ''}:${info.vidPid || ''}`;
    lastHardwareConnected = true;
    switchEval.reset();
    emit('devicechange', {
      connected: true,
      source,
      deviceName: info.deviceName || '',
      vidPid: info.vidPid ?? null,
    });
  }

  function setFlightModeInternal(mode) {
    if (FLIGHT_MODES.includes(mode)) {
      flightMode = mode;
    }
  }

  function cycleFlightMode() {
    const idx = FLIGHT_MODES.indexOf(flightMode);
    flightMode = FLIGHT_MODES[(idx + 1) % FLIGHT_MODES.length];
  }

  function attemptArm({ fromSwitch = false, hwFailsafe = false, throttle = lastThrottle } = {}) {
    if (hwFailsafe) {
      armed = false;
      armBlockedReason = 'failsafe';
      return false;
    }
    if (prearmRequired) {
      armed = false;
      armBlockedReason = 'prearm_toggle';
      return false;
    }
    if (throttle > THROTTLE_ARM_LIMIT) {
      armed = false;
      armBlockedReason = 'throttle_high';
      return false;
    }
    armed = true;
    disconnectFailsafe = false;
    armBlockedReason = null;
    if (fromSwitch) {
      hwArmSwitchEngaged = true;
    }
    return true;
  }

  function disarmInternal() {
    armed = false;
    hwArmSwitchEngaged = false;
    if (!disconnectFailsafe && !prearmRequired) {
      armBlockedReason = null;
    }
  }

  // Instantiate adapters (injectable for Node unit tests)
  const providedAdapters = options.adapters || {};

  const gamepadAdapter = providedAdapters.gamepad ?? createGamepadAdapter({
    nowMs: clock,
    onConnect: (info) => handleHardwareConnect('gamepad', info),
    onDisconnect: (info) => triggerDisconnectFailsafe('gamepad', info),
  });

  const webHidAdapter = providedAdapters.webhid ?? createWebHidAdapter({
    nowMs: clock,
    onConnect: (info) => handleHardwareConnect('webhid', info),
    onDisconnect: (info) => triggerDisconnectFailsafe('webhid', info),
  });

  const webSerialAdapter = providedAdapters.webserial ?? createWebSerialAdapter({
    nowMs: clock,
    onConnect: (info) => handleHardwareConnect('webserial', info),
    onDisconnect: (info) => triggerDisconnectFailsafe('webserial', info),
  });

  const keyboardAdapter = providedAdapters.keyboard ?? createKeyboardAdapter({
    nowMs: clock,
    onArmToggle: () => {
      if (armed) {
        disarmInternal();
      } else {
        pendingVirtualArmToggle = true;
      }
    },
    onModeSelect: (mode) => setFlightModeInternal(mode),
    onModeCycle: () => cycleFlightMode(),
    onReset: () => {
      if (lastEffectiveSource === 'keyboard') {
        keyboardAdapter.resetThrottle?.();
      }
    },
  });

  const calibrationWizard = createCalibrationWizard({
    getProfile: () => profile,
    onSave(nextProfile) {
      profile = cloneProfile(nextProfile);
      persistProfile(profile);
      lastArmSwitchState = null;
      lastModeSwitchIndex = null;
      switchEval.reset();
    },
    onChange(calState) {
      emit('calibrationchange', calState);
    },
  });

  function resolveEffectiveAdapter(gpSnap, hidSnap, serSnap) {
    if (activeSourceMode === 'webserial') return { source: 'webserial', snap: serSnap };
    if (activeSourceMode === 'webhid') return { source: 'webhid', snap: hidSnap };
    if (activeSourceMode === 'gamepad') return { source: 'gamepad', snap: gpSnap };
    if (activeSourceMode === 'keyboard') return { source: 'keyboard', snap: null };

    // 'auto' priority: serial > webhid > gamepad > keyboard
    if (serSnap?.connected) return { source: 'webserial', snap: serSnap };
    if (hidSnap?.connected) return { source: 'webhid', snap: hidSnap };
    if (gpSnap?.connected) return { source: 'gamepad', snap: gpSnap };
    return { source: 'keyboard', snap: null };
  }

  function readSwitchValue(swCfg, rawAxes, rawButtons) {
    if (!swCfg) return { available: false, value: -1, isButton: false };
    if (swCfg.type === 'button' && swCfg.buttonIndex !== null && swCfg.buttonIndex !== undefined) {
      if (swCfg.buttonIndex < rawButtons.length) {
        const pressed = Boolean(rawButtons[swCfg.buttonIndex]);
        return { available: true, value: pressed ? 1 : -1, isButton: true };
      }
      return { available: false, value: -1, isButton: true };
    }
    if (Number.isInteger(swCfg.index) && swCfg.index >= 0 && swCfg.index < rawAxes.length) {
      return { available: true, value: rawAxes[swCfg.index], isButton: false };
    }
    return { available: false, value: -1, isButton: false };
  }

  return {
    getCapabilities() {
      if (options.capabilities) {
        return {
          gamepad: Boolean(options.capabilities.gamepad),
          webhid: Boolean(options.capabilities.webhid),
          webserial: Boolean(options.capabilities.webserial),
          secureContext: Boolean(options.capabilities.secureContext),
        };
      }
      const hasNav = typeof navigator !== 'undefined';
      return {
        gamepad: Boolean(providedAdapters.gamepad || (hasNav && typeof navigator.getGamepads === 'function')),
        webhid: Boolean(providedAdapters.webhid || (hasNav && 'hid' in navigator)),
        webserial: Boolean(providedAdapters.webserial || (hasNav && 'serial' in navigator)),
        secureContext: typeof globalThis.isSecureContext === 'boolean' ? globalThis.isSecureContext : false,
      };
    },

    getActiveSource() {
      return activeSourceMode;
    },

    setActiveSource(source) {
      if (!VALID_SOURCES.has(source)) {
        throw new Error(`Invalid input source: ${source}`);
      }
      activeSourceMode = source;
      if (source === 'keyboard') {
        // Explicit switch to keyboard lets pilot fly even after a hardware disconnect failsafe
        disconnectFailsafe = false;
        prearmRequired = false;
        lastArmSwitchState = null;
        if (!armed) armBlockedReason = null;
      }
      emit('devicechange', { connected: source === 'keyboard' ? true : lastHardwareConnected, source });
    },

    async connectWebHid() {
      const res = await webHidAdapter.connect();
      if (res?.ok) {
        if (activeSourceMode === 'keyboard') activeSourceMode = 'auto';
        emit('devicechange', { connected: true, source: 'webhid', deviceName: res.deviceName || '' });
      }
      return res;
    },

    async connectWebSerial({ protocol = 'crsf', baudRate } = {}) {
      const res = await webSerialAdapter.connect({ protocol, baudRate });
      if (res?.ok) {
        if (activeSourceMode === 'keyboard') activeSourceMode = 'auto';
        emit('devicechange', { connected: true, source: 'webserial', protocol: res.protocol, deviceName: res.deviceName || '' });
      }
      return res;
    },

    async disconnectHardware() {
      const tasks = [];
      if (typeof webHidAdapter.disconnect === 'function') tasks.push(webHidAdapter.disconnect());
      if (typeof webSerialAdapter.disconnect === 'function') tasks.push(webSerialAdapter.disconnect());
      await Promise.all(tasks);
      disarmInternal();
      lastArmSwitchState = null;
      lastModeSwitchIndex = null;
      switchEval.reset();
    },

    setVirtualStick(stickName, x, y) {
      keyboardAdapter.setVirtualStick?.(stickName, x, y);
    },

    clearVirtualSticks() {
      keyboardAdapter.clearVirtualSticks?.();
    },

    setFlightMode(mode) {
      setFlightModeInternal(mode);
    },

    toggleArm() {
      if (armed) {
        disarmInternal();
        return;
      }
      // Re-check against live throttle immediately; disconnectFailsafe clears if pilot explicitly arms at low throttle with no active switch prearm block
      if (disconnectFailsafe && !prearmRequired && lastThrottle <= THROTTLE_ARM_LIMIT) {
        disconnectFailsafe = false;
      }
      attemptArm({ fromSwitch: false, throttle: lastThrottle });
    },

    disarm() {
      disarmInternal();
    },

    poll(nowMs = clock()) {
      const gpSnap = gamepadAdapter.poll?.(nowMs) ?? { connected: false, rawAxes: [], rawButtons: [] };
      const hidSnap = webHidAdapter.poll?.(nowMs) ?? { connected: false, rawAxes: [], rawButtons: [] };
      const serSnap = webSerialAdapter.poll?.(nowMs) ?? { connected: false, rawAxes: [], rawButtons: [] };
      const kbSnap = keyboardAdapter.poll?.(nowMs) ?? {
        connected: true,
        throttle: 0,
        roll: 0,
        pitch: 0,
        yaw: 0,
        rawAxes: [0, 0, -1, 0],
        rawButtons: [],
        deviceName: 'Keyboard (Mode 2)',
        vidPid: null,
        isStandardGamepad: false,
        updateRateHz: 0,
        packetAgeMs: 0,
        linkQuality: 100,
        failsafe: false,
      };

      const { source, snap: hwSnap } = resolveEffectiveAdapter(gpSnap, hidSnap, serSnap);
      const isHwSelected = source !== 'keyboard';
      const hwConnected = Boolean(hwSnap?.connected);
      const deviceKey = hwConnected ? `${source}:${hwSnap.deviceName || ''}:${hwSnap.vidPid || ''}` : '';

      // Detect hardware disconnect when using injected mock adapters that don't invoke onDisconnect callback
      if (lastHardwareConnected && !hwConnected && activeSourceMode !== 'keyboard' && !disconnectFailsafe) {
        triggerDisconnectFailsafe(lastEffectiveSource, { reason: 'device_lost' });
      }
      // Detect fresh hardware connection when using injected mock adapters
      if (hwConnected && deviceKey !== lastDeviceKey) {
        handleHardwareConnect(source, { deviceName: hwSnap.deviceName, vidPid: hwSnap.vidPid });
      }
      lastHardwareConnected = hwConnected;
      lastDeviceKey = deviceKey;
      lastEffectiveSource = source;

      let throttle = 0;
      let roll = 0;
      let pitch = 0;
      let yaw = 0;
      let rawAxes = [];
      let rawButtons = [];
      let hwFailsafe = false;
      let resetTriggered = Boolean(keyboardAdapter.consumeResetTriggered?.());
      const cameraCycleTriggered = Boolean(keyboardAdapter.consumeCameraCycleTriggered?.());

      if (isHwSelected && hwConnected) {
        rawAxes = Array.from(hwSnap.rawAxes || []);
        rawButtons = Array.from(hwSnap.rawButtons || []);
        hwFailsafe = Boolean(hwSnap.failsafe);

        const useStandardMap = Boolean(hwSnap.isStandardGamepad && !profile.calibrated);
        const thrCfg = useStandardMap ? isStandardGamepadDefault('throttle') : profile.axes.throttle;
        const rollCfg = useStandardMap ? isStandardGamepadDefault('roll') : profile.axes.roll;
        const pitchCfg = useStandardMap ? isStandardGamepadDefault('pitch') : profile.axes.pitch;
        const yawCfg = useStandardMap ? isStandardGamepadDefault('yaw') : profile.axes.yaw;

        throttle = applyAxisCalibration(rawAxes[thrCfg.index], thrCfg, true);
        roll = applyAxisCalibration(rawAxes[rollCfg.index], rollCfg, false);
        pitch = applyAxisCalibration(rawAxes[pitchCfg.index], pitchCfg, false);
        yaw = applyAxisCalibration(rawAxes[yawCfg.index], yawCfg, false);
      } else {
        rawAxes = Array.from(kbSnap.rawAxes || []);
        rawButtons = Array.from(kbSnap.rawButtons || []);
        throttle = kbSnap.throttle ?? 0;
        roll = kbSnap.roll ?? 0;
        pitch = kbSnap.pitch ?? 0;
        yaw = kbSnap.yaw ?? 0;
      }

      lastThrottle = throttle;

      // Feed active calibration wizard with live raw data
      calibrationWizard.update(rawAxes, rawButtons);

      // Process switches when hardware is connected
      if (isHwSelected && hwConnected) {
        if (hwFailsafe) {
          armed = false;
          armBlockedReason = 'failsafe';
          prearmRequired = true;
          hwArmSwitchEngaged = false;
        }

        // Arm switch with hysteresis + Betaflight-style prearm_toggle & throttle_high safety interlocks
        const armRead = readSwitchValue(profile.switches.arm, rawAxes, rawButtons);
        if (armRead.available) {
          const switchOn = armRead.isButton
            ? armRead.value > 0
            : switchEval.evalArm(armRead.value, profile.switches.arm);

          if (lastArmSwitchState === null) {
            if (switchOn) {
              // Started ON on connect/reconnect -> block until toggled OFF then ON
              armed = false;
              prearmRequired = true;
              armBlockedReason = 'prearm_toggle';
            } else {
              // Switch is confirmed OFF; next OFF->ON edge is a fresh safe toggle
              prearmRequired = false;
            }
          } else if (switchOn && !lastArmSwitchState) {
            // Fresh OFF -> ON toggle!
            if (disconnectFailsafe && !prearmRequired && !hwFailsafe && throttle <= THROTTLE_ARM_LIMIT) {
              disconnectFailsafe = false;
            }
            attemptArm({ fromSwitch: true, hwFailsafe, throttle });
          } else if (!switchOn && lastArmSwitchState) {
            // ON -> OFF toggle clears prearm/throttle_high blocks and disarms
            armed = false;
            hwArmSwitchEngaged = false;
            prearmRequired = false;
            if (!hwFailsafe && !disconnectFailsafe) {
              armBlockedReason = null;
            }
          } else if (!switchOn && prearmRequired) {
            // Switch is now OFF after connect/disconnect: pilot may perform next fresh toggle ON
            prearmRequired = false;
            if (!hwFailsafe && !disconnectFailsafe) {
              armBlockedReason = null;
            }
          }
          // When switchOn stays true with throttle_high, keep blocking until toggled OFF first.

          lastArmSwitchState = switchOn;
        }

        // 3-pos mode switch (only changes flightMode when switch position transitions)
        const modeRead = readSwitchValue(profile.switches.mode, rawAxes, rawButtons);
        if (modeRead.available) {
          const idx = switchEval.evalMode(modeRead.value, profile.switches.mode);
          if (lastModeSwitchIndex !== null && idx !== lastModeSwitchIndex) {
            flightMode = FLIGHT_MODES[idx] ?? 'acro';
          }
          lastModeSwitchIndex = idx;
        }

        // 2-pos reset switch (rising edge trigger)
        const resetRead = readSwitchValue(profile.switches.reset, rawAxes, rawButtons);
        if (resetRead.available) {
          const res = switchEval.evalReset(resetRead.value, profile.switches.reset);
          if (res.risingEdge) {
            resetTriggered = true;
          }
        }
      }

      // Keyboard / UI pending Space arm toggle
      if (pendingVirtualArmToggle) {
        pendingVirtualArmToggle = false;
        if (disconnectFailsafe && !prearmRequired && !hwFailsafe && throttle <= THROTTLE_ARM_LIMIT) {
          disconnectFailsafe = false;
        }
        attemptArm({ fromSwitch: false, hwFailsafe, throttle });
      }

      // If hardware isn't connected while in failsafe mode, keep motors safely cut
      if (disconnectFailsafe && !hwConnected && activeSourceMode !== 'keyboard') {
        armed = false;
        armBlockedReason = 'failsafe';
      }

      const activeDiag = isHwSelected
        ? {
            connected: hwConnected,
            source,
            deviceName: hwSnap?.deviceName || '',
            vidPid: hwSnap?.vidPid ?? null,
            isStandardGamepad: Boolean(hwSnap?.isStandardGamepad),
            updateRateHz: hwSnap?.updateRateHz ?? 0,
            packetAgeMs: hwSnap?.packetAgeMs ?? Infinity,
            linkQuality: hwConnected ? (hwSnap?.linkQuality ?? 100) : 0,
            failsafe: Boolean(hwFailsafe || disconnectFailsafe),
          }
        : {
            connected: kbSnap.connected,
            source: 'keyboard',
            deviceName: kbSnap.deviceName || 'Keyboard (Mode 2)',
            vidPid: null,
            isStandardGamepad: false,
            updateRateHz: kbSnap.updateRateHz ?? 0,
            packetAgeMs: kbSnap.packetAgeMs ?? 0,
            linkQuality: 100,
            failsafe: Boolean(disconnectFailsafe),
          };

      // If a disconnect failsafe is active in 'auto' mode (after fallback to keyboard), surface it clearly
      if (disconnectFailsafe && activeSourceMode === 'auto' && !hwConnected) {
        activeDiag.connected = false;
        activeDiag.failsafe = true;
      }

      return {
        controlFrame: {
          throttle,
          roll,
          pitch,
          yaw,
          armed,
          armBlockedReason,
          flightMode,
          resetTriggered,
          cameraCycleTriggered,
        },
        rawAxes,
        rawButtons,
        diagnostics: activeDiag,
      };
    },

    calibration: {
      start: () => calibrationWizard.start(),
      cancel: () => calibrationWizard.cancel(),
      nextStep: () => calibrationWizard.nextStep(),
      skipSwitches: () => calibrationWizard.skipSwitches(),
      finishAndSave: () => calibrationWizard.finishAndSave(),
      getState: () => calibrationWizard.getState(),
      toggleInvert: () => calibrationWizard.toggleInvert(),
      setDeadzone: (val) => calibrationWizard.setDeadzone(val),
    },

    getProfile() {
      return cloneProfile(profile);
    },

    updateProfile(patch) {
      profile = mergeProfile(profile, patch);
      persistProfile(profile);
      lastArmSwitchState = null;
      lastModeSwitchIndex = null;
      switchEval.reset();
      return cloneProfile(profile);
    },

    resetProfile() {
      profile = cloneProfile(DEFAULT_PROFILE);
      persistProfile(profile);
      lastArmSwitchState = null;
      lastModeSwitchIndex = null;
      switchEval.reset();
      return cloneProfile(profile);
    },

    exportProfileJson() {
      return JSON.stringify(cloneProfile(profile), null, 2);
    },

    importProfileJson(jsonStr) {
      const next = validateAndParseProfile(jsonStr);
      profile = next;
      persistProfile(profile);
      lastArmSwitchState = null;
      lastModeSwitchIndex = null;
      switchEval.reset();
      return cloneProfile(profile);
    },

    on(eventName, handler) {
      const set = listeners[eventName];
      if (!set || typeof handler !== 'function') return () => {};
      set.add(handler);
      return () => {
        set.delete(handler);
      };
    },

    dispose() {
      gamepadAdapter.dispose?.();
      webHidAdapter.dispose?.();
      webSerialAdapter.dispose?.();
      keyboardAdapter.dispose?.();
      listeners.devicechange.clear();
      listeners.disconnect.clear();
      listeners.calibrationchange.clear();
    },
  };
}
