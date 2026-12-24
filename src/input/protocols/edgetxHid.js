/**
 * EdgeTX Classic USB HID Joystick report decoder (VID 0x1209 / PID 0x4F54)
 * plus generic HID InputReport fallback decoder using HIDDevice.collections metadata.
 */

export const EDGETX_VID = 0x1209;
export const EDGETX_PID = 0x4f54;
export const EDGETX_BUTTON_COUNT = 24;
export const EDGETX_BUTTON_BYTES = 3;
export const EDGETX_AXIS_COUNT = 8;

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function toDataView(input) {
  if (input instanceof DataView) return input;
  if (input instanceof ArrayBuffer) return new DataView(input);
  if (ArrayBuffer.isView(input)) {
    return new DataView(input.buffer, input.byteOffset, input.byteLength);
  }
  const arr = Uint8Array.from(input);
  return new DataView(arr.buffer, arr.byteOffset, arr.byteLength);
}

function readButtons24(view, offset = 0) {
  const buttons = new Array(EDGETX_BUTTON_COUNT);
  for (let i = 0; i < EDGETX_BUTTON_COUNT; i++) {
    const byteIdx = offset + (i >> 3);
    const bitIdx = i & 7;
    buttons[i] = byteIdx < view.byteLength ? Boolean((view.getUint8(byteIdx) >> bitIdx) & 1) : false;
  }
  return buttons;
}

function unpack11BitAxes(view, offset, count = EDGETX_AXIS_COUNT) {
  const out = new Array(count);
  let bitPos = 0;
  for (let ax = 0; ax < count; ax++) {
    let val = 0;
    for (let bit = 0; bit < 11; bit++) {
      const byteIdx = offset + (bitPos >> 3);
      if (byteIdx < view.byteLength && ((view.getUint8(byteIdx) >> (bitPos & 7)) & 1)) {
        val |= 1 << bit;
      }
      bitPos++;
    }
    out[ax] = val;
  }
  return out;
}

function detect16BitFormat(signedValues, hint = 'auto') {
  if (hint && hint !== 'auto') return hint;
  for (let i = 0; i < signedValues.length; i++) {
    if (Math.abs(signedValues[i]) > 2048) return 'signed16';
  }
  for (let i = 0; i < signedValues.length; i++) {
    if (signedValues[i] < 0) return 'signed11';
  }
  return 'unsigned11';
}

function normalizeAxisValue(raw, format) {
  switch (format) {
    case 'signed11':
      return clamp(raw / 1024, -1, 1);
    case 'signed16':
      return clamp(raw / 32767, -1, 1);
    case 'unsigned16':
      return clamp((raw - 32768) / 32767, -1, 1);
    case 'unsigned11':
    default:
      // EdgeTX classic unsigned 11-bit: 0..2047 centered at 1024
      return raw >= 1024
        ? clamp((raw - 1024) / 1023, 0, 1)
        : clamp((raw - 1024) / 1024, -1, 0);
  }
}

/**
 * Decode an EdgeTX Classic Joystick USB HID input report.
 * Supports:
 * - 19 bytes: 3 bytes (24 buttons) + 8 x 16-bit LE analog axes
 * - 16 bytes: 8 x 16-bit LE analog axes (no button prefix)
 * - 14 bytes: 3 bytes (24 buttons) + 8 x 11-bit LE packed axes
 * - 11 bytes: 8 x 11-bit LE packed axes (no button prefix)
 *
 * @param {DataView|Uint8Array|ArrayBuffer|number[]} report
 * @param {{ format?: 'auto'|'unsigned11'|'signed11'|'signed16'|'unsigned16' }} [options]
 * @returns {{ axes: number[], rawAxes: number[], buttons: boolean[], layout: string, format: string }}
 */
