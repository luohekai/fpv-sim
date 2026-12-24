import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CRSF_SYNC_FLIGHT_CONTROLLER,
  CRSF_SYNC_TRANSMITTER,
  CRSF_SYNC_HANDSET,
  CRSF_TYPE_LINK_STATISTICS,
  CRSF_TYPE_RC_CHANNELS_PACKED,
  CRSF_TICKS_MIN,
  CRSF_TICKS_CENTER,
  CRSF_TICKS_MAX,
  crc8DvbS2,
  encodeCrsfRcFrame,
  encodeCrsfLinkStatsFrame,
  createCrsfParser,
} from '../src/input/protocols/crsf.js';

import {
  SBUS_HEADER,
  SBUS_TICKS_MIN,
  SBUS_TICKS_CENTER,
  SBUS_TICKS_MAX,
  encodeSbusFrame,
  createSbusParser,
} from '../src/input/protocols/sbus.js';

import {
  EDGETX_VID,
  EDGETX_PID,
  encodeEdgeTxHidReport,
  decodeEdgeTxHidReport,
  decodeGenericHidReport,
} from '../src/input/protocols/edgetxHid.js';

import {
  applyAxisCalibration,
  evalTwoPosSwitch,
  evalThreePosSwitch,
  createCalibrationWizard,
  DEFAULT_PROFILE,
  cloneProfile,
} from '../src/input/calibration.js';

import { createKeyboardAdapter } from '../src/input/adapters/keyboardAdapter.js';
import { createWebSerialAdapter } from '../src/input/adapters/webSerialAdapter.js';
import { createWebHidAdapter } from '../src/input/adapters/webHidAdapter.js';
import { createGamepadAdapter } from '../src/input/adapters/gamepadAdapter.js';
import { createInputHub } from '../src/input/inputHub.js';

function createFakeEventTarget() {
  const map = new Map();
  return {
    addEventListener(type, fn) {
      if (!map.has(type)) map.set(type, new Set());
      map.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      map.get(type)?.delete(fn);
    },
    dispatch(type, event) {
      for (const fn of map.get(type) || []) fn(event);
    },
  };
}

function createMemoryStorage() {
  const store = new Map();
  return {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); },
  };
}

