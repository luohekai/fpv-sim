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
  mapId: 'mapId',
  spawnId: 'spawnId',
  sessionMode: 'sessionMode',
  fontScale: 'fontScale',
  showBuildingLabels: 'showBuildingLabels',
};

export const MAP_IDS = ['fcu', 'aeropark'];
export const DEFAULT_MAP_ID = 'fcu';
export const DEFAULT_SPAWN_ID = 'track';

export const FONT_SCALES = ['standard', 'medium', 'large', 'xlarge'];
export const DEFAULT_FONT_SCALE = 'medium';

function normalizeMapId(id) {
  return MAP_IDS.includes(id) ? id : DEFAULT_MAP_ID;
}

export function normalizeFontScale(scale) {
  return FONT_SCALES.includes(scale) ? scale : DEFAULT_FONT_SCALE;
}

function getDefaultQuality() {
  try {
    if (
      typeof globalThis !== 'undefined' &&
      typeof globalThis.matchMedia === 'function' &&
      globalThis.matchMedia('(pointer: coarse)').matches
    ) {
      return 'medium';
    }
  } catch {
    // ignore media query errors in restricted environments
  }
  return 'high';
}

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
  const savedQuality = loadItem(STORAGE_KEYS.quality, null);
  const quality = savedQuality === 'low' || savedQuality === 'medium' || savedQuality === 'high'
    ? savedQuality
    : getDefaultQuality();

  return {
    locale: loadItem(STORAGE_KEYS.locale, 'zh-TW'),
    profile: loadItem(STORAGE_KEYS.profile, null),
    quadParams: loadItem(STORAGE_KEYS.quadParams, null),
    cameraConfig: loadItem(STORAGE_KEYS.cameraConfig, null),
    quality,
    crashDamage: Boolean(loadItem(STORAGE_KEYS.crashDamage, false)),
    audio: loadItem(STORAGE_KEYS.audio, { enabled: true, volume: 0.45 }),
    osd: loadItem(STORAGE_KEYS.osd, {
      opacity: 0.92,
      showHorizon: true,
      showSticks: true,
      virtualSticks: 'auto', // 'auto' | 'on' | 'off'
    }),
    bestLapTimeSec: loadItem(STORAGE_KEYS.bestLapTimeSec, null),
    mapId: normalizeMapId(loadItem(STORAGE_KEYS.mapId, DEFAULT_MAP_ID)),
    spawnId: (() => {
      const id = loadItem(STORAGE_KEYS.spawnId, DEFAULT_SPAWN_ID);
      return typeof id === 'string' && id ? id : DEFAULT_SPAWN_ID;
    })(),
    sessionMode: loadItem(STORAGE_KEYS.sessionMode, 'free') === 'trial' ? 'trial' : 'free',
    fontScale: normalizeFontScale(loadItem(STORAGE_KEYS.fontScale, DEFAULT_FONT_SCALE)),
    showBuildingLabels: loadItem(STORAGE_KEYS.showBuildingLabels, true) !== false,
  };
}
