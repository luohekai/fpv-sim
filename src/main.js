// ApexLine FPV — Main Application Orchestrator

import {
  DEFAULT_QUAD_PARAMS,
  FEEL_PRESETS,
  createQuadSimulator,
} from './physics/index.js';
import { createInputHub } from './input/inputHub.js';
import { createWorld } from './world/sceneManager.js';
import { createFpvAudio } from './world/audioSynth.js';
import { t, getLocale, setLocale, toggleLocale, applyTranslations } from './i18n/i18n.js';
import {
  STORAGE_KEYS,
  MAP_IDS,
  DEFAULT_MAP_ID,
  DEFAULT_SPAWN_ID,
  FONT_SCALES,
  DEFAULT_FONT_SCALE,
  normalizeFontScale,
  loadAllPrefs,
  saveItem,
  removeItem,
} from './ui/storage.js';
import { createConnectionModal } from './ui/connectionModal.js';
import { createCalibrationWizard } from './ui/calibrationWizard.js';
import { createRatesStudio } from './ui/ratesCanvas.js';
import { createSettingsPanel } from './ui/settingsPanel.js';
import { createOsdRenderer } from './ui/osdRenderer.js';

const CAMERA_MODES = ['fpv', 'chase', 'los', 'roam'];
const FLIGHT_MODES = ['acro', 'angle', 'horizon'];

// Fallback FCU spawn metadata (used only if the world module doesn't expose getSpawnPoints yet)
const FALLBACK_FCU_SPAWNS = [
  { id: 'track', zh: '綜合運動場', en: 'Track & Field' },
  { id: 'maingate', zh: '正門・榕榕大道', en: 'Main Gate · Banyan Blvd' },
  { id: 'fountain', zh: '噴水池・人言廣場', en: 'Fountain · Ren-Yan Plaza' },
  { id: 'virtuosi', zh: '水湳・共善樓', en: 'Shuinan · Virtuosi Hall' },
  { id: 'aero', zh: '科航館・圖書館', en: 'Aero Bldg · Library Plaza' },
  { id: 'gym', zh: '體育館・學思園', en: 'Sports Center · Xuesi Garden' },
];

const LANDMARK_POLL_MS = 250;