export function decodeEdgeTxHidReport(report, options = {}) {
  const view = toDataView(report);
  const len = view.byteLength;
  const formatHint = options.format ?? 'auto';

  let buttons = new Array(EDGETX_BUTTON_COUNT).fill(false);
  let axisOffset = 0;
  let packed11 = false;
  let layout = 'unknown';

  if (len === 19) {
    buttons = readButtons24(view, 0);
    axisOffset = 3;
    layout = '19b_btn_u16';
  } else if (len === 16) {
    axisOffset = 0;
    layout = '16b_u16';
  } else if (len === 14) {
    buttons = readButtons24(view, 0);
    axisOffset = 3;
    packed11 = true;
    layout = '14b_btn_p11';
  } else if (len === 11) {
    axisOffset = 0;
    packed11 = true;
    layout = '11b_p11';
  } else if (len > 19) {
    // Handle reports that include extra trailing vendor bytes after the 19-byte standard payload
    buttons = readButtons24(view, 0);
    axisOffset = 3;
    layout = 'ext_btn_u16';
  } else if (len >= 12) {
    axisOffset = 0;
    layout = 'short_u16';
  } else {
    axisOffset = 0;
    packed11 = true;
    layout = 'short_p11';
  }

  let rawAxes;
  let format;

  if (packed11) {
    const count = Math.min(EDGETX_AXIS_COUNT, Math.floor(((len - axisOffset) * 8) / 11));
    rawAxes = unpack11BitAxes(view, axisOffset, Math.max(0, count));
    format = 'unsigned11';
  } else {
    const count = Math.min(EDGETX_AXIS_COUNT, Math.floor((len - axisOffset) / 2));
    const signedVals = new Array(Math.max(0, count));
    const unsignedVals = new Array(Math.max(0, count));
    for (let i = 0; i < count; i++) {
      signedVals[i] = view.getInt16(axisOffset + i * 2, true);
      unsignedVals[i] = view.getUint16(axisOffset + i * 2, true);
    }
    format = detect16BitFormat(signedVals, formatHint);
    rawAxes = format === 'unsigned11' || format === 'unsigned16' ? unsignedVals : signedVals;
  }

  const axes = rawAxes.map((v) => normalizeAxisValue(v, format));
  return { axes, rawAxes, buttons, layout, format };
}

/**
 * Encode an EdgeTX HID report for unit tests and diagnostics.
 * @param {{
 *   buttons?: boolean[],
 *   axes?: number[],
 *   isNormalized?: boolean,
 *   layout?: '19b'|'16b'|'14b'|'11b',
 *   format?: 'unsigned11'|'signed11'|'signed16'|'unsigned16',
 * }} [params]
 * @returns {Uint8Array}
 */
export function encodeEdgeTxHidReport(params = {}) {
  const layout = params.layout ?? '19b';
  const format = params.format ?? 'unsigned11';
  const buttons = params.buttons ?? [];
  const axesInput = params.axes ?? [];
  const isNormalized = Boolean(params.isNormalized);

  const hasButtons = layout === '19b' || layout === '14b';
  const packed11 = layout === '14b' || layout === '11b';
  const byteLen = layout === '19b' ? 19 : layout === '16b' ? 16 : layout === '14b' ? 14 : 11;

  const buf = new Uint8Array(byteLen);
  const view = new DataView(buf.buffer);
  let offset = 0;

  if (hasButtons) {
    for (let i = 0; i < EDGETX_BUTTON_COUNT; i++) {
      if (buttons[i]) {
        buf[i >> 3] |= 1 << (i & 7);
      }
    }
    offset = 3;
  }

  const rawValues = new Array(EDGETX_AXIS_COUNT).fill(0);
  for (let i = 0; i < EDGETX_AXIS_COUNT; i++) {
    const val = axesInput[i] ?? (isNormalized ? 0 : format === 'unsigned11' ? 1024 : format === 'unsigned16' ? 32768 : 0);
    if (isNormalized) {
      const n = clamp(val, -1, 1);
      if (packed11 || format === 'unsigned11') {
        rawValues[i] = clamp(Math.round(n >= 0 ? 1024 + n * 1023 : 1024 + n * 1024), 0, 2047);
      } else if (format === 'signed11') {
        rawValues[i] = clamp(Math.round(n * 1024), -1024, 1024);
      } else if (format === 'unsigned16') {
        rawValues[i] = clamp(Math.round(32768 + n * 32767), 0, 65535);
      } else {
        rawValues[i] = clamp(Math.round(n * 32767), -32767, 32767);
      }
    } else {
      rawValues[i] = Math.round(val);
    }
  }

  if (packed11) {
    let bitPos = 0;
    for (let ax = 0; ax < EDGETX_AXIS_COUNT; ax++) {
      const v = clamp(rawValues[ax], 0, 2047);
      for (let bit = 0; bit < 11; bit++) {
        if ((v >> bit) & 1) {
          buf[offset + (bitPos >> 3)] |= 1 << (bitPos & 7);
        }
        bitPos++;
      }
    }
  } else {
    for (let i = 0; i < EDGETX_AXIS_COUNT; i++) {
      if (format === 'unsigned11' || format === 'unsigned16') {
        view.setUint16(offset + i * 2, clamp(rawValues[i], 0, 65535), true);
      } else {
        view.setInt16(offset + i * 2, clamp(rawValues[i], -32768, 32767), true);
      }
    }
  }

  return buf;
}