// ---------------------------------------------------------------------------
// 1. CRSF protocol parser & encoder
// ---------------------------------------------------------------------------
test('CRSF 0x16 RC_CHANNELS_PACKED roundtrip, sync bytes, CRC8 rejection, noise resync, and 0x14 Link Stats', () => {
  // Known CRC8 DVB-S2 check: empty input is 0x00, non-empty deterministic
  assert.equal(crc8DvbS2(new Uint8Array([])), 0);
  const sampleTicks = [
    CRSF_TICKS_MIN,
    CRSF_TICKS_CENTER,
    CRSF_TICKS_MAX,
    1400,
    1811,
    172,
    992,
    500,
    1200,
    1024,
    250,
    1750,
    992,
    992,
    1811,
    172,
  ];

  for (const sync of [CRSF_SYNC_FLIGHT_CONTROLLER, CRSF_SYNC_TRANSMITTER, CRSF_SYNC_HANDSET]) {
    const frame = encodeCrsfRcFrame(sampleTicks, { sync });
    assert.equal(frame.length, 26);
    assert.equal(frame[0], sync);
    assert.equal(frame[2], CRSF_TYPE_RC_CHANNELS_PACKED);

    const parser = createCrsfParser();
    // Feed in fragmented chunks to verify streaming reassembly
    const part1 = parser.push(frame.subarray(0, 7));
    assert.equal(part1.length, 0);
    const part2 = parser.push(frame.subarray(7));
    assert.equal(part2.length, 1);

    const decoded = part2[0];
    assert.equal(decoded.sync, sync);
    assert.equal(decoded.type, CRSF_TYPE_RC_CHANNELS_PACKED);
    assert.deepEqual(decoded.rawChannels, sampleTicks);
    assert.equal(decoded.channels[0], -1);
    assert.equal(decoded.channels[1], 0);
    assert.equal(decoded.channels[2], 1);
  }

  // Corrupt CRC rejection + noise resync including false sync bytes
  const validFrame = encodeCrsfRcFrame(sampleTicks);
  const corrupted = validFrame.slice();
  corrupted[10] ^= 0x55; // flips payload bit -> CRC mismatch

  const linkFrame = encodeCrsfLinkStatsFrame({
    uplinkRssi1Dbm: -58,
    uplinkRssi2Dbm: -64,
    linkQuality: 98,
    uplinkSnrDb: -3,
    activeAntenna: 1,
    rfMode: 3,
    uplinkTxPower: 2,
    downlinkRssiDbm: -70,
    downlinkLinkQuality: 95,
    downlinkSnrDb: 6,
  });

  const stream = new Uint8Array([
    0xaa, 0x00, 0xc8, 0xff, // noise + false sync with invalid len
    ...corrupted,           // corrupted RC frame
    0x13, 0x37, 0xee,       // more noise
    ...validFrame,          // valid RC frame
    ...linkFrame,           // valid Link Statistics frame
  ]);

  const errors = [];
  const rcFrames = [];
  const linkFrames = [];
  const parser = createCrsfParser({
    onError: (e) => errors.push(e.reason),
    onRcChannels: (f) => rcFrames.push(f),
    onLinkStats: (f) => linkFrames.push(f),
  });
  parser.push(stream);

  assert.ok(errors.includes('crc_mismatch'));
  assert.equal(rcFrames.length, 1);
  assert.deepEqual(rcFrames[0].rawChannels, sampleTicks);
  assert.equal(linkFrames.length, 1);
  assert.equal(linkFrames[0].type, CRSF_TYPE_LINK_STATISTICS);
  assert.equal(linkFrames[0].uplinkRssi1Dbm, -58);
  assert.equal(linkFrames[0].uplinkRssi2Dbm, -64);
  assert.equal(linkFrames[0].linkQuality, 98);
  assert.equal(linkFrames[0].uplinkSnrDb, -3);
  assert.equal(linkFrames[0].activeAntenna, 1);
  assert.equal(linkFrames[0].downlinkRssiDbm, -70);
  assert.equal(linkFrames[0].downlinkSnrDb, 6);
  assert.ok(parser.getStats().crcErrors >= 1);
  assert.ok(parser.getStats().resyncBytes >= 5);
});

// ---------------------------------------------------------------------------
// 2. SBUS 25-byte frame parser & encoder
// ---------------------------------------------------------------------------
test('SBUS 25-byte 0x0F roundtrip, custom range, SBUS2 footer, frameLost and failsafe flags', () => {
  const ticks = [
    SBUS_TICKS_MIN,
    SBUS_TICKS_CENTER,
    SBUS_TICKS_MAX,
    600, 1800, 200, 992, 1100,
    992, 992, 992, 992, 992, 992, 172, 1811,
  ];
  const frameNormal = encodeSbusFrame(ticks, { footer: 0x00 });
  const frameLostFs = encodeSbusFrame(ticks, {
    ch17: true,
    ch18: true,
    frameLost: true,
    failsafe: true,
    footer: 0x14, // SBUS2 variant footer
  });
  const badFooter = encodeSbusFrame(ticks, { footer: 0xff });

  assert.equal(frameNormal.length, 25);
  assert.equal(frameNormal[0], SBUS_HEADER);

  const parser = createSbusParser();
  const out = parser.push(new Uint8Array([0x55, 0xaa, ...badFooter, ...frameNormal, ...frameLostFs]));

  assert.equal(out.length, 2);
  assert.deepEqual(out[0].rawChannels, ticks);
  assert.equal(out[0].channels[0], -1);
  assert.equal(out[0].channels[1], 0);
  assert.equal(out[0].channels[2], 1);
  assert.equal(out[0].frameLost, false);
  assert.equal(out[0].failsafe, false);
  assert.equal(out[0].ch17, false);

  assert.equal(out[1].ch17, true);
  assert.equal(out[1].ch18, true);
  assert.equal(out[1].frameLost, true);
  assert.equal(out[1].failsafe, true);
  assert.equal(out[1].footer, 0x14);
  assert.ok(parser.getStats().footerErrors >= 1);

  // Custom 200..1800 range mapping
  const customParser = createSbusParser({ min: 200, max: 1800 });
  const customRes = customParser.push(encodeSbusFrame([200, 1000, 1800, 600, ...Array(12).fill(1000)]));
  assert.equal(customRes[0].channels[0], -1);
  assert.equal(customRes[0].channels[1], 0);
  assert.equal(customRes[0].channels[2], 1);
  assert.ok(Math.abs(customRes[0].channels[3] - (-0.5)) < 1e-6);
});

