/**
 * Browser Gamepad API adapter with EdgeTX / RadioMaster / ELRS BLE auto-detection.
 * Safe to import in Node 22 (guards window/navigator globals and supports DI mocks).
 */

const FPV_RADIO_PATTERNS = [
  /1209[:\-\s].*4f54/i,
  /vendor:\s*1209\s+product:\s*4f54/i,
  /edgetx/i,
  /opentx/i,
  /radiomaster/i,
  /jumper/i,
  /elrs/i,
  /expresslrs/i,
  /tbs\s*(tango|mambo)/i,
  /frsky/i,
  /betafpv/i,
  /tx16s|tx12|zorro|pocket|boxer/i,
];

function defaultNowMs() {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function defaultGetGamepads() {
  if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
    return [];
  }
  try {
    return Array.from(navigator.getGamepads() || []);
  } catch {
    return [];
  }
}

/**
 * Parse VID:PID pair from a browser Gamepad.id string.
 * Handles Chrome ("Vendor: 1209 Product: 4f54"), Firefox ("1209-4f54-..."), and "1209:4f54".
 * @param {string} id
 * @returns {string|null}
 */
export function parseGamepadVidPid(id = '') {
  const s = String(id);
  const chromeMatch = s.match(/vendor:\s*([0-9a-f]{4})\s+product:\s*([0-9a-f]{4})/i);
  if (chromeMatch) {
    return `${chromeMatch[1].toUpperCase()}:${chromeMatch[2].toUpperCase()}`;
  }
  const ffMatch = s.match(/\b([0-9a-f]{4})-([0-9a-f]{4})-/i);
  if (ffMatch) {
    return `${ffMatch[1].toUpperCase()}:${ffMatch[2].toUpperCase()}`;
  }
  const colonMatch = s.match(/\b([0-9a-f]{4}):([0-9a-f]{4})\b/i);
  if (colonMatch) {
    return `${colonMatch[1].toUpperCase()}:${colonMatch[2].toUpperCase()}`;
  }
  return null;
}

/**
 * Returns true if the gamepad matches known EdgeTX, RadioMaster, or ELRS BLE identifiers.
 * @param {string} id
 * @returns {boolean}
 */
export function isFpvRadioId(id = '') {
  const s = String(id);
  return FPV_RADIO_PATTERNS.some((re) => re.test(s));
}

function snapshotButtons(buttons) {
  if (!buttons) return [];
  const out = new Array(buttons.length);
  for (let i = 0; i < buttons.length; i++) {
    const b = buttons[i];
    out[i] = typeof b === 'boolean' ? b : Boolean(b?.pressed || (b?.value ?? 0) > 0.5);
  }
  return out;
}

function hasValueChanged(prevAxes, nextAxes, prevButtons, nextButtons) {
  if (prevAxes.length !== nextAxes.length || prevButtons.length !== nextButtons.length) return true;
  for (let i = 0; i < nextAxes.length; i++) {
    if (Math.abs((prevAxes[i] ?? 0) - (nextAxes[i] ?? 0)) > 1e-4) return true;
  }
  for (let i = 0; i < nextButtons.length; i++) {
    if (prevButtons[i] !== nextButtons[i]) return true;
  }
  return false;
}

/**
 * Create a Gamepad API adapter.
 * @param {{
 *   getGamepads?: () => Array<object|null>,
 *   eventTarget?: EventTarget|null,
 *   nowMs?: () => number,
 *   onConnect?: (info: object) => void,
 *   onDisconnect?: (info: object) => void,
 * }} [options]
 */
