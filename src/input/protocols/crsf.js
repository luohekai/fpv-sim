/**
 * CRSF (Crossfire / ExpressLRS) serial protocol parser and encoder.
 * Supports frame sync bytes 0xC8 (Flight Controller), 0xEE (TX), and 0xEA (Handset),
 * CRC8 DVB-S2 (polynomial 0xD5), RC_CHANNELS_PACKED (0x16), and LINK_STATISTICS (0x14).
 */

export const CRSF_SYNC_FLIGHT_CONTROLLER = 0xc8;
export const CRSF_SYNC_TRANSMITTER = 0xee;
export const CRSF_SYNC_HANDSET = 0xea;
export const CRSF_SYNC_BYTES = new Set([
  CRSF_SYNC_FLIGHT_CONTROLLER,
  CRSF_SYNC_TRANSMITTER,
  CRSF_SYNC_HANDSET,
]);

export const CRSF_TYPE_LINK_STATISTICS = 0x14;
export const CRSF_TYPE_RC_CHANNELS_PACKED = 0x16;

export const CRSF_CHANNEL_COUNT = 16;
export const CRSF_PACKED_RC_BYTES = 22;
export const CRSF_MIN_FRAME_LEN = 2;
export const CRSF_MAX_FRAME_LEN = 62;

export const CRSF_TICKS_MIN = 172;
export const CRSF_TICKS_CENTER = 992;
export const CRSF_TICKS_MAX = 1811;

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
 * Compute CRC8 DVB-S2 checksum (polynomial 0xD5, init 0x00).
 * @param {Uint8Array|number[]} bytes
 * @param {number} [offset=0]
 * @param {number} [length]
 * @returns {number}
 */
export function crc8DvbS2(bytes, offset = 0, length = bytes.length - offset) {
  let crc = 0;
  const end = offset + length;
  for (let i = offset; i < end; i++) {
    crc ^= bytes[i] & 0xff;
    for (let bit = 0; bit < 8; bit++) {
      if (crc & 0x80) {
        crc = ((crc << 1) ^ 0xd5) & 0xff;
      } else {
        crc = (crc << 1) & 0xff;
      }
    }
  }
  return crc;
}

/**
 * Normalize raw 11-bit CRSF ticks (172..1811) into [-1, +1].
 * @param {number} ticks
 * @param {{ min?: number, center?: number, max?: number }} [range]
 * @returns {number}
 */
export function crsfTicksToNormalized(ticks, range = {}) {
  const min = range.min ?? CRSF_TICKS_MIN;
  const max = range.max ?? CRSF_TICKS_MAX;
  const center = range.center ?? (range.min !== undefined || range.max !== undefined ? (min + max) / 2 : CRSF_TICKS_CENTER);
  if (!Number.isFinite(ticks)) return 0;
  if (ticks >= center) {
    return clamp((ticks - center) / Math.max(1, max - center), 0, 1);
  }
  return clamp((ticks - center) / Math.max(1, center - min), -1, 0);
}

/**
 * Convert a normalized value in [-1, +1] to 11-bit CRSF ticks (172..1811).
 * @param {number} value
 * @param {{ min?: number, center?: number, max?: number }} [range]
 * @returns {number}
 */
export function normalizedToCrsfTicks(value, range = {}) {
  const min = range.min ?? CRSF_TICKS_MIN;
  const max = range.max ?? CRSF_TICKS_MAX;
  const center = range.center ?? (range.min !== undefined || range.max !== undefined ? (min + max) / 2 : CRSF_TICKS_CENTER);
  const v = clamp(Number.isFinite(value) ? value : 0, -1, 1);
  const ticks = v >= 0 ? center + v * (max - center) : center + v * (center - min);
  return clamp(Math.round(ticks), 0, 2047);
}

/**
 * Pack 16 11-bit channel tick values into 22 little-endian bytes.
 * @param {ArrayLike<number>} channels
 * @returns {Uint8Array}
 */