// ---------------------------------------------------------------------------
// 3. EdgeTX 8-axis 11-bit HID report decoding + generic fallback
// ---------------------------------------------------------------------------
test('EdgeTX HID decoder handles 19B, 16B, 14B, and 11B layouts plus signed/unsigned formats and generic descriptors', () => {
  const buttons = Array(24).fill(false);
  buttons[0] = true;
  buttons[7] = true;
  buttons[16] = true;
  buttons[23] = true;

  // 19-byte standard EdgeTX: 3B buttons + 8 x 16-bit unsigned 0..2047
  const rawU11 = [0, 1024, 2047, 512, 1536, 1024, 0, 2047];
  const rep19 = encodeEdgeTxHidReport({ buttons, axes: rawU11, layout: '19b', format: 'unsigned11' });
  assert.equal(rep19.length, 19);
  const d19 = decodeEdgeTxHidReport(rep19);
  assert.equal(d19.layout, '19b_btn_u16');
  assert.equal(d19.format, 'unsigned11');
  assert.equal(d19.buttons[0], true);
  assert.equal(d19.buttons[1], false);
  assert.equal(d19.buttons[7], true);
  assert.equal(d19.buttons[16], true);
  assert.equal(d19.buttons[23], true);
  assert.deepEqual(d19.rawAxes, rawU11);
  assert.equal(d19.axes[0], -1);
  assert.equal(d19.axes[1], 0);
  assert.equal(d19.axes[2], 1);
  assert.ok(Math.abs(d19.axes[3] - (-0.5)) < 0.01);
  assert.ok(Math.abs(d19.axes[4] - 0.5) < 0.01);

  // 16-byte no-button signed11 (-1024..1024)
  const rawS11 = [-1024, 0, 1024, -512, 512, 0, 1024, -1024];
  const rep16 = encodeEdgeTxHidReport({ axes: rawS11, layout: '16b', format: 'signed11' });
  assert.equal(rep16.length, 16);
  const d16 = decodeEdgeTxHidReport(rep16);
  assert.equal(d16.layout, '16b_u16');
  assert.equal(d16.format, 'signed11');
  assert.deepEqual(d16.rawAxes, rawS11);
  assert.equal(d16.axes[0], -1);
  assert.equal(d16.axes[1], 0);
  assert.equal(d16.axes[2], 1);

  // 11-byte packed 8 x 11-bit
  const rep11 = encodeEdgeTxHidReport({ axes: rawU11, layout: '11b' });
  assert.equal(rep11.length, 11);
  const d11 = decodeEdgeTxHidReport(rep11);
  assert.equal(d11.layout, '11b_p11');
  assert.deepEqual(d11.rawAxes, rawU11);
  assert.equal(d11.axes[0], -1);
  assert.equal(d11.axes[2], 1);

  // 14-byte buttons + packed 8 x 11-bit
  const rep14 = encodeEdgeTxHidReport({ buttons, axes: rawU11, layout: '14b' });
  assert.equal(rep14.length, 14);
  const d14 = decodeEdgeTxHidReport(rep14);
  assert.equal(d14.layout, '14b_btn_p11');
  assert.equal(d14.buttons[23], true);
  assert.deepEqual(d14.rawAxes, rawU11);

  // Generic HID descriptor fallback (4 buttons + 2 signed 16-bit axes)
  const genericBuf = new ArrayBuffer(5);
  const genericView = new DataView(genericBuf);
  genericView.setUint8(0, 0b00001010); // button 1 & 3 pressed
  genericView.setInt16(1, -1000, true);
  genericView.setInt16(3, 1000, true);
  const collections = [{
    inputReports: [{
      reportId: 0,
      items: [
        { reportSize: 1, reportCount: 4, logicalMinimum: 0, logicalMaximum: 1, usages: [0x00090001] },
        { reportSize: 4, reportCount: 1, isConstant: true },
        { reportSize: 16, reportCount: 2, logicalMinimum: -1000, logicalMaximum: 1000, usages: [0x00010030] },
      ],
    }],
  }];
  const dg = decodeGenericHidReport(genericView, collections, 0);
  assert.deepEqual(dg.buttons, [false, true, false, true]);
  assert.equal(dg.axes[0], -1);
  assert.equal(dg.axes[1], 1);

  // Verify WebHID adapter detects EdgeTX VID/PID & decodes inputreport safely
  const mockDevice = Object.assign(createFakeEventTarget(), {
    vendorId: EDGETX_VID,
    productId: EDGETX_PID,
    productName: 'RadioMaster Pocket Joystick',
    opened: false,
    async open() { this.opened = true; },
    async close() { this.opened = false; },
  });
  const mockHid = Object.assign(createFakeEventTarget(), {
    async requestDevice() { return [mockDevice]; },
    async getDevices() { return [mockDevice]; },
  });
  const hidAdapter = createWebHidAdapter({ hid: mockHid, nowMs: () => 100 });
  assert.equal(hidAdapter.isSupported(), true);
  return hidAdapter.connect().then((res) => {
    assert.equal(res.ok, true);
    assert.equal(res.vidPid, '1209:4F54');
    const view = new DataView(rep19.buffer, rep19.byteOffset, rep19.byteLength);
    mockDevice.dispatch('inputreport', { data: view, reportId: 0 });
    const snap = hidAdapter.poll(120);
    assert.equal(snap.connected, true);
    assert.equal(snap.rawAxes[0], -1);
    assert.equal(snap.rawAxes[2], 1);
    assert.equal(snap.rawButtons[0], true);
    hidAdapter.dispose();
  });
});