export function createGamepadAdapter(options = {}) {
  const getGamepads = options.getGamepads ?? defaultGetGamepads;
  const eventTarget = options.eventTarget !== undefined
    ? options.eventTarget
    : (typeof window !== 'undefined' ? window : null);
  const clock = options.nowMs ?? defaultNowMs;

  let activeIndex = null;
  let activeId = null;
  let activeVidPid = null;
  let activeIsStandard = false;
  let lastTimestamp = -1;
  let lastUpdateMs = 0;
  let updateRateHz = 0;
  let rawAxes = [];
  let rawButtons = [];
  let connected = false;

  function pickPreferredGamepad(list) {
    const valid = list.filter((gp) => gp && gp.connected !== false);
    if (valid.length === 0) return null;
    const preferred = valid.find((gp) => isFpvRadioId(gp.id));
    if (preferred) return preferred;
    if (activeIndex !== null) {
      const same = valid.find((gp) => gp.index === activeIndex);
      if (same) return same;
    }
    return valid[0];
  }

  function handleConnectedEvent(event) {
    const gp = event?.gamepad;
    if (!gp) return;
    if (!connected || isFpvRadioId(gp.id)) {
      activeIndex = gp.index;
      activeId = gp.id || 'Gamepad';
      activeVidPid = parseGamepadVidPid(activeId);
      activeIsStandard = gp.mapping === 'standard';
      connected = true;
      lastTimestamp = gp.timestamp ?? -1;
      lastUpdateMs = clock();
      updateRateHz = 0;
      rawAxes = Array.from(gp.axes || []);
      rawButtons = snapshotButtons(gp.buttons);
      options.onConnect?.(getInfo());
    }
  }

  function handleDisconnectedEvent(event) {
    const gp = event?.gamepad;
    if (activeIndex !== null && (!gp || gp.index === activeIndex)) {
      const prev = getInfo();
      resetState();
      options.onDisconnect?.({ ...prev, reason: 'gamepaddisconnected' });
    }
  }

  function resetState() {
    connected = false;
    activeIndex = null;
    activeId = null;
    activeVidPid = null;
    activeIsStandard = false;
    lastTimestamp = -1;
    lastUpdateMs = 0;
    updateRateHz = 0;
    rawAxes = [];
    rawButtons = [];
  }

  function getInfo() {
    return {
      connected,
      source: 'gamepad',
      index: activeIndex,
      deviceName: activeId || '',
      vidPid: activeVidPid,
      isStandardGamepad: activeIsStandard,
      isFpvRadio: activeId ? isFpvRadioId(activeId) : false,
    };
  }

  if (eventTarget && typeof eventTarget.addEventListener === 'function') {
    eventTarget.addEventListener('gamepadconnected', handleConnectedEvent);
    eventTarget.addEventListener('gamepaddisconnected', handleDisconnectedEvent);
  }

  return {
    isSupported() {
      return options.getGamepads
        ? true
        : (typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function');
    },

    isConnected() {
      return connected;
    },

    getDevices() {
      const list = getGamepads() || [];
      return list
        .filter((gp) => gp && gp.connected !== false)
        .map((gp) => ({
          index: gp.index,
          id: gp.id || 'Gamepad',
          vidPid: parseGamepadVidPid(gp.id || ''),
          isStandardGamepad: gp.mapping === 'standard',
          isFpvRadio: isFpvRadioId(gp.id || ''),
          axesCount: gp.axes?.length ?? 0,
          buttonsCount: gp.buttons?.length ?? 0,
        }));
    },

    getSelectedDevice() {
      return connected ? getInfo() : null;
    },

    poll(nowMs = clock()) {
      const list = getGamepads() || [];
      const selected = pickPreferredGamepad(list);

      if (!selected) {
        if (connected) {
          const prev = getInfo();
          resetState();
          options.onDisconnect?.({ ...prev, reason: 'gamepad_removed' });
        }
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

      const wasConnected = connected;
      const switchedDevice = activeIndex !== selected.index || activeId !== (selected.id || 'Gamepad');
      if (!wasConnected || switchedDevice) {
        activeIndex = selected.index;
        activeId = selected.id || 'Gamepad';
        activeVidPid = parseGamepadVidPid(activeId);
        activeIsStandard = selected.mapping === 'standard';
        connected = true;
        lastTimestamp = selected.timestamp ?? -1;
        lastUpdateMs = nowMs;
        updateRateHz = 0;
        rawAxes = Array.from(selected.axes || []);
        rawButtons = snapshotButtons(selected.buttons);
        options.onConnect?.(getInfo());
      } else {
        const nextAxes = Array.from(selected.axes || []);
        const nextButtons = snapshotButtons(selected.buttons);
        const ts = selected.timestamp;
        const tsAdvanced = typeof ts === 'number' && ts > lastTimestamp;
        const changed = hasValueChanged(rawAxes, nextAxes, rawButtons, nextButtons);

        if (tsAdvanced || changed) {
          const dtMs = nowMs - lastUpdateMs;
          if (dtMs > 0.5 && dtMs < 2000) {
            const instHz = 1000 / dtMs;
            updateRateHz = updateRateHz > 0 ? updateRateHz * 0.8 + instHz * 0.2 : instHz;
          }
          if (typeof ts === 'number') lastTimestamp = ts;
          lastUpdateMs = nowMs;
        } else if (nowMs - lastUpdateMs > 1500) {
          updateRateHz = 0;
        }

        rawAxes = nextAxes;
        rawButtons = nextButtons;
      }

      const packetAgeMs = Math.max(0, nowMs - lastUpdateMs);
      return {
        connected: true,
        rawAxes: rawAxes.slice(),
        rawButtons: rawButtons.slice(),
        deviceName: activeId,
        vidPid: activeVidPid,
        isStandardGamepad: activeIsStandard,
        updateRateHz: Math.round(updateRateHz * 10) / 10,
        packetAgeMs,
        linkQuality: 100,
        failsafe: false,
      };
    },

    dispose() {
      if (eventTarget && typeof eventTarget.removeEventListener === 'function') {
        eventTarget.removeEventListener('gamepadconnected', handleConnectedEvent);
        eventTarget.removeEventListener('gamepaddisconnected', handleDisconnectedEvent);
      }
      resetState();
    },
  };
}