export function packCrsfChannels(channels) {
  const out = new Uint8Array(CRSF_PACKED_RC_BYTES);
  let bitPos = 0;
  for (let ch = 0; ch < CRSF_CHANNEL_COUNT; ch++) {
    const val = clamp(Math.round(channels[ch] ?? CRSF_TICKS_CENTER), 0, 0x07ff);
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
 * Unpack 16 11-bit channel tick values from 22 little-endian bytes.
 * @param {Uint8Array|number[]} payload
 * @param {number} [offset=0]
 * @returns {number[]}
 */
export function unpackCrsfChannels(payload, offset = 0) {
  const out = new Array(CRSF_CHANNEL_COUNT);
  let bitPos = 0;
  for (let ch = 0; ch < CRSF_CHANNEL_COUNT; ch++) {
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

function toInt8(byte) {
  const b = byte & 0xff;
  return b > 127 ? b - 256 : b;
}

/**
 * Parse a 10-byte CRSF LINK_STATISTICS (0x14) payload.
 * @param {Uint8Array|number[]} payload
 * @param {number} [offset=0]
 */
export function parseCrsfLinkStatistics(payload, offset = 0) {
  const uplinkRssi1Neg = payload[offset] & 0xff;
  const uplinkRssi2Neg = payload[offset + 1] & 0xff;
  const linkQuality = clamp(payload[offset + 2] & 0xff, 0, 100);
  const uplinkSnrDb = toInt8(payload[offset + 3]);
  const activeAntenna = payload[offset + 4] & 0xff;
  const rfMode = payload[offset + 5] & 0xff;
  const uplinkTxPower = payload[offset + 6] & 0xff;
  const downlinkRssiNeg = payload[offset + 7] & 0xff;
  const downlinkLinkQuality = clamp(payload[offset + 8] & 0xff, 0, 100);
  const downlinkSnrDb = toInt8(payload[offset + 9]);

  return {
    type: CRSF_TYPE_LINK_STATISTICS,
    uplinkRssi1Dbm: -uplinkRssi1Neg,
    uplinkRssi2Dbm: -uplinkRssi2Neg,
    linkQuality,
    uplinkSnrDb,
    activeAntenna,
    rfMode,
    uplinkTxPower,
    downlinkRssiDbm: -downlinkRssiNeg,
    downlinkLinkQuality,
    downlinkSnrDb,
  };
}

/**
 * Encode a CRSF RC_CHANNELS_PACKED (0x16) frame.
 * @param {ArrayLike<number>} channels - 16 raw ticks (0..2047) or normalized (-1..1) if isNormalized=true.
 * @param {{ sync?: number, isNormalized?: boolean, min?: number, center?: number, max?: number }} [options]
 * @returns {Uint8Array}
 */
export function encodeCrsfRcFrame(channels, options = {}) {
  const sync = options.sync ?? CRSF_SYNC_FLIGHT_CONTROLLER;
  const ticks = new Array(CRSF_CHANNEL_COUNT);
  for (let i = 0; i < CRSF_CHANNEL_COUNT; i++) {
    const raw = channels[i];
    if (options.isNormalized) {
      ticks[i] = normalizedToCrsfTicks(raw ?? 0, options);
    } else {
      ticks[i] = clamp(Math.round(raw ?? CRSF_TICKS_CENTER), 0, 2047);
    }
  }
  const packed = packCrsfChannels(ticks);
  const frameLen = 1 + CRSF_PACKED_RC_BYTES + 1; // type + payload + crc = 24
  const frame = new Uint8Array(frameLen + 2); // 26 bytes total
  frame[0] = sync & 0xff;
  frame[1] = frameLen;
  frame[2] = CRSF_TYPE_RC_CHANNELS_PACKED;
  frame.set(packed, 3);
  frame[frame.length - 1] = crc8DvbS2(frame, 2, frameLen - 1);
  return frame;
}

/**
 * Encode a CRSF LINK_STATISTICS (0x14) frame.
 * @param {{
 *   uplinkRssi1Dbm?: number,
 *   uplinkRssi2Dbm?: number,
 *   linkQuality?: number,
 *   uplinkSnrDb?: number,
 *   activeAntenna?: number,
 *   rfMode?: number,
 *   uplinkTxPower?: number,
 *   downlinkRssiDbm?: number,
 *   downlinkLinkQuality?: number,
 *   downlinkSnrDb?: number,
 * }} stats
 * @param {{ sync?: number }} [options]
 * @returns {Uint8Array}
 */
export function encodeCrsfLinkStatsFrame(stats = {}, options = {}) {
  const sync = options.sync ?? CRSF_SYNC_FLIGHT_CONTROLLER;
  const frameLen = 1 + 10 + 1; // type + 10 payload + crc = 12
  const frame = new Uint8Array(frameLen + 2); // 14 bytes total
  frame[0] = sync & 0xff;
  frame[1] = frameLen;
  frame[2] = CRSF_TYPE_LINK_STATISTICS;
  frame[3] = clamp(Math.round(-(stats.uplinkRssi1Dbm ?? -60)), 0, 255);
  frame[4] = clamp(Math.round(-(stats.uplinkRssi2Dbm ?? -62)), 0, 255);
  frame[5] = clamp(Math.round(stats.linkQuality ?? 100), 0, 100);
  frame[6] = clamp(Math.round(stats.uplinkSnrDb ?? 8), -128, 127) & 0xff;
  frame[7] = (stats.activeAntenna ?? 0) & 0xff;
  frame[8] = (stats.rfMode ?? 2) & 0xff;
  frame[9] = (stats.uplinkTxPower ?? 1) & 0xff;
  frame[10] = clamp(Math.round(-(stats.downlinkRssiDbm ?? -65)), 0, 255);
  frame[11] = clamp(Math.round(stats.downlinkLinkQuality ?? 100), 0, 100);
  frame[12] = clamp(Math.round(stats.downlinkSnrDb ?? 7), -128, 127) & 0xff;
  frame[13] = crc8DvbS2(frame, 2, frameLen - 1);
  return frame;
}

/**
 * Create a streaming CRSF parser that handles partial reads, corrupted CRCs, and noise resync.
 * @param {{
 *   onRcChannels?: (frame: object) => void,
 *   onLinkStats?: (frame: object) => void,
 *   onError?: (err: { reason: string }) => void,
 *   syncBytes?: Iterable<number>,
 *   min?: number,
 *   center?: number,
 *   max?: number,
 * }} [options]
 */
export function createCrsfParser(options = {}) {
  const validSync = options.syncBytes ? new Set(options.syncBytes) : CRSF_SYNC_BYTES;
  const range = {
    min: options.min ?? CRSF_TICKS_MIN,
    center: options.center ?? CRSF_TICKS_CENTER,
    max: options.max ?? CRSF_TICKS_MAX,
  };

  let buffer = [];
  let framesOk = 0;
  let crcErrors = 0;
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
      while (buffer.length >= 2) {
        if (!validSync.has(buffer[0])) {
          drop(1);
          resyncBytes++;
          continue;
        }

        const frameLen = buffer[1];
        if (frameLen < CRSF_MIN_FRAME_LEN || frameLen > CRSF_MAX_FRAME_LEN) {
          drop(1);
          resyncBytes++;
          options.onError?.({ reason: 'invalid_length' });
          continue;
        }

        const totalLen = frameLen + 2;
        if (buffer.length < totalLen) {
          break;
        }

        const expectedCrc = crc8DvbS2(buffer, 2, frameLen - 1);
        const actualCrc = buffer[totalLen - 1];
        if (expectedCrc !== actualCrc) {
          crcErrors++;
          resyncBytes++;
          drop(1);
          options.onError?.({ reason: 'crc_mismatch' });
          continue;
        }

        const sync = buffer[0];
        const type = buffer[2];
        const payloadLen = frameLen - 2;
        framesOk++;

        if (type === CRSF_TYPE_RC_CHANNELS_PACKED && payloadLen === CRSF_PACKED_RC_BYTES) {
          const rawChannels = unpackCrsfChannels(buffer, 3);
          const channels = rawChannels.map((t) => crsfTicksToNormalized(t, range));
          const frame = { type, sync, rawChannels, channels };
          parsed.push(frame);
          options.onRcChannels?.(frame);
        } else if (type === CRSF_TYPE_LINK_STATISTICS && payloadLen >= 10) {
          const stats = parseCrsfLinkStatistics(buffer, 3);
          const frame = { ...stats, sync };
          parsed.push(frame);
          options.onLinkStats?.(frame);
        }

        drop(totalLen);
      }

      return parsed;
    },

    reset() {
      buffer = [];
      framesOk = 0;
      crcErrors = 0;
      resyncBytes = 0;
    },

    getStats() {
      return { framesOk, crcErrors, resyncBytes, bufferedBytes: buffer.length };
    },
  };
}