// ---------------------------------------------------------------------------
// 4. Calibration wizard axis detection, inversion, min/center/max & skipSwitches
// ---------------------------------------------------------------------------
test('Calibration wizard detects axes by variance, detects polarity inversion, tracks min/center/max, and skips switches', () => {
  let saved = null;
  let current = cloneProfile(DEFAULT_PROFILE);
  const wizard = createCalibrationWizard({
    getProfile: () => current,
    onSave: (p) => { saved = p; current = p; },
  });

  const st0 = wizard.start();
  assert.equal(st0.active, true);
  assert.equal(st0.step, 'throttle');
  assert.equal(st0.totalSteps, 8);

  // Step 0: Throttle on axis 2, INVERTED (starts at +0.9, sweeps down to -0.85)
  for (const v of [0.9, 0.5, 0.1, -0.4, -0.85, 0.2]) {
    wizard.update([0, 0, v, 0, -1, -1, -1]);
  }
  let s = wizard.getState();
  assert.equal(s.detectedAxis, 2);
  assert.equal(s.inverted, true);
  assert.equal(s.mappingPreview.min, -0.85);
  assert.equal(s.mappingPreview.max, 0.9);
  wizard.nextStep();

  // Step 1: Roll on axis 0, normal (+ first)
  assert.equal(wizard.getState().step, 'roll');
  for (const v of [0.02, 0.45, 0.95, 0.02, -0.92, 0.02]) {
    wizard.update([v, 0, -0.85, 0]);
  }
  s = wizard.getState();
  assert.equal(s.detectedAxis, 0);
  assert.equal(s.inverted, false);
  assert.equal(s.mappingPreview.min, -0.92);
  assert.equal(s.mappingPreview.center, 0.02);
  assert.equal(s.mappingPreview.max, 0.95);
  wizard.nextStep();

  // Step 2: Pitch on axis 1, inverted (- first)
  assert.equal(wizard.getState().step, 'pitch');
  for (const v of [0.0, -0.5, -0.9, 0.0, 0.88, 0.0]) {
    wizard.update([0, v, -0.85, 0]);
  }
  s = wizard.getState();
  assert.equal(s.detectedAxis, 1);
  assert.equal(s.inverted, true);
  wizard.nextStep();

  // Step 3: Yaw on axis 3, normal
  assert.equal(wizard.getState().step, 'yaw');
  for (const v of [0.0, 0.6, 1.0, -1.0, 0.0]) {
    wizard.update([0, 0, -0.85, v]);
  }
  assert.equal(wizard.getState().detectedAxis, 3);
  wizard.skipSwitches();

  s = wizard.getState();
  assert.equal(s.step, 'verify');
  assert.equal(s.progress01, 1);

  const finalProfile = wizard.finishAndSave();
  assert.ok(saved);
  assert.equal(finalProfile.calibrated, true);
  assert.equal(finalProfile.axes.throttle.index, 2);
  assert.equal(finalProfile.axes.throttle.inverted, true);
  assert.equal(finalProfile.axes.roll.min, -0.92);
  assert.equal(finalProfile.axes.roll.center, 0.02);
  assert.equal(finalProfile.axes.roll.max, 0.95);
  assert.equal(finalProfile.axes.pitch.inverted, true);
  assert.equal(finalProfile.axes.yaw.index, 3);
  assert.equal(wizard.getState().active, false);
});

