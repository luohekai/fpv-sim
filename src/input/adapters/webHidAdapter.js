/**
 * WebHID adapter for direct 11-bit/16-bit EdgeTX Classic USB HID Joystick input
 * and generic HID gamepads/joysticks. Never throws when WebHID is unavailable.
 */

import {
  EDGETX_VID,
  EDGETX_PID,
  decodeEdgeTxHidReport,
  decodeGenericHidReport,
} from '../protocols/edgetxHid.js';

function defaultNowMs() {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function formatVidPid(vid, pid) {
  if (typeof vid !== 'number' || typeof pid !== 'number') return null;
  const v = vid.toString(16).toUpperCase().padStart(4, '0');
  const p = pid.toString(16).toUpperCase().padStart(4, '0');
  return `${v}:${p}`;
}

function isEdgeTxDevice(device) {
  if (!device) return false;
  if (device.vendorId === EDGETX_VID && device.productId === EDGETX_PID) return true;
  const name = String(device.productName || '');
  return /edgetx|opentx|radiomaster|jumper/i.test(name);
}

const DEFAULT_HID_FILTERS = [
  { vendorId: EDGETX_VID, productId: EDGETX_PID },
  { usagePage: 0x01, usage: 0x04 }, // Joystick
  { usagePage: 0x01, usage: 0x05 }, // Game Pad
  { usagePage: 0x01, usage: 0x08 }, // Multi-axis Controller
];

/**
 * Create a WebHID controller adapter.
 * @param {{
 *   hid?: object|null,
 *   nowMs?: () => number,
 *   onConnect?: (info: object) => void,
 *   onDisconnect?: (info: object) => void,
 * }} [options]
 */
export function createWebHidAdapter(options = {}) {
  const hid = options.hid !== undefined
    ? options.hid
    : (typeof navigator !== 'undefined' && 'hid' in navigator ? navigator.hid : null);
  const clock = options.nowMs ?? defaultNowMs;

  let device = null;
  let connected = false;
  let rawAxes = [];
  let rawButtons = [];
  let lastUpdateMs = 0;
  let updateRateHz = 0;
  let deviceName = '';
  let vidPid = null;
  let intentionalClose = false;

  function decodeReport(event) {
    const view = event?.data;
    if (!view) return null;
    const len = view.byteLength ?? 0;
    const knownEdgeTxLength = len === 19 || len === 16 || len === 14 || len === 11;
    if (isEdgeTxDevice(device) && knownEdgeTxLength) {
      return decodeEdgeTxHidReport(view);
    }
    if (device?.collections?.length) {
      const generic = decodeGenericHidReport(view, device.collections, event.reportId ?? 0);
      if (generic.axes.length > 0 || generic.buttons.length > 0) {
        return generic;
      }
    }
    return decodeEdgeTxHidReport(view);
  }

  function handleInputReport(event) {
    const decoded = decodeReport(event);
    if (!decoded) return;
    const now = clock();
    if (lastUpdateMs > 0) {
      const dtMs = now - lastUpdateMs;
      if (dtMs > 0.5 && dtMs < 2000) {
        const instHz = 1000 / dtMs;
        updateRateHz = updateRateHz > 0 ? updateRateHz * 0.85 + instHz * 0.15 : instHz;
      }
    }
    lastUpdateMs = now;
    rawAxes = decoded.axes;
    rawButtons = decoded.buttons;
  }

  function clearDevice() {
    if (device && typeof device.removeEventListener === 'function') {
      device.removeEventListener('inputreport', handleInputReport);
    }
    device = null;
    connected = false;
    rawAxes = [];
    rawButtons = [];
    lastUpdateMs = 0;
    updateRateHz = 0;
    deviceName = '';
    vidPid = null;
  }

  function handleHidDisconnect(event) {
    const removed = event?.device;
    if (!device || (removed && removed !== device)) return;
    const info = { source: 'webhid', deviceName, vidPid, reason: 'hid_disconnect' };
    clearDevice();
    if (!intentionalClose) {
      options.onDisconnect?.(info);
    }
  }

  if (hid && typeof hid.addEventListener === 'function') {
    hid.addEventListener('disconnect', handleHidDisconnect);
  }

  async function attachDevice(selected) {
    if (device && device !== selected) {
      await disconnect();
    }
    intentionalClose = false;
    device = selected;
    if (!device.opened && typeof device.open === 'function') {
      await device.open();
    }
    if (typeof device.addEventListener === 'function') {
      device.addEventListener('inputreport', handleInputReport);
    }
    deviceName = device.productName || (isEdgeTxDevice(device) ? 'EdgeTX Joystick' : 'HID Controller');
    vidPid = formatVidPid(device.vendorId, device.productId);
    connected = true;
    lastUpdateMs = clock();
    updateRateHz = 0;
    options.onConnect?.({ source: 'webhid', deviceName, vidPid });
    return { ok: true, deviceName, vidPid };
  }

  async function disconnect() {
    intentionalClose = true;
    const target = device;
    clearDevice();
    if (target && target.opened && typeof target.close === 'function') {
      try {
        await target.close();
      } catch {
        // Ignore close errors on already-unplugged hardware
      }
    }
    intentionalClose = false;
  }

  return {
    isSupported() {
      return Boolean(hid && typeof hid.requestDevice === 'function');
    },

    isConnected() {
      return connected;
    },

    async tryAutoConnect() {
      if (!hid || typeof hid.getDevices !== 'function') return { ok: false, error: 'WebHID not supported' };
      try {
        const devices = await hid.getDevices();
        if (!devices || devices.length === 0) return { ok: false, error: 'No granted HID devices' };
        const preferred = devices.find(isEdgeTxDevice) || devices[0];
        return await attachDevice(preferred);
      } catch (err) {
        return { ok: false, error: err?.message || String(err) };
      }
    },

    async connect({ filters = DEFAULT_HID_FILTERS } = {}) {
      if (!hid || typeof hid.requestDevice !== 'function') {
        return { ok: false, error: 'WebHID is not supported in this browser (use Chrome over HTTPS or localhost).' };
      }
      try {
        const devices = await hid.requestDevice({ filters });
        if (!devices || devices.length === 0) {
          return { ok: false, error: 'No HID device selected.' };
        }
        return await attachDevice(devices[0]);
      } catch (err) {
        return { ok: false, error: err?.message || String(err) };
      }
    },

    disconnect,

    poll(nowMs = clock()) {
      if (!connected) {
        return {
          connected: false,
          rawAxes: [],
          rawButtons: [],
          deviceName: '',
          vidPid: null,
          isStandardGamepad: false,
          updateRateHz: 0,
          packetAgeMs: Infinity,
          linkQuality: 0,
          failsafe: false,
        };
      }
      const packetAgeMs = lastUpdateMs > 0 ? Math.max(0, nowMs - lastUpdateMs) : Infinity;
      if (packetAgeMs > 1500) updateRateHz = 0;
      return {
        connected: true,
        rawAxes: rawAxes.slice(),
        rawButtons: rawButtons.slice(),
        deviceName,
        vidPid,
        isStandardGamepad: false,
        updateRateHz: Math.round(updateRateHz * 10) / 10,
        packetAgeMs,
        linkQuality: 100,
        failsafe: false,
      };
    },

    dispose() {
      if (hid && typeof hid.removeEventListener === 'function') {
        hid.removeEventListener('disconnect', handleHidDisconnect);
      }
      void disconnect();
    },
  };
}
