/**
 * SBUS 25-byte serial protocol parser and encoder.
 * Frame format: 0x0F header, 22 bytes (16 x 11-bit LE channels), byte 23 flags, footer (0x00 or SBUS2 x4).
 */

export const SBUS_HEADER = 0x0f;
export const SBUS_FOOTER_STANDARD = 0x00;
export const SBUS_FRAME_LENGTH = 25;
export const SBUS_CHANNEL_COUNT = 16;

export const SBUS_FLAG_CH17 = 0x01;
export const SBUS_FLAG_CH18 = 0x02;
export const SBUS_FLAG_FRAME_LOST = 0x04;
export const SBUS_FLAG_FAILSAFE = 0x08;

export const SBUS_TICKS_MIN = 172;
export const SBUS_TICKS_CENTER = 992;
export const SBUS_TICKS_MAX = 1811;

const MAX_BUFFER_BYTES = 1024;

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function toUint8View(chunk) {
  if (chunk instanceof Uint8Array) return chunk;
  if (ArrayBuffer.isView(chunk)) {
    return new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength);
  }
  if (chunk instanceof ArrayBuffer) return new Uint8Array(chunk);
  return Uint8Array.from(chunk);
}

/**
 * Validate standard SBUS (0x00) and SBUS2 slot (0x04/0x14/0x24/0x34) footer bytes.
 * @param {number} byte
 * @returns {boolean}
 */
export function isValidSbusFooter(byte) {
  const b = byte & 0xff;
  return b === SBUS_FOOTER_STANDARD || (b & 0x0f) === 0x04 && b <= 0x34;
}

/**
 * Normalize raw 11-bit SBUS ticks (default 172..1811, configurable e.g. 200..1800) into [-1, +1].
 * @param {number} ticks
 * @param {{ min?: number, center?: number, max?: number }} [range]
 * @returns {number}
 */
export function sbusTicksToNormalized(ticks, range = {}) {
  const min = range.min ?? SBUS_TICKS_MIN;
  const max = range.max ?? SBUS_TICKS_MAX;
  const center = range.center ?? (range.min !== undefined || range.max !== undefined ? (min + max) / 2 : SBUS_TICKS_CENTER);
  if (!Number.isFinite(ticks)) return 0;
  if (ticks >= center) {
    return clamp((ticks - center) / Math.max(1, max - center), 0, 1);
  }
  return clamp((ticks - center) / Math.max(1, center - min), -1, 0);
}

/**
 * Convert normalized [-1, +1] value into 11-bit SBUS ticks.
 * @param {number} value
 * @param {{ min?: number, center?: number, max?: number }} [range]
 * @returns {number}
 */
export function normalizedToSbusTicks(value, range = {}) {
  const min = range.min ?? SBUS_TICKS_MIN;
  const max = range.max ?? SBUS_TICKS_MAX;
  const center = range.center ?? (range.min !== undefined || range.max !== undefined ? (min + max) / 2 : SBUS_TICKS_CENTER);
  const v = clamp(Number.isFinite(value) ? value : 0, -1, 1);
  const ticks = v >= 0 ? center + v * (max - center) : center + v * (center - min);
  return clamp(Math.round(ticks), 0, 2047);
}

/**
 * Pack 16 11-bit channel ticks into 22 little-endian bytes.
 * @param {ArrayLike<number>} ticks
 * @returns {Uint8Array}
 */
export function packSbusChannels(ticks) {
  const out = new Uint8Array(22);
  let bitPos = 0;
  for (let ch = 0; ch < SBUS_CHANNEL_COUNT; ch++) {
    const val = clamp(Math.round(ticks[ch] ?? SBUS_TICKS_CENTER), 0, 0x07ff);
    for (let bit = 0; bit < 11; bit++) {
      if ((val >> bit) & 1) {
        out[bitPos >> 3] |= 1 << (bitPos & 7);
      }
      bitPos++;
    }
  }
  return out;
}

/**
 * Unpack 16 11-bit channel ticks from 22 little-endian bytes.
 * @param {Uint8Array|number[]} payload
 * @param {number} [offset=0]
 * @returns {number[]}
 */
export function unpackSbusChannels(payload, offset = 0) {
  const out = new Array(SBUS_CHANNEL_COUNT);
  let bitPos = 0;
  for (let ch = 0; ch < SBUS_CHANNEL_COUNT; ch++) {
    let val = 0;
    for (let bit = 0; bit < 11; bit++) {
      const byteIdx = offset + (bitPos >> 3);
      if ((payload[byteIdx] >> (bitPos & 7)) & 1) {
        val |= 1 << bit;
      }
      bitPos++;
    }
    out[ch] = val;
  }
  return out;
}