// ---------------------------------------------------------------------------
// 5. Deadzone & 2-pos / 3-pos switch hysteresis
// ---------------------------------------------------------------------------
test('Axis deadzone shaping and 2-pos / 3-pos switch hysteresis prevent boundary chatter', () => {
  const cfg = { min: -1, center: 0, max: 1, inverted: false, deadzone: 0.05 };
  assert.equal(applyAxisCalibration(0.0, cfg, false), 0);
  assert.equal(applyAxisCalibration(0.049, cfg, false), 0);
  assert.equal(applyAxisCalibration(-0.049, cfg, false), 0);
  assert.equal(applyAxisCalibration(1.0, cfg, false), 1);
  assert.equal(applyAxisCalibration(-1.0, cfg, false), -1);
  const justOutside = applyAxisCalibration(0.1, cfg, false);
  assert.ok(justOutside > 0 && justOutside < 0.1);

  // 2-position switch hysteresis: 0 +/- 0.12
  let sw2 = evalTwoPosSwitch(-0.5, null, { threshold: 0, hysteresis: 0.12 });
  assert.equal(sw2, false);
  for (const noisy of [-0.08, 0.0, 0.05, 0.11, -0.10, 0.09]) {
    sw2 = evalTwoPosSwitch(noisy, sw2, { threshold: 0, hysteresis: 0.12 });
    assert.equal(sw2, false, `Expected no false ON chatter at ${noisy}`);
  }
  sw2 = evalTwoPosSwitch(0.15, sw2, { threshold: 0, hysteresis: 0.12 });
  assert.equal(sw2, true);
  for (const noisy of [0.10, 0.0, -0.05, -0.11, 0.02]) {
    sw2 = evalTwoPosSwitch(noisy, sw2, { threshold: 0, hysteresis: 0.12 });
    assert.equal(sw2, true, `Expected no false OFF chatter at ${noisy}`);
  }
  sw2 = evalTwoPosSwitch(-0.15, sw2, { threshold: 0, hysteresis: 0.12 });
  assert.equal(sw2, false);

  // 3-position switch hysteresis: -0.33 / +0.33 +/- 0.08
  let sw3 = evalThreePosSwitch(-0.9, null, { lowThreshold: -0.33, highThreshold: 0.33, hysteresis: 0.08 });
  assert.equal(sw3, 0);
  sw3 = evalThreePosSwitch(-0.27, sw3, { lowThreshold: -0.33, highThreshold: 0.33, hysteresis: 0.08 });
  assert.equal(sw3, 0); // inside deadband [-0.41, -0.25]
  sw3 = evalThreePosSwitch(-0.20, sw3, { lowThreshold: -0.33, highThreshold: 0.33, hysteresis: 0.08 });
  assert.equal(sw3, 1);
  sw3 = evalThreePosSwitch(-0.38, sw3, { lowThreshold: -0.33, highThreshold: 0.33, hysteresis: 0.08 });
  assert.equal(sw3, 1); // stays mid inside band
  sw3 = evalThreePosSwitch(0.39, sw3, { lowThreshold: -0.33, highThreshold: 0.33, hysteresis: 0.08 });
  assert.equal(sw3, 1); // stays mid until > 0.41
  sw3 = evalThreePosSwitch(0.45, sw3, { lowThreshold: -0.33, highThreshold: 0.33, hysteresis: 0.08 });
  assert.equal(sw3, 2);
  sw3 = evalThreePosSwitch(0.27, sw3, { lowThreshold: -0.33, highThreshold: 0.33, hysteresis: 0.08 });
  assert.equal(sw3, 2); // stays high until < 0.25
  sw3 = evalThreePosSwitch(0.20, sw3, { lowThreshold: -0.33, highThreshold: 0.33, hysteresis: 0.08 });
  assert.equal(sw3, 1);
});