function cloneJson(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function mergeDeep(base, patch) {
  if (!patch || typeof patch !== 'object') return base;
  const out = Array.isArray(base) ? base.slice() : { ...base };
  for (const key of Object.keys(patch)) {
    const val = patch[key];
    if (val === undefined) continue;
    if (
      val !== null &&
      typeof val === 'object' &&
      !Array.isArray(val) &&
      out[key] !== null &&
      typeof out[key] === 'object' &&
      !Array.isArray(out[key])
    ) {
      out[key] = mergeDeep(out[key], val);
    } else {
      out[key] = val;
    }
  }
  return out;
}

function bootstrap() {
  const prefs = loadAllPrefs();
  setLocale(prefs.locale || 'zh-TW');

  let fontScale = normalizeFontScale(prefs.fontScale || DEFAULT_FONT_SCALE);
  let labelsVisible = prefs.showBuildingLabels !== false;
  document.documentElement.dataset.fontScale = fontScale;

  const appRoot = document.getElementById('app-root');
  const viewportStage = document.getElementById('viewport-stage');
  const webglFallback = document.getElementById('webgl-fallback');
  const hangarOverlay = document.getElementById('hangar-overlay');
  const hudActionBar = document.getElementById('hud-action-bar');
  const pauseOverlay = document.getElementById('pause-overlay');
  const failsafeOverlay = document.getElementById('failsafe-overlay');
  const toastContainer = document.getElementById('toast-container');
  const modelLoadingPill = document.getElementById('model-loading-pill');
  const modelLoadingText = document.getElementById('model-loading-text');

  // Toast feedback
  function showToast(message, tone = 'ok') {
    if (!toastContainer) return;
    const el = document.createElement('div');
    el.className = `toast toast--${tone}`;
    el.textContent = message;
    toastContainer.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 180ms ease';
      setTimeout(() => el.remove(), 220);
    }, 2600);
  }

  // Runtime state
  let view = 'hangar'; // 'hangar' | 'flight'
  let mapId = MAP_IDS.includes(prefs.mapId) ? prefs.mapId : DEFAULT_MAP_ID; // 'fcu' | 'aeropark'
  let spawnId = prefs.spawnId || DEFAULT_SPAWN_ID;
  // Time trial only exists on AeroPark; FCU campus is free flight only
  let sessionMode = mapId === 'aeropark' && prefs.sessionMode === 'trial' ? 'trial' : 'free'; // 'free' | 'trial'
  let lastLandmarkPollMs = 0;
  let currentLandmark = null;
  let paused = false;
  let failsafeActive = false;
  let crashDamage = Boolean(prefs.crashDamage);
  let bestLapTimeSec = typeof prefs.bestLapTimeSec === 'number' && prefs.bestLapTimeSec > 0
    ? prefs.bestLapTimeSec
    : null;
  let activePresetKey = 'freestyle';
  let wasCrashed = false;
  let lastFrameMs = performance.now();
  let lastDiag = null;
  let rafId = null;

  // Free-roam camera explorer state
  let roamSpeed = 1.0;
  const roamKeys = new Set();
  const roamDrag = { active: false, pointerId: null, lastX: 0, lastY: 0 };

  function updateModelLoadingUi(loadState) {
    if (!modelLoadingPill) return;
    const show = mapId === 'fcu' && Boolean(loadState?.loading);
    modelLoadingPill.hidden = !show;
    if (show && modelLoadingText) {
      const pct = typeof loadState.progress === 'number' && loadState.progress > 0 && loadState.progress < 1
        ? ` ${Math.round(loadState.progress * 100)}%`
        : '';
      modelLoadingText.textContent = `${t('loadingCampusModel')}${pct}`;
    }
  }

  // Saved quad params merged over defaults
  const initialQuadParams = prefs.quadParams
    ? mergeDeep(cloneJson(DEFAULT_QUAD_PARAMS), prefs.quadParams)
    : cloneJson(DEFAULT_QUAD_PARAMS);

  const initialCameraConfig = {
    fovDeg: prefs.cameraConfig?.fovDeg ?? 112,
    tiltDeg: prefs.cameraConfig?.tiltDeg ?? 28,
    dynamicFov: prefs.cameraConfig?.dynamicFov !== false,
  };

  // Initialize core subsystems
  const world = createWorld({
    container: viewportStage,
    quality: prefs.quality || 'high',
    mapId,
    spawnId,
    labelsVisible,
    onLoadStateChange: updateModelLoadingUi,
  });
  world.setCameraConfig(initialCameraConfig);
  if (typeof world.setLabelsVisible === 'function') {
    world.setLabelsVisible(labelsVisible);
  }
  if (typeof world.getMap === 'function') {
    const actual = world.getMap();
    if (MAP_IDS.includes(actual) && actual !== mapId) {
      if (typeof world.setMap === 'function') world.setMap(mapId, mapId === 'fcu' ? spawnId : undefined);
    }
  }
  if (mapId === 'fcu' && typeof world.setSpawnPoint === 'function') {
    const known = getFcuSpawnPoints().some((sp) => sp.id === spawnId);
    if (!known) spawnId = getFcuSpawnPoints()[0]?.id || DEFAULT_SPAWN_ID;
    try { world.setSpawnPoint(spawnId); } catch { /* unknown spawn id */ }
  }

  function getFcuSpawnPoints() {
    if (typeof world?.getSpawnPoints === 'function' && mapId === 'fcu') {
      try {
        const pts = world.getSpawnPoints();
        if (Array.isArray(pts) && pts.length) return pts;
      } catch { /* fall through to static list */ }
    }
    return FALLBACK_FCU_SPAWNS;
  }

  if (!world.webglSupported) {
    webglFallback.hidden = false;
    showToast(t('toastWebGLUnavailable'), 'warn');
  }

  const audio = createFpvAudio();
  audio.setEnabled(prefs.audio?.enabled !== false);
  audio.setVolume(typeof prefs.audio?.volume === 'number' ? prefs.audio.volume : 0.45);

  const hub = createInputHub({
    profile: prefs.profile || undefined,
  });

  const sim = createQuadSimulator(initialQuadParams);
  const spawn = world.getSpawnPose();
  sim.reset(spawn);

  let collisionResolver = world.getCollisionResolver({ crashDamage });
  let prevPos = sim.getState().position.slice();

  // Detect preset key for hangar summary
  function detectPresetName(p) {
    for (const [key, preset] of Object.entries(FEEL_PRESETS)) {
      if (
        Math.abs((p.dampingFeel ?? 0) - preset.dampingFeel) < 0.001 &&
        p.rates?.roll?.maxRate === preset.rates?.roll?.maxRate
      ) {
        return key;
      }
    }
    return 'custom';
  }
  activePresetKey = detectPresetName(initialQuadParams);

  function formatPresetLabel(key) {
    if (key === 'freestyle') return t('presetFreestyle');
    if (key === 'cinematic') return t('presetCinematic');
    if (key === 'racing') return t('presetRacing');
    if (key === 'beginner') return t('presetBeginner');
    return 'Custom';
  }

  function updateCapabilityBadges() {
    const caps = hub.getCapabilities();
    const setCap = (id, ok) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.className = `chip ${ok ? 'chip-ok' : 'chip-off'}`;
    };
    setCap('cap-badge-gamepad', caps.gamepad);
    setCap('cap-badge-webhid', caps.webhid);
    setCap('cap-badge-webserial', caps.webserial);
  }

  function updateLangToggleUi() {
    const loc = getLocale();
    document.getElementById('lang-label-zh').classList.toggle('lang-active', loc === 'zh-TW');
    document.getElementById('lang-label-en').classList.toggle('lang-active', loc === 'en');
  }

  function fontScaleLabelText(scale) {
    if (scale === 'standard') return t('fontScaleStandard');
    if (scale === 'large') return t('fontScaleLarge');
    if (scale === 'xlarge') return t('fontScaleXlarge');
    return t('fontScaleMedium');
  }

  function updateFontScaleUi() {
    const lbl = document.getElementById('font-scale-label');
    if (lbl) lbl.textContent = fontScaleLabelText(fontScale);
    const btn = document.getElementById('btn-font-scale');
    if (btn) btn.title = `${t('toastFontScale')}: ${fontScaleLabelText(fontScale)}`;
  }

  function applyFontScale(nextScale, { announce = false } = {}) {
    fontScale = normalizeFontScale(nextScale);
    document.documentElement.dataset.fontScale = fontScale;
    saveItem(STORAGE_KEYS.fontScale, fontScale);
    updateFontScaleUi();
    settingsPanel?.setFontScale?.(fontScale);
    requestAnimationFrame(() => world.resize());
    if (announce) showToast(`${t('toastFontScale')}: ${fontScaleLabelText(fontScale)}`, 'ok');
  }

  function updateBestLapUi() {
    const el = document.getElementById('hangar-best-lap');
    if (!el) return;
    el.textContent = bestLapTimeSec && bestLapTimeSec > 0
      ? `${bestLapTimeSec.toFixed(2)} s`
      : t('noRecord');
  }

  function updateHangarMeta(diagnostics) {
    const dot = document.getElementById('controller-pill-dot');
    const pillText = document.getElementById('controller-pill-text');
    const specCtrl = document.getElementById('hangar-spec-controller');
    const specPreset = document.getElementById('hangar-spec-preset');

    const src = diagnostics?.source || 'keyboard';
    const isHw = src !== 'keyboard' && diagnostics?.connected;
    const label = isHw
      ? (diagnostics.deviceName || src.toUpperCase())
      : t('ctrlDisconnected');

    if (dot) {
      dot.className = 'status-dot ' + (diagnostics?.failsafe ? 'status-dot--err' : isHw ? 'status-dot--ok' : 'status-dot--amber');
    }
    if (pillText) pillText.textContent = label;
    if (specCtrl) specCtrl.textContent = label;
    if (specPreset) specPreset.textContent = formatPresetLabel(activePresetKey);
  }

  // UI Modules
  const osd = createOsdRenderer({
    osdRoot: document.getElementById('osd-root'),
    virtualGimbalsRoot: document.getElementById('virtual-gimbals-root'),
    hub,
    initialOsd: prefs.osd,
  });

  const connectionModal = createConnectionModal({
    root: document.getElementById('modal-connect-root'),
    hub,
    onNotify: showToast,
    onOpenCalibration: () => calibrationWizard.open(),
    onClose: () => {},
  });

  const calibrationWizard = createCalibrationWizard({
    root: document.getElementById('modal-calibrate-root'),
    hub,
    onNotify: showToast,
    onProfileSaved: (profile) => {
      saveItem(STORAGE_KEYS.profile, profile);
    },
    onClose: () => {},
  });

  const ratesStudio = createRatesStudio({
    root: document.getElementById('modal-rates-root'),
    initialParams: initialQuadParams,
    initialCameraConfig,
    initialFlightMode: 'acro',
    onParamsChange: (nextParams) => {
      sim.setParams(nextParams);
      saveItem(STORAGE_KEYS.quadParams, nextParams);
      activePresetKey = ratesStudio.getActivePresetKey();
      updateHangarMeta(lastDiag);
    },
    onPresetChange: (presetKey, nextParams) => {
      activePresetKey = presetKey;
      sim.applyPreset(presetKey);
      sim.setParams(nextParams);
      saveItem(STORAGE_KEYS.quadParams, nextParams);
      updateHangarMeta(lastDiag);
    },
    onCameraConfigChange: (nextCamCfg) => {
      world.setCameraConfig(nextCamCfg);
      saveItem(STORAGE_KEYS.cameraConfig, nextCamCfg);
    },
    onFlightModeChange: (mode) => {
      hub.setFlightMode(mode);
      document.getElementById('hud-mode-label').textContent = mode.toUpperCase();
    },
    onNotify: showToast,
    onClose: () => {},
  });

  const settingsPanel = createSettingsPanel({
    root: document.getElementById('drawer-settings-root'),
    initialSettings: {
      fontScale,
      labelsVisible,
      quality: prefs.quality || 'high',
      crashDamage,
      audio: prefs.audio,
      osd: prefs.osd,
    },
    onFontScaleChange: (scale) => {
      applyFontScale(scale, { announce: true });
    },
    onLabelsVisibleChange: (visible) => {
      labelsVisible = Boolean(visible);
      saveItem(STORAGE_KEYS.showBuildingLabels, labelsVisible);
      if (typeof world.setLabelsVisible === 'function') {
        world.setLabelsVisible(labelsVisible);
      }
      showToast(labelsVisible ? t('toastLabelsOn') : t('toastLabelsOff'), 'ok');
    },
    onQualityChange: (q) => {
      world.setQuality(q);
      saveItem(STORAGE_KEYS.quality, q);
    },
    onCrashDamageChange: (enabled) => {
      crashDamage = Boolean(enabled);
      collisionResolver = world.getCollisionResolver({ crashDamage });
      saveItem(STORAGE_KEYS.crashDamage, crashDamage);
    },
    onAudioChange: (audioCfg) => {
      audio.setEnabled(audioCfg.enabled);
      audio.setVolume(audioCfg.volume);
      saveItem(STORAGE_KEYS.audio, audioCfg);
    },
    onOsdChange: (osdCfg) => {
      osd.setConfig(osdCfg);
      saveItem(STORAGE_KEYS.osd, osdCfg);
    },
    onResetBestLap: () => {
      bestLapTimeSec = null;
      removeItem(STORAGE_KEYS.bestLapTimeSec);
      updateBestLapUi();
    },
    onNotify: showToast,
    onClose: () => {},
  });

  // View & Pause Helpers
  function anyModalOpen() {
    return (
      connectionModal.isOpen() ||
      calibrationWizard.isOpen() ||
      ratesStudio.isOpen() ||
      settingsPanel.isOpen()
    );
  }

  function closeTopModal() {
    if (settingsPanel.isOpen()) { settingsPanel.close(); return true; }
    if (ratesStudio.isOpen()) { ratesStudio.close(); return true; }
    if (calibrationWizard.isOpen()) { calibrationWizard.close(); return true; }
    if (connectionModal.isOpen()) { connectionModal.close(); return true; }
    return false;
  }

  function resetQuad({ announce = false } = {}) {
    const pose = world.getSpawnPose();
    sim.reset(pose);
    hub.disarm();
    osd.resetVirtualSticks();
    prevPos = sim.getState().position.slice();
    wasCrashed = false;
    if (sessionMode === 'trial') {
      world.startTimeTrial({ totalLaps: 3 });
    }
    if (announce) showToast(t('toastResetDone'), 'ok');
  }

  // Map & spawn selection (hangar + pause menu)
  function spawnLabel(sp) {
    if (!sp) return '';
    return getLocale() === 'en' ? (sp.en || sp.zh || sp.id) : (sp.zh || sp.en || sp.id);
  }

  function spawnAltLabel(sp) {
    if (!sp) return '';
    return getLocale() === 'en' ? (sp.zh || '') : (sp.en || '');
  }

  function renderSpawnPills(container) {
    if (!container) return;
    container.textContent = '';
    if (mapId !== 'fcu') return;
    for (const sp of getFcuSpawnPoints()) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'spawn-pill';
      btn.dataset.spawnId = sp.id;
      btn.setAttribute('role', 'radio');
      const active = sp.id === spawnId;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-checked', active ? 'true' : 'false');
      const alt = spawnAltLabel(sp);
      if (alt) btn.title = alt;
      const dot = document.createElement('span');
      dot.className = 'spawn-pill-dot';
      dot.setAttribute('aria-hidden', 'true');
      const label = document.createElement('span');
      label.textContent = spawnLabel(sp);
      btn.append(dot, label);
      container.appendChild(btn);
    }
  }

  function syncMapUi() {
    const isFcu = mapId === 'fcu';
    for (const id of ['btn-map-fcu', 'btn-map-aeropark', 'btn-pause-map-fcu', 'btn-pause-map-aeropark']) {
      const el = document.getElementById(id);
      if (!el) continue;
      const active = el.dataset.mapId === mapId;
      el.classList.toggle('is-active', active);
      el.setAttribute('aria-checked', active ? 'true' : 'false');
    }
    const spawnBlock = document.getElementById('hangar-spawn-block');
    const sessionBlock = document.getElementById('hangar-session-block');
    if (spawnBlock) spawnBlock.hidden = !isFcu;
    if (sessionBlock) sessionBlock.hidden = isFcu;
    const pausePills = document.getElementById('pause-spawn-pills');
    if (pausePills) pausePills.hidden = !isFcu;
    const attrEl = document.getElementById('fcu-attribution');
    if (attrEl) attrEl.hidden = !isFcu;
    updateModelLoadingUi(typeof world.getLoadingState === 'function' ? world.getLoadingState() : null);
    renderSpawnPills(document.getElementById('hangar-spawn-pills'));
    renderSpawnPills(pausePills);
    document.getElementById('btn-mode-free')?.classList.toggle('is-active', sessionMode === 'free');
    document.getElementById('btn-mode-trial')?.classList.toggle('is-active', sessionMode === 'trial');
    appRoot.setAttribute('data-map', mapId);
  }

  function setSessionMode(next) {
    sessionMode = next === 'trial' ? 'trial' : 'free';
    // Time trial is AeroPark-only: choosing it forces the AeroPark map
    if (sessionMode === 'trial' && mapId !== 'aeropark') {
      applyMap('aeropark');
    }
    saveItem(STORAGE_KEYS.sessionMode, sessionMode);
    syncMapUi();
  }

  function applyMap(nextMap, { announce = false } = {}) {
    if (!MAP_IDS.includes(nextMap)) return;
    const changed = nextMap !== mapId;
    mapId = nextMap;
    if (mapId === 'fcu') {
      sessionMode = 'free';
      world.stopTimeTrial?.();
    }
    if (typeof world.setMap === 'function') {
      try {
        world.setMap(mapId, mapId === 'fcu' ? spawnId : undefined);
      } catch (err) {
        console.warn('[map] setMap failed', err);
      }
    }
    if (mapId === 'fcu') {
      const pts = getFcuSpawnPoints();
      if (!pts.some((sp) => sp.id === spawnId)) spawnId = pts[0]?.id || DEFAULT_SPAWN_ID;
      if (typeof world.setSpawnPoint === 'function') {
        try { world.setSpawnPoint(spawnId); } catch { /* ignore unknown id */ }
      }
    }
    // Map-specific collision geometry
    collisionResolver = world.getCollisionResolver({ crashDamage });
    currentLandmark = null;
    lastLandmarkPollMs = 0;
    saveItem(STORAGE_KEYS.mapId, mapId);
    saveItem(STORAGE_KEYS.spawnId, spawnId);
    saveItem(STORAGE_KEYS.sessionMode, sessionMode);
    if (changed) {
      if (view === 'flight') {
        if (sessionMode === 'trial') world.startTimeTrial({ totalLaps: 3 });
        else world.stopTimeTrial();
      }
      resetQuad({ announce: false });
      if (announce) {
        showToast(`${t('toastMapSwitched')}: ${mapId === 'fcu' ? t('mapFcu') : t('mapAeropark')}`, 'ok');
      }
    }
    syncMapUi();
  }

  function selectSpawn(nextSpawnId, { announce = false } = {}) {
    if (mapId !== 'fcu') return;
    const sp = getFcuSpawnPoints().find((p) => p.id === nextSpawnId);
    if (!sp) return;
    spawnId = sp.id;
    if (typeof world.setSpawnPoint === 'function') {
      try { world.setSpawnPoint(spawnId); } catch { /* ignore */ }
    }
    saveItem(STORAGE_KEYS.spawnId, spawnId);
    resetQuad({ announce: false });
    currentLandmark = null;
    lastLandmarkPollMs = 0;
    if (announce) showToast(`${t('toastSpawnSet')}: ${spawnLabel(sp)}`, 'ok');
    syncMapUi();
  }

  function pollLandmark(nowMs, position) {
    if (mapId !== 'fcu' || typeof world.getNearestLandmark !== 'function') {
      currentLandmark = null;
      return null;
    }
    if (lastLandmarkPollMs === 0 || nowMs - lastLandmarkPollMs >= LANDMARK_POLL_MS) {
      lastLandmarkPollMs = nowMs;
      try {
        const lm = world.getNearestLandmark(position);
        currentLandmark = lm && Number.isFinite(lm.distM) ? lm : null;
      } catch {
        currentLandmark = null;
      }
    }
    return currentLandmark;
  }

  function clearRoamInputs() {
    roamKeys.clear();
    roamDrag.active = false;
    roamDrag.pointerId = null;
  }

  function exitRoamToFpv(toastMsg = null) {
    if (world.getCameraMode() !== 'roam') return false;
    clearRoamInputs();
    world.setCameraMode('fpv');
    if (lastDiag?.source === 'keyboard') {
      hub.setVirtualStick('left', 0, -1);
      osd.resetVirtualSticks();
    }
    hub.disarm();
    if (toastMsg) showToast(toastMsg, 'ok');
    return true;
  }

  function cycleCamera() {
    const cur = world.getCameraMode();
    const next = CAMERA_MODES[(CAMERA_MODES.indexOf(cur) + 1) % CAMERA_MODES.length];
    if (cur === 'roam' && next !== 'roam') {
      clearRoamInputs();
      if (lastDiag?.source === 'keyboard') {
        hub.setVirtualStick('left', 0, -1);
        osd.resetVirtualSticks();
      }
    }
    world.setCameraMode(next);
    if (next === 'roam') {
      clearRoamInputs();
      osd.setRoamHint?.(roamSpeed);
      showToast(t('toastRoamHint'), 'ok');
    } else {
      showToast(`${t('toastCameraSwitched')}: ${next.toUpperCase()}`, 'ok');
    }
  }

  function cycleFlightMode() {
    const frame = hub.poll(performance.now()).controlFrame;
    const cur = frame.flightMode || 'acro';
    const next = FLIGHT_MODES[(FLIGHT_MODES.indexOf(cur) + 1) % FLIGHT_MODES.length];
    hub.setFlightMode(next);
    ratesStudio.setFlightMode(next);
    document.getElementById('hud-mode-label').textContent = next.toUpperCase();
    showToast(`${t('toastModeSwitched')}: ${next.toUpperCase()}`, 'ok');
  }

  function enterFlight() {
    audio.unlock();
    if (sessionMode === 'trial' && mapId !== 'aeropark') applyMap('aeropark');
    view = 'flight';
    paused = false;
    failsafeActive = false;
    clearRoamInputs();
    appRoot.setAttribute('data-view', 'flight');
    hangarOverlay.hidden = true;
    pauseOverlay.hidden = true;
    failsafeOverlay.hidden = true;
    hudActionBar.hidden = false;
    osd.setVisible(true);

    if (sessionMode === 'trial') {
      world.startTimeTrial({ totalLaps: 3 });
    } else {
      world.stopTimeTrial();
    }
    resetQuad({ announce: false });
  }

  function returnToHangar() {
    view = 'hangar';
    paused = false;
    failsafeActive = false;
    clearRoamInputs();
    hub.disarm();
    appRoot.setAttribute('data-view', 'hangar');
    hangarOverlay.hidden = false;
    pauseOverlay.hidden = true;
    failsafeOverlay.hidden = true;
    hudActionBar.hidden = true;
    osd.setVisible(false);
    world.stopTimeTrial();
    resetQuad({ announce: false });
  }

  function setPaused(next) {
    if (view !== 'flight' || failsafeActive) return;
    paused = Boolean(next);
    if (paused) clearRoamInputs();
    pauseOverlay.hidden = !paused;
  }

  function showFailsafe() {
    hub.disarm();
    failsafeActive = true;
    if (view === 'flight') {
      paused = true;
      pauseOverlay.hidden = true;
    }
    failsafeOverlay.hidden = false;
  }

  // Unlock audio on first user gesture
  const unlockOnce = () => {
    audio.unlock();
    window.removeEventListener('pointerdown', unlockOnce);
    window.removeEventListener('keydown', unlockOnce);
  };
  window.addEventListener('pointerdown', unlockOnce, { passive: true });
  window.addEventListener('keydown', unlockOnce, { passive: true });

  // Hub events
  hub.on('devicechange', (info) => {
    updateCapabilityBadges();
    if (info) {
      updateHangarMeta({ source: info.source, deviceName: info.deviceName, connected: info.connected });
    }
  });

  hub.on('disconnect', () => {
    showToast(t('toastDisconnected'), 'err');
    if (view === 'flight') {
      showFailsafe();
    }
  });

  // Top bar & Hangar bindings
  document.getElementById('btn-lang-toggle').addEventListener('click', () => {
    const next = toggleLocale();
    saveItem(STORAGE_KEYS.locale, next);
    updateLangToggleUi();
    updateFontScaleUi();
    connectionModal.refreshLocale();
    calibrationWizard.refreshLocale();
    ratesStudio.refreshLocale();
    settingsPanel.refreshLocale();
    osd.refreshLocale();
    syncMapUi();
    updateHangarMeta(lastDiag);
    updateBestLapUi();
  });

  document.getElementById('btn-font-scale')?.addEventListener('click', () => {
    const next = FONT_SCALES[(FONT_SCALES.indexOf(fontScale) + 1) % FONT_SCALES.length];
    applyFontScale(next, { announce: true });
  });

  document.getElementById('btn-controller-pill').addEventListener('click', () => connectionModal.open());
  document.getElementById('btn-open-connect').addEventListener('click', () => connectionModal.open());
  document.getElementById('btn-open-calibrate').addEventListener('click', () => calibrationWizard.open());
  document.getElementById('btn-open-rates').addEventListener('click', () => ratesStudio.open());
  document.getElementById('btn-open-settings').addEventListener('click', () => settingsPanel.open());
  document.getElementById('btn-start-flight').addEventListener('click', enterFlight);

  document.getElementById('btn-mode-free').addEventListener('click', () => setSessionMode('free'));
  document.getElementById('btn-mode-trial').addEventListener('click', () => setSessionMode('trial'));

  // Map picker (hangar cards + pause segmented)
  for (const id of ['btn-map-fcu', 'btn-map-aeropark']) {
    document.getElementById(id)?.addEventListener('click', (e) => {
      applyMap(e.currentTarget.dataset.mapId);
    });
  }
  for (const id of ['btn-pause-map-fcu', 'btn-pause-map-aeropark']) {
    document.getElementById(id)?.addEventListener('click', (e) => {
      applyMap(e.currentTarget.dataset.mapId, { announce: true });
    });
  }

  // Spawn pills (delegated; pills are re-rendered on map / locale change)
  document.getElementById('hangar-spawn-pills')?.addEventListener('click', (e) => {
    const pill = e.target.closest?.('[data-spawn-id]');
    if (pill) selectSpawn(pill.dataset.spawnId);
  });
  document.getElementById('pause-spawn-pills')?.addEventListener('click', (e) => {
    const pill = e.target.closest?.('[data-spawn-id]');
    if (pill) selectSpawn(pill.dataset.spawnId, { announce: true });
  });

  // HUD action bar bindings (prevent focus capture so Space always arms/disarms on first press)
  hudActionBar.addEventListener('mousedown', (e) => {
    if (e.target.closest?.('button')) e.preventDefault();
  });
  hudActionBar.addEventListener('pointerdown', (e) => {
    if (e.target.closest?.('button')) e.preventDefault();
  });
  document.getElementById('btn-hud-pause').addEventListener('click', (e) => {
    e.currentTarget.blur();
    setPaused(true);
  });
  document.getElementById('btn-hud-reset').addEventListener('click', (e) => {
    e.currentTarget.blur();
    resetQuad({ announce: true });
  });
  document.getElementById('btn-hud-cam').addEventListener('click', (e) => {
    e.currentTarget.blur();
    cycleCamera();
  });
  document.getElementById('btn-hud-mode').addEventListener('click', (e) => {
    e.currentTarget.blur();
    cycleFlightMode();
  });
  document.getElementById('btn-hud-arm').addEventListener('click', (e) => {
    e.currentTarget.blur();
    audio.unlock();
    if (exitRoamToFpv(t('toastRoamExitFpv'))) return;
    hub.toggleArm();
  });

  // Pause overlay bindings
  document.getElementById('btn-pause-resume').addEventListener('click', () => setPaused(false));
  document.getElementById('btn-pause-restart').addEventListener('click', () => {
    resetQuad({ announce: true });
    setPaused(false);
  });
  document.getElementById('btn-pause-rates').addEventListener('click', () => ratesStudio.open());
  document.getElementById('btn-pause-connect').addEventListener('click', () => connectionModal.open());
  document.getElementById('btn-pause-settings').addEventListener('click', () => settingsPanel.open());
  document.getElementById('btn-pause-hangar').addEventListener('click', returnToHangar);

  // Failsafe overlay bindings
  document.getElementById('btn-failsafe-connect').addEventListener('click', () => connectionModal.open());
  document.getElementById('btn-failsafe-keyboard').addEventListener('click', () => {
    hub.setActiveSource('keyboard');
    osd.resetVirtualSticks();
    failsafeActive = false;
    failsafeOverlay.hidden = true;
    paused = false;
    pauseOverlay.hidden = true;
    showToast(t('btnUseKeyboardMode'), 'ok');
  });
  document.getElementById('btn-failsafe-resume').addEventListener('click', () => {
    const snap = hub.poll(performance.now());
    if ((snap.controlFrame.throttle ?? 0) > 0.05) {
      showToast(t('failsafeWaitThrottle'), 'warn');
      return;
    }
    failsafeActive = false;
    failsafeOverlay.hidden = true;
    paused = false;
    pauseOverlay.hidden = true;
  });

  // Global keyboard shortcuts (Esc pause/close modal; Space in roam exits safely to FPV)
  const ROAM_KEY_CODES = new Set([
    'KeyW', 'KeyS', 'KeyA', 'KeyD',
    'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
    'KeyE', 'KeyQ', 'ShiftLeft', 'ShiftRight',
  ]);

  window.addEventListener('keydown', (e) => {
    const tag = e.target?.tagName?.toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
    const inActiveFlight = view === 'flight' && !paused && !failsafeActive && !anyModalOpen();
    if (e.code === 'Space' && inActiveFlight && world.getCameraMode() === 'roam') {
      e.preventDefault();
      e.stopPropagation();
      exitRoamToFpv(t('toastRoamExitFpv'));
      return;
    }
    if (ROAM_KEY_CODES.has(e.code)) {
      roamKeys.add(e.code);
    }
  }, true);

  window.addEventListener('keydown', (e) => {
    const tag = e.target?.tagName?.toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
    if (e.code === 'Escape') {
      e.preventDefault();
      if (closeTopModal()) return;
      if (failsafeActive) return;
      if (view === 'flight') {
        setPaused(!paused);
      }
    }
  });

  window.addEventListener('keyup', (e) => {
    roamKeys.delete(e.code);
  });

  window.addEventListener('blur', clearRoamInputs);

  // Free-roam mouse drag / 1-finger touch drag to look around, wheel to adjust glide speed
  viewportStage.addEventListener('pointerdown', (e) => {
    const inRoam = view === 'flight' && !paused && !failsafeActive && !anyModalOpen() && world.getCameraMode() === 'roam';
    if (!inRoam) return;
    if (e.pointerType !== 'touch' && e.button !== 0) return;
    roamDrag.active = true;
    roamDrag.pointerId = e.pointerId;
    roamDrag.lastX = e.clientX;
    roamDrag.lastY = e.clientY;
    viewportStage.setPointerCapture?.(e.pointerId);
  });

  viewportStage.addEventListener('pointermove', (e) => {
    if (!roamDrag.active || roamDrag.pointerId !== e.pointerId) return;
    if (view !== 'flight' || paused || failsafeActive || anyModalOpen() || world.getCameraMode() !== 'roam') {
      clearRoamInputs();
      return;
    }
    const dx = e.clientX - roamDrag.lastX;
    const dy = e.clientY - roamDrag.lastY;
    roamDrag.lastX = e.clientX;
    roamDrag.lastY = e.clientY;
    world.nudgeRoam?.({ yawDelta: -dx * 0.0048, pitchDelta: -dy * 0.0042 }, 0);
  });

  const endRoamDrag = (e) => {
    if (roamDrag.pointerId === e.pointerId) {
      roamDrag.active = false;
      roamDrag.pointerId = null;
    }
  };
  viewportStage.addEventListener('pointerup', endRoamDrag);
  viewportStage.addEventListener('pointercancel', endRoamDrag);

  viewportStage.addEventListener('wheel', (e) => {
    const inRoam = view === 'flight' && !paused && !failsafeActive && !anyModalOpen() && world.getCameraMode() === 'roam';
    if (!inRoam) return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.18 : 0.85;
    roamSpeed = Math.max(0.3, Math.min(4.0, roamSpeed * factor));
    osd.setRoamHint?.(roamSpeed);
  }, { passive: false });

  // Responsive resizing
  const handleResize = () => world.resize();
  window.addEventListener('resize', handleResize);
  let resizeObserver = null;
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(handleResize);
    resizeObserver.observe(viewportStage);
  }

  // Initial static UI sync
  applyTranslations(document);
  updateCapabilityBadges();
  updateLangToggleUi();
  updateFontScaleUi();
  updateBestLapUi();
  updateHangarMeta(null);
  syncMapUi();

  // Main render & fixed-timestep physics orchestration loop
  function frame(nowMs) {
    const dtSec = Math.min(Math.max((nowMs - lastFrameMs) / 1000, 0), 0.05);
    lastFrameMs = nowMs;

    const polled = hub.poll(nowMs);
    const { controlFrame, rawAxes, rawButtons, diagnostics } = polled;
    lastDiag = diagnostics;

    // Live UI feeds
    updateHangarMeta(diagnostics);
    connectionModal.update(diagnostics);
    calibrationWizard.update({ rawAxes, rawButtons, controlFrame, diagnostics });
    ratesStudio.updateSticks(controlFrame);

    // Failsafe live throttle check
    if (failsafeActive) {
      const thrPct = Math.round((controlFrame.throttle ?? 0) * 100);
      const thrOk = (controlFrame.throttle ?? 0) <= 0.05;
      const valEl = document.getElementById('failsafe-throttle-val');
      const barEl = document.getElementById('failsafe-throttle-bar');
      const hintEl = document.getElementById('failsafe-hint');
      const resumeBtn = document.getElementById('btn-failsafe-resume');
      if (valEl) valEl.textContent = `${thrPct}%`;
      if (barEl) {
        barEl.style.width = `${Math.min(100, thrPct)}%`;
        barEl.className = `meter-fill ${thrOk ? 'meter-fill--ok' : 'meter-fill--err'}`;
      }
      if (hintEl) hintEl.textContent = thrOk ? t('failsafeReadyHint') : t('failsafeWaitThrottle');
      if (resumeBtn) resumeBtn.disabled = !thrOk;
    }

    // Handle edge triggers (R reset / C camera) during flight when no modal is capturing input
    if (view === 'flight' && !anyModalOpen() && !failsafeActive) {
      if (controlFrame.resetTriggered) {
        resetQuad({ announce: true });
      }
      if (controlFrame.cameraCycleTriggered) {
        cycleCamera();
      }
    }

    // Update quick HUD buttons
    const modeLbl = document.getElementById('hud-mode-label');
    const armBtn = document.getElementById('btn-hud-arm');
    const armLbl = document.getElementById('hud-arm-label');
    if (modeLbl) modeLbl.textContent = (controlFrame.flightMode || 'acro').toUpperCase();
    if (armBtn && armLbl) {
      const armedNow = Boolean(controlFrame.armed);
      armBtn.classList.toggle('is-armed', armedNow);
      armLbl.textContent = armedNow ? t('hudDisarm') : t('hudArm');
    }

    // Physics step & free-roam camera update
    let state = sim.getState();
    const shouldStep = view === 'flight' && !paused && !failsafeActive && !anyModalOpen();

    if (shouldStep) {
      if (world.getCameraMode() === 'roam' && controlFrame.armed) {
        clearRoamInputs();
        world.setCameraMode('fpv');
        showToast(t('toastRoamExitArm'), 'ok');
      }

      if (world.getCameraMode() === 'roam' && typeof world.nudgeRoam === 'function') {
        const boost = roamKeys.has('ShiftLeft') || roamKeys.has('ShiftRight') ? 2.2 : 1.0;
        const moveScale = roamSpeed * boost;
        let fwd = (roamKeys.has('KeyW') || roamKeys.has('ArrowUp') ? 1 : 0)
          - (roamKeys.has('KeyS') || roamKeys.has('ArrowDown') ? 1 : 0);
        let right = (roamKeys.has('KeyD') || roamKeys.has('ArrowRight') ? 1 : 0)
          - (roamKeys.has('KeyA') || roamKeys.has('ArrowLeft') ? 1 : 0);
        let up = (roamKeys.has('KeyE') ? 1 : 0) - (roamKeys.has('KeyQ') ? 1 : 0);
        let yawDelta = 0;

        // Add active virtual gimbal deflection (ignored when idle so resting throttle=0 won't dive)
        const vStick = osd.getVirtualStickInput?.();
        if (vStick?.rightActive) {
          fwd += vStick.rightY;
          right += vStick.rightX;
        }
        if (vStick?.leftActive) {
          yawDelta += -vStick.leftX * 1.6 * dtSec;
          up += vStick.leftY;
        }

        // Hardware radio sticks also glide the roam camera seamlessly
        if (diagnostics?.source && diagnostics.source !== 'keyboard' && diagnostics.connected) {
          fwd += controlFrame.pitch || 0;
          right += controlFrame.roll || 0;
          yawDelta += -(controlFrame.yaw || 0) * 1.6 * dtSec;
          const thrOff = (controlFrame.throttle ?? 0.5) - 0.5;
          if (Math.abs(thrOff) > 0.08) up += thrOff * 2;
        }

        if (fwd !== 0 || right !== 0 || up !== 0 || yawDelta !== 0) {
          world.nudgeRoam(
            {
              forward: fwd * moveScale,
              right: right * moveScale,
              up: up * moveScale,
              yawDelta,
              pitchDelta: 0,
            },
            dtSec
          );
        }
      }

      state = sim.step(dtSec, controlFrame, collisionResolver);

      // Crash foley trigger
      if (state.crashed && !wasCrashed) {
        const intensity = Math.min(1, Math.max(0.25, (state.crashSpeedMs || 10) / 28));
        audio.playCrashThud(intensity);
      }
      wasCrashed = Boolean(state.crashed);

      // Gate timing & lap completion
      const gateRes = world.checkGateProgress(prevPos, state.position, state.simTimeSec) || {};
      if (gateRes.lapJustCompleted) {
        const lapTime = gateRes.lastLapTimeSec;
        const isRecord = lapTime > 0 && (bestLapTimeSec === null || lapTime < bestLapTimeSec);
        if (isRecord) {
          bestLapTimeSec = lapTime;
          saveItem(STORAGE_KEYS.bestLapTimeSec, bestLapTimeSec);
          updateBestLapUi();
        }
        audio.playGateChime(isRecord);
        osd.triggerGateFlash(
          isRecord ? `${t('osdNewRecord')} ${lapTime.toFixed(2)}s` : `${t('osdLapDone')} ${lapTime.toFixed(2)}s`,
          isRecord,
          nowMs
        );
      } else if (gateRes.gateJustPassed) {
        audio.playGateChime(false);
        osd.triggerGateFlash(`${t('osdGatePassed')} ${gateRes.currentGateIndex + 1}/${gateRes.totalGates}`, false, nowMs);
      }

      prevPos = state.position.slice();
      audio.update(state);
    } else {
      // Quiet motors smoothly while paused / in hangar / modals
      audio.update({ ...state, armed: false });
    }

    // Always render 3D arena (alive behind hangar overlay & responsive during camera tweaks)
    world.updateVisuals(state, dtSec);

    if (view === 'flight') {
      const camMode = world.getCameraMode();
      const landmarkPos = camMode === 'roam' && typeof world.getRoamPosition === 'function'
        ? world.getRoamPosition()
        : state.position;
      osd.update({
        simState: state,
        controlFrame,
        diagnostics,
        raceState: world.getRaceState(),
        cameraMode: camMode,
        bestLapTimeSec,
        nowMs,
        mapId,
        landmark: pollLandmark(nowMs, landmarkPos),
        roamSpeed,
      });
    }

    rafId = requestAnimationFrame(frame);
  }

  rafId = requestAnimationFrame(frame);

  window.addEventListener('beforeunload', () => {
    if (rafId !== null) cancelAnimationFrame(rafId);
    resizeObserver?.disconnect();
    ratesStudio.dispose();
    hub.dispose();
    audio.dispose();
    world.dispose();
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootstrap);
} else {
  bootstrap();
}
