/**
 * Web Serial adapter for CRSF (420000 8N1) and SBUS (100000 8E2) radio links.
 * Safe to import in Node 22 (guards navigator.serial and supports mock serial providers).
 */

import { createCrsfParser } from '../protocols/crsf.js';
import { createSbusParser } from '../protocols/sbus.js';

function defaultNowMs() {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function formatVidPid(info) {
  if (!info || typeof info.usbVendorId !== 'number' || typeof info.usbProductId !== 'number') {
    return null;
  }
  const v = info.usbVendorId.toString(16).toUpperCase().padStart(4, '0');
  const p = info.usbProductId.toString(16).toUpperCase().padStart(4, '0');
  return `${v}:${p}`;
}

/**
 * Create a Web Serial adapter for CRSF / SBUS.
 * @param {{
 *   serial?: object|null,
 *   nowMs?: () => number,
 *   onConnect?: (info: object) => void,
 *   onDisconnect?: (info: object) => void,
 * }} [options]
 */
export function createWebSerialAdapter(options = {}) {
  const serial = options.serial !== undefined
    ? options.serial
    : (typeof navigator !== 'undefined' && 'serial' in navigator ? navigator.serial : null);
  const clock = options.nowMs ?? defaultNowMs;

  let port = null;
  let reader = null;
  let connected = false;
  let protocol = null;
  let baudRate = 0;
  let deviceName = '';
  let vidPid = null;
  let rawAxes = [];
  let rawButtons = [];
  let lastUpdateMs = 0;
  let updateRateHz = 0;
  let linkQuality = 0;
  let failsafe = false;
  let intentionalClose = false;
  let parser = null;

  function recordFrameTiming() {
    const now = clock();
    if (lastUpdateMs > 0) {
      const dtMs = now - lastUpdateMs;
      if (dtMs > 0.5 && dtMs < 2000) {
        const instHz = 1000 / dtMs;
        updateRateHz = updateRateHz > 0 ? updateRateHz * 0.85 + instHz * 0.15 : instHz;
      }
    }
    lastUpdateMs = now;
  }

  function resetState() {
    port = null;
    reader = null;
    connected = false;
    protocol = null;
    baudRate = 0;
    deviceName = '';
    vidPid = null;
    rawAxes = [];
    rawButtons = [];
    lastUpdateMs = 0;
    updateRateHz = 0;
    linkQuality = 0;
    failsafe = false;
    parser = null;
  }

  function triggerUnexpectedDisconnect(reason) {
    if (!connected && !port) return;
    const info = { source: 'webserial', protocol, deviceName, vidPid, reason };
    resetState();
    options.onDisconnect?.(info);
  }

  function handleSerialDisconnect(event) {
    if (!port) return;
    if (event?.target && event.target !== port && event?.port && event.port !== port) return;
    if (intentionalClose) return;
    triggerUnexpectedDisconnect('serial_disconnect');
  }

  if (serial && typeof serial.addEventListener === 'function') {
    serial.addEventListener('disconnect', handleSerialDisconnect);
  }

  function buildParser(proto) {
    if (proto === 'sbus') {
      return createSbusParser({
        onFrame(frame) {
          recordFrameTiming();
          rawAxes = frame.channels.slice();
          const auxBtns = frame.channels.slice(4).map((v) => v > 0);
          rawButtons = [...auxBtns, frame.ch17, frame.ch18];
          linkQuality = frame.frameLost ? 0 : 100;
          failsafe = frame.failsafe;
        },
      });
    }

    return createCrsfParser({
      onRcChannels(frame) {
        recordFrameTiming();
        rawAxes = frame.channels.slice();
        rawButtons = frame.channels.slice(4).map((v) => v > 0);
        failsafe = false;
      },
      onLinkStats(stats) {
        linkQuality = stats.linkQuality;
      },
    });
  }

  async function readLoop(activePort, activeParser) {
    try {
      while (activePort.readable && !intentionalClose) {
        reader = activePort.readable.getReader();
        try {
          while (!intentionalClose) {
            const { value, done } = await reader.read();
            if (done) {
              if (!intentionalClose) {
                triggerUnexpectedDisconnect('serial_eof');
              }
              return;
            }
            if (value && value.byteLength > 0) {
              activeParser.push(value);
            }
          }
        } finally {
          try {
            reader.releaseLock();
          } catch {
            // Reader may already be released during abrupt unplug
          }
          reader = null;
        }
      }
    } catch (err) {
      if (!intentionalClose) {
        triggerUnexpectedDisconnect(err?.message || 'serial_read_error');
      }
    }
  }

  async function disconnect() {
    intentionalClose = true;
    const activeReader = reader;
    const activePort = port;
    resetState();
    if (activeReader) {
      try {
        await activeReader.cancel();
      } catch {
        // Ignore cancel errors on unplugged port
      }
    }
    if (activePort && typeof activePort.close === 'function') {
      try {
        await activePort.close();
      } catch {
        // Ignore close errors
      }
    }
    intentionalClose = false;
  }

  return {
    isSupported() {
      return Boolean(serial && typeof serial.requestPort === 'function');
    },

    isConnected() {
      return connected;
    },

    async connect({ protocol: proto = 'crsf', baudRate: customBaud } = {}) {
      if (!serial || typeof serial.requestPort !== 'function') {
        return {
          ok: false,
          error: 'Web Serial is not supported in this browser (use Chrome over HTTPS or localhost).',
        };
      }
      if (proto !== 'crsf' && proto !== 'sbus') {
        return { ok: false, error: `Unsupported serial protocol: ${proto}` };
      }

      const serialOpts = proto === 'sbus'
        ? { baudRate: customBaud ?? 100000, dataBits: 8, stopBits: 2, parity: 'even' }
        : { baudRate: customBaud ?? 420000, dataBits: 8, stopBits: 1, parity: 'none' };

      try {
        const selectedPort = await serial.requestPort();
        if (!selectedPort) {
          return { ok: false, error: 'No serial port selected.' };
        }
        await disconnect();
        intentionalClose = false;
        await selectedPort.open(serialOpts);

        port = selectedPort;
        protocol = proto;
        baudRate = serialOpts.baudRate;
        const info = typeof port.getInfo === 'function' ? port.getInfo() : null;
        vidPid = formatVidPid(info);
        deviceName = proto === 'sbus' ? `SBUS Serial (${baudRate})` : `CRSF Serial (${baudRate})`;
        connected = true;
        lastUpdateMs = clock();
        updateRateHz = 0;
        linkQuality = 100;
        failsafe = false;
        parser = buildParser(proto);

        options.onConnect?.({ source: 'webserial', protocol, baudRate, deviceName, vidPid });
        // Fire-and-forget read loop; disconnects notify via onDisconnect
        void readLoop(port, parser);

        return { ok: true, protocol, baudRate, deviceName, vidPid };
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
        linkQuality,
        failsafe,
      };
    },

    dispose() {
      if (serial && typeof serial.removeEventListener === 'function') {
        serial.removeEventListener('disconnect', handleSerialDisconnect);
      }
      void disconnect();
    },
  };
}