// ---------------------------------------------------------------------------
// 6. Betaflight-style arming safety interlocks (throttle_high & prearm_toggle)
// ---------------------------------------------------------------------------
test('Arming safety interlock blocks throttle_high and prearm_toggle until safe OFF->ON toggle', () => {
  let now = 0;
  let mockSnap = {
    connected: true,
    rawAxes: [0, 0, -1, 0, 1, -1, -1], // throttle=0, ARM switch STARTED ON!
    rawButtons: [],
    deviceName: 'Mock RadioMaster',
    vidPid: '1209:4F54',
    isStandardGamepad: false,
    updateRateHz: 250,
    packetAgeMs: 4,
    linkQuality: 100,
    failsafe: false,
  };

  const hub = createInputHub({
    adapters: {
      gamepad: { poll: () => ({ ...mockSnap }), dispose() {} },
      webhid: { poll: () => ({ connected: false, rawAxes: [], rawButtons: [] }), dispose() {} },
      webserial: { poll: () => ({ connected: false, rawAxes: [], rawButtons: [] }), dispose() {} },
    },
    storage: createMemoryStorage(),
    nowMs: () => now,
  });

  // Connect with arm switch ON -> blocked by prearm_toggle even at 0 throttle
  let res = hub.poll(10);
  assert.equal(res.controlFrame.armed, false);
  assert.equal(res.controlFrame.armBlockedReason, 'prearm_toggle');

  // Toggle arm switch OFF -> clears prearm_toggle
  mockSnap.rawAxes[4] = -1;
  res = hub.poll(20);
  assert.equal(res.controlFrame.armed, false);
  assert.equal(res.controlFrame.armBlockedReason, null);

  // Raise throttle > 0.05 (axis = -0.6 -> throttle = 0.2) and toggle arm switch ON -> throttle_high
  mockSnap.rawAxes[2] = -0.6;
  mockSnap.rawAxes[4] = 1;
  res = hub.poll(30);
  assert.equal(res.controlFrame.throttle > 0.05, true);
  assert.equal(res.controlFrame.armed, false);
  assert.equal(res.controlFrame.armBlockedReason, 'throttle_high');

  // Lowering throttle while switch stays ON must remain blocked until switch is turned OFF
  mockSnap.rawAxes[2] = -1;
  res = hub.poll(40);
  assert.equal(res.controlFrame.armed, false);
  assert.equal(res.controlFrame.armBlockedReason, 'throttle_high');

  // Switch OFF then ON at idle throttle -> arms cleanly!
  mockSnap.rawAxes[4] = -1;
  res = hub.poll(50);
  assert.equal(res.controlFrame.armed, false);
  mockSnap.rawAxes[4] = 1;
  res = hub.poll(60);
  assert.equal(res.controlFrame.armed, true);
  assert.equal(res.controlFrame.armBlockedReason, null);

  hub.dispose();
});