/**
 * Encode a 25-byte SBUS frame.
 * @param {ArrayLike<number>} channels - 16 raw ticks (0..2047) or normalized (-1..1) if isNormalized=true.
 * @param {{
 *   ch17?: boolean,
 *   ch18?: boolean,
 *   frameLost?: boolean,
 *   failsafe?: boolean,
 *   footer?: number,
 *   isNormalized?: boolean,
 *   min?: number,
 *   center?: number,
 *   max?: number,
 * }} [options]
 * @returns {Uint8Array}
 */
export function encodeSbusFrame(channels, options = {}) {
  const ticks = new Array(SBUS_CHANNEL_COUNT);
  for (let i = 0; i < SBUS_CHANNEL_COUNT; i++) {
    const raw = channels[i];
    if (options.isNormalized) {
      ticks[i] = normalizedToSbusTicks(raw ?? 0, options);
    } else {
      ticks[i] = clamp(Math.round(raw ?? SBUS_TICKS_CENTER), 0, 2047);
    }
  }
  let flags = 0;
  if (options.ch17) flags |= SBUS_FLAG_CH17;
  if (options.ch18) flags |= SBUS_FLAG_CH18;
  if (options.frameLost) flags |= SBUS_FLAG_FRAME_LOST;
  if (options.failsafe) flags |= SBUS_FLAG_FAILSAFE;

  const frame = new Uint8Array(SBUS_FRAME_LENGTH);
  frame[0] = SBUS_HEADER;
  frame.set(packSbusChannels(ticks), 1);
  frame[23] = flags;
  frame[24] = (options.footer ?? SBUS_FOOTER_STANDARD) & 0xff;
  return frame;
}

/**
 * Parse a complete 25-byte SBUS frame.
 * @param {Uint8Array|number[]} frame
 * @param {{ min?: number, center?: number, max?: number, allowAnyFooter?: boolean }} [options]
 * @returns {object|null}
 */
export function parseSbusFrame(frame, options = {}) {
  if (!frame || frame.length < SBUS_FRAME_LENGTH) return null;
  if ((frame[0] & 0xff) !== SBUS_HEADER) return null;
  const footer = frame[24] & 0xff;
  if (!options.allowAnyFooter && !isValidSbusFooter(footer)) return null;

  const rawChannels = unpackSbusChannels(frame, 1);
  const channels = rawChannels.map((t) => sbusTicksToNormalized(t, options));
  const flags = frame[23] & 0xff;

  return {
    rawChannels,
    channels,
    flags,
    footer,
    ch17: Boolean(flags & SBUS_FLAG_CH17),
    ch18: Boolean(flags & SBUS_FLAG_CH18),
    frameLost: Boolean(flags & SBUS_FLAG_FRAME_LOST),
    failsafe: Boolean(flags & SBUS_FLAG_FAILSAFE),
  };
}

/**
 * Create a streaming SBUS frame parser with header/footer synchronization.
 * @param {{
 *   onFrame?: (frame: object) => void,
 *   onError?: (err: { reason: string }) => void,
 *   min?: number,
 *   center?: number,
 *   max?: number,
 *   allowAnyFooter?: boolean,
 * }} [options]
 */
export function createSbusParser(options = {}) {
  let buffer = [];
  let framesOk = 0;
  let footerErrors = 0;
  let resyncBytes = 0;

  function drop(count) {
    if (count >= buffer.length) {
      buffer.length = 0;
    } else if (count > 0) {
      buffer.splice(0, count);
    }
  }

  return {
    push(chunk) {
      const bytes = toUint8View(chunk);
      for (let i = 0; i < bytes.length; i++) {
        buffer.push(bytes[i]);
      }
      if (buffer.length > MAX_BUFFER_BYTES) {
        const overflow = buffer.length - MAX_BUFFER_BYTES;
        drop(overflow);
        resyncBytes += overflow;
      }

      const parsed = [];
      while (buffer.length >= SBUS_FRAME_LENGTH) {
        if (buffer[0] !== SBUS_HEADER) {
          drop(1);
          resyncBytes++;
          continue;
        }

        const slice = buffer.slice(0, SBUS_FRAME_LENGTH);
        const frame = parseSbusFrame(slice, options);
        if (!frame) {
          footerErrors++;
          resyncBytes++;
          drop(1);
          options.onError?.({ reason: 'invalid_footer' });
          continue;
        }

        framesOk++;
        parsed.push(frame);
        options.onFrame?.(frame);
        drop(SBUS_FRAME_LENGTH);
      }

      return parsed;
    },

    reset() {
      buffer = [];
      framesOk = 0;
      footerErrors = 0;
      resyncBytes = 0;
    },

    getStats() {
      return { framesOk, footerErrors, resyncBytes, bufferedBytes: buffer.length };
    },
  };
}
