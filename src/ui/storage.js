// Safe localStorage persistence helper (never throws in restricted contexts or Node)

const STORAGE_PREFIX = 'apexline_fpv_v1_';

export const STORAGE_KEYS = {
  locale: 'locale',
  profile: 'profile',
  quadParams: 'quadParams',
  cameraConfig: 'cameraConfig',
  quality: 'quality',
  crashDamage: 'crashDamage',
  audio: 'audio',
  osd: 'osd',
  bestLapTimeSec: 'bestLapTimeSec',
};

function getSafeStorage() {
  try {
    if (typeof globalThis !== 'undefined' && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

export function loadItem(key, fallback = null) {
  const storage = getSafeStorage();
  if (!storage) return fallback;
  try {
    const raw = storage.getItem(STORAGE_PREFIX + key);
    if (raw === null || raw === undefined) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function saveItem(key, value) {
  const storage = getSafeStorage();
  if (!storage) return false;
  try {
    storage.setItem(STORAGE_PREFIX + key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function removeItem(key) {
  const storage = getSafeStorage();
  if (!storage) return false;
  try {
    storage.removeItem(STORAGE_PREFIX + key);
    return true;
  } catch {
    return false;
  }
}

export function loadAllPrefs() {
  return {
    locale: loadItem(STORAGE_KEYS.locale, 'zh-TW'),
    profile: loadItem(STORAGE_KEYS.profile, null),
    quadParams: loadItem(STORAGE_KEYS.quadParams, null),
    cameraConfig: loadItem(STORAGE_KEYS.cameraConfig, null),
    quality: loadItem(STORAGE_KEYS.quality, 'high'),
    crashDamage: Boolean(loadItem(STORAGE_KEYS.crashDamage, false)),
    audio: loadItem(STORAGE_KEYS.audio, { enabled: true, volume: 0.45 }),
    osd: loadItem(STORAGE_KEYS.osd, {
      opacity: 0.92,
      showHorizon: true,
      showSticks: true,
      virtualSticks: 'auto', // 'auto' | 'on' | 'off'
    }),
    bestLapTimeSec: loadItem(STORAGE_KEYS.bestLapTimeSec, null),
  };
}