// ---------------------------------------------------------------------------
// 7. Hardware disconnect failsafe trigger, event emission & reconnect safety
// ---------------------------------------------------------------------------
test('Hardware disconnect emits disconnect event, engages failsafe, disarms, and requires safe reconnect toggle', () => {
  let now = 0;
  let gpState = {
    connected: true,
    index: 0,
    id: 'EdgeTX RadioMaster Pocket (Vendor: 1209 Product: 4f54)',
    mapping: '',
    axes: [0, 0, -1, 0, -1, -1, -1],
    buttons: [],
    timestamp: 1,
  };
  const winTarget = createFakeEventTarget();
  const gamepadAdapter = createGamepadAdapter({
    getGamepads: () => (gpState ? [gpState] : []),
    eventTarget: winTarget,
    nowMs: () => now,
  });

  const disconnects = [];
  const hub = createInputHub({
    adapters: {
      gamepad: gamepadAdapter,
      webhid: { poll: () => ({ connected: false, rawAxes: [], rawButtons: [] }), dispose() {} },
      webserial: { poll: () => ({ connected: false, rawAxes: [], rawButtons: [] }), dispose() {} },
    },
    storage: createMemoryStorage(),
    nowMs: () => now,
  });

  const unsub = hub.on('disconnect', (info) => disconnects.push(info));

  // Initial idle poll + arm
  now = 10;
  let res = hub.poll(now);
  assert.equal(res.diagnostics.connected, true);
  assert.equal(res.diagnostics.vidPid, '1209:4F54');
  assert.equal(res.controlFrame.armed, false);

  gpState.axes[4] = 1;
  gpState.timestamp = 2;
  now = 20;
  res = hub.poll(now);
  assert.equal(res.controlFrame.armed, true);

  // Unplug hardware mid-flight!
  gpState = null;
  now = 30;
  res = hub.poll(now);
  assert.equal(disconnects.length, 1);
  assert.equal(disconnects[0].source, 'gamepad');
  assert.equal(res.diagnostics.failsafe, true);
  assert.equal(res.diagnostics.connected, false);
  assert.equal(res.controlFrame.armed, false);
  assert.equal(res.controlFrame.armBlockedReason, 'failsafe');

  // Reconnect with arm switch still ON & high throttle -> MUST stay disarmed!
  gpState = {
    connected: true,
    index: 0,
    id: 'EdgeTX RadioMaster Pocket (Vendor: 1209 Product: 4f54)',
    mapping: '',
    axes: [0, 0, -0.5, 0, 1, -1, -1],
    buttons: [],
    timestamp: 3,
  };
  now = 40;
  res = hub.poll(now);
  assert.equal(res.controlFrame.armed, false);
  assert.equal(res.controlFrame.armBlockedReason, 'prearm_toggle');

  // Toggle OFF at high throttle, then ON -> blocked by throttle_high
  gpState.axes[4] = -1;
  gpState.timestamp = 4;
  now = 50;
  hub.poll(now);
  gpState.axes[4] = 1;
  gpState.timestamp = 5;
  now = 60;
  res = hub.poll(now);
  assert.equal(res.controlFrame.armed, false);
  assert.equal(res.controlFrame.armBlockedReason, 'throttle_high');

  // Toggle OFF, drop throttle to 0, toggle ON -> arms cleanly & clears failsafe!
  gpState.axes[4] = -1;
  gpState.axes[2] = -1;
  gpState.timestamp = 6;
  now = 70;
  hub.poll(now);
  gpState.axes[4] = 1;
  gpState.timestamp = 7;
  now = 80;
  res = hub.poll(now);
  assert.equal(res.controlFrame.armed, true);
  assert.equal(res.diagnostics.failsafe, false);
  assert.equal(res.controlFrame.armBlockedReason, null);

  unsub();
  hub.dispose();
});