function readBitsLE(view, bitOffset, bitCount, isSigned) {
  let value = 0;
  for (let bit = 0; bit < bitCount; bit++) {
    const absBit = bitOffset + bit;
    const byteIdx = absBit >> 3;
    if (byteIdx >= view.byteLength) break;
    if ((view.getUint8(byteIdx) >> (absBit & 7)) & 1) {
      value |= 1 << bit;
    }
  }
  if (isSigned && bitCount > 0 && bitCount < 32) {
    const signBit = 1 << (bitCount - 1);
    if (value & signBit) {
      value -= 1 << bitCount;
    }
  }
  return value;
}

function collectInputReports(collections, reportId, out = []) {
  if (!Array.isArray(collections)) return out;
  for (const col of collections) {
    if (Array.isArray(col?.inputReports)) {
      for (const rep of col.inputReports) {
        if ((rep?.reportId ?? 0) === reportId) {
          out.push(rep);
        }
      }
    }
    if (Array.isArray(col?.children)) {
      collectInputReports(col.children, reportId, out);
    }
  }
  return out;
}

/**
 * Generic fallback decoder using WebHID `HIDDevice.collections` metadata.
 * @param {DataView|Uint8Array|ArrayBuffer|number[]} report
 * @param {Array<object>} [collections]
 * @param {number} [reportId=0]
 * @returns {{ axes: number[], rawAxes: number[], buttons: boolean[], layout: string, format: string }}
 */
export function decodeGenericHidReport(report, collections, reportId = 0) {
  const view = toDataView(report);
  const matchingReports = collectInputReports(collections, reportId);

  if (matchingReports.length === 0) {
    // No collection descriptor available: fall back to byte layout heuristics
    if (view.byteLength === 19 || view.byteLength === 16 || view.byteLength === 14 || view.byteLength === 11) {
      return decodeEdgeTxHidReport(view);
    }
    const axes = [];
    for (let i = 0; i < Math.min(8, view.byteLength); i++) {
      axes.push(clamp((view.getUint8(i) - 128) / 127, -1, 1));
    }
    return { axes, rawAxes: axes.slice(), buttons: [], layout: 'generic_bytes', format: 'u8' };
  }

  const axes = [];
  const rawAxes = [];
  const buttons = [];
  let bitOffset = 0;

  for (const rep of matchingReports) {
    const items = rep.items ?? [];
    for (const item of items) {
      const size = item.reportSize ?? 0;
      const count = item.reportCount ?? 0;
      if (size <= 0 || count <= 0) continue;

      const isConstant = Boolean(item.isConstant);
      const logMin = item.logicalMinimum ?? 0;
      const logMax = item.logicalMaximum ?? (size === 1 ? 1 : (1 << size) - 1);
      const isSigned = logMin < 0;
      const usages = Array.isArray(item.usages) ? item.usages : [];
      const firstUsagePage = usages.length > 0 ? (usages[0] >>> 16) : 0;

      for (let i = 0; i < count; i++) {
        if (!isConstant) {
          const raw = readBitsLE(view, bitOffset, Math.min(size, 32), isSigned);
          if (size === 1 || firstUsagePage === 0x09) {
            buttons.push(raw !== 0);
          } else if (size >= 4) {
            const span = Math.max(1, logMax - logMin);
            const mid = (logMin + logMax) / 2;
            const norm = clamp((raw - mid) / (span / 2), -1, 1);
            rawAxes.push(raw);
            axes.push(norm);
          }
        }
        bitOffset += size;
      }
    }
  }

  return { axes, rawAxes, buttons, layout: 'generic_hid_descriptor', format: 'descriptor' };
}