// ---------------------------------------------------------------------------
// 8. Bonus coverage: Keyboard adapter, profile JSON persistence, WebSerial mock
// ---------------------------------------------------------------------------
test('Keyboard typing guard, virtual sticks, profile JSON roundtrip, and WebSerial CRSF stream/EOF', async () => {
  const keyTarget = createFakeEventTarget();
  let t = 0;
  const kb = createKeyboardAdapter({ target: keyTarget, nowMs: () => t });

  // Ignore typing inside <input>
  keyTarget.dispatch('keydown', { code: 'KeyW', key: 'w', target: { tagName: 'INPUT' } });
  t = 50;
  assert.equal(kb.poll(t).throttle, 0);

  // Hold W to raise throttle, release W, press X to zero instantly, R & C edge triggers
  keyTarget.dispatch('keydown', { code: 'KeyW', key: 'w', target: { tagName: 'BODY' } });
  t = 100; kb.poll(t);
  t = 150; kb.poll(t);
  assert.ok(kb.poll(200).throttle > 0);
  keyTarget.dispatch('keyup', { code: 'KeyW', key: 'w', target: { tagName: 'BODY' } });
  keyTarget.dispatch('keydown', { code: 'KeyX', key: 'x', target: { tagName: 'BODY' } });
  assert.equal(kb.poll(210).throttle, 0);
  keyTarget.dispatch('keydown', { code: 'KeyR', key: 'r', target: { tagName: 'BODY' } });
  keyTarget.dispatch('keydown', { code: 'KeyC', key: 'c', target: { tagName: 'BODY' } });
  assert.equal(kb.consumeResetTriggered(), true);
  assert.equal(kb.consumeResetTriggered(), false);
  assert.equal(kb.consumeCameraCycleTriggered(), true);
  assert.equal(kb.consumeCameraCycleTriggered(), false);

  // Virtual stick override (-1..1) maps left Y to [0, 1] throttle
  kb.setVirtualStick('left', 0.4, 0.0);
  kb.setVirtualStick('right', -0.5, 0.75);
  const vs = kb.poll(220);
  assert.equal(vs.throttle, 0.5);
  assert.equal(vs.yaw, 0.4);
  assert.equal(vs.roll, -0.5);
  assert.equal(vs.pitch, 0.75);

  // Pressing W / ArrowRight reclaims control from virtual sticks smoothly without resetting throttle
  keyTarget.dispatch('keydown', { code: 'KeyW', key: 'w', target: { tagName: 'BODY' } });
  const afterW = kb.poll(270);
  assert.ok(afterW.throttle > 0.5, 'Expected W to ramp up from virtual throttle 0.5');
  assert.equal(afterW.roll, -0.5, 'Expected right virtual stick to remain active until Arrow key pressed');
  keyTarget.dispatch('keyup', { code: 'KeyW', key: 'w', target: { tagName: 'BODY' } });

  keyTarget.dispatch('keydown', { code: 'ArrowRight', key: 'ArrowRight', target: { tagName: 'BODY' } });
  const afterArrow = kb.poll(320);
  assert.ok(afterArrow.roll > -0.5, 'Expected ArrowRight to reclaim right stick from virtual override');
  keyTarget.dispatch('keyup', { code: 'ArrowRight', key: 'ArrowRight', target: { tagName: 'BODY' } });

  // Pressing X after virtual throttle immediately cuts throttle to 0 and stays at 0
  kb.setVirtualStick('left', 0.0, 0.2);
  assert.equal(kb.poll(330).throttle, 0.6);
  keyTarget.dispatch('keydown', { code: 'KeyX', key: 'x', target: { tagName: 'BODY' } });
  assert.equal(kb.poll(340).throttle, 0);

  kb.clearVirtualSticks();
  kb.dispose();

  // Profile JSON export/import & invalid JSON error handling
  const storage = createMemoryStorage();
  const hub = createInputHub({ storage, nowMs: () => 0 });
  const exported = hub.exportProfileJson();
  hub.updateProfile({ axes: { roll: { deadzone: 0.03 } } });
  assert.equal(hub.getProfile().axes.roll.deadzone, 0.03);
  hub.importProfileJson(exported);
  assert.equal(hub.getProfile().axes.roll.deadzone, 0.008);
  assert.throws(() => hub.importProfileJson('{invalid'));
  hub.dispose();

  // WebSerial CRSF 420000 8N1 mock stream + EOF disconnect
  const serialTarget = createFakeEventTarget();
  let streamController = null;
  let openedOpts = null;
  const mockPort = {
    getInfo: () => ({ usbVendorId: 0x0483, usbProductId: 0x5740 }),
    readable: new ReadableStream({
      start(ctrl) { streamController = ctrl; },
    }),
    async open(opts) { openedOpts = opts; },
    async close() {},
  };
  const mockSerial = Object.assign(serialTarget, {
    async requestPort() { return mockPort; },
  });
  let serDisconnected = false;
  const serAdapter = createWebSerialAdapter({
    serial: mockSerial,
    nowMs: () => 100,
    onDisconnect: () => { serDisconnected = true; },
  });
  const conn = await serAdapter.connect({ protocol: 'crsf' });
  assert.equal(conn.ok, true);
  assert.equal(openedOpts.baudRate, 420000);
  assert.equal(openedOpts.dataBits, 8);
  assert.equal(openedOpts.stopBits, 1);
  assert.equal(openedOpts.parity, 'none');

  streamController.enqueue(encodeCrsfRcFrame(Array(16).fill(CRSF_TICKS_MAX)));
  streamController.enqueue(encodeCrsfLinkStatsFrame({ linkQuality: 87 }));
  await new Promise((r) => setTimeout(r, 20));
  const snap = serAdapter.poll(110);
  assert.equal(snap.connected, true);
  assert.equal(snap.rawAxes[0], 1);
  assert.equal(snap.linkQuality, 87);

  streamController.close();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(serDisconnected, true);
  assert.equal(serAdapter.poll(130).connected, false);
  serAdapter.dispose();
});
