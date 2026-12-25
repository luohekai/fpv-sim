// Settings Drawer (Graphics quality, Crash mode, Audio, OSD toggles, Virtual sticks, Best lap reset)

import { t, applyTranslations } from '../i18n/i18n.js';

export function createSettingsPanel({
  root,
  initialSettings,
  onFontScaleChange,
  onLabelsVisibleChange,
  onQualityChange,
  onCrashDamageChange,
  onAudioChange,
  onOsdChange,
  onResetBestLap,
  onNotify,
  onClose,
}) {
  let isOpen = false;
  const state = {
    fontScale: initialSettings.fontScale || 'medium',
    labelsVisible: initialSettings.labelsVisible !== false,
    quality: initialSettings.quality || 'high',
    crashDamage: Boolean(initialSettings.crashDamage),
    audioEnabled: initialSettings.audio?.enabled !== false,
    audioVolume: typeof initialSettings.audio?.volume === 'number' ? initialSettings.audio.volume : 0.45,
    osdOpacity: typeof initialSettings.osd?.opacity === 'number' ? initialSettings.osd.opacity : 0.92,
    showHorizon: initialSettings.osd?.showHorizon !== false,
    showSticks: initialSettings.osd?.showSticks !== false,
    virtualSticks: initialSettings.osd?.virtualSticks || 'auto',
  };

  function render() {
    root.innerHTML = `
      <div id="drawer-settings" class="drawer-backdrop" role="dialog" aria-modal="true" aria-labelledby="settings-title" hidden>
        <aside class="drawer-panel">
          <div class="modal-header">
            <div>
              <h2 id="settings-title" class="modal-title" data-i18n="settingsTitle">模擬器設定</h2>
              <p class="modal-subtitle" data-i18n="settingsSubtitle">畫質、碰撞模式、音效與 OSD 設定。</p>
            </div>
            <button id="btn-close-settings" type="button" class="btn btn-icon btn-ghost" data-i18n-aria="btnClose" aria-label="Close">×</button>
          </div>

          <div class="modal-body">
            <!-- Display & Font Size -->
            <div class="section-block">
              <h3 class="section-heading" data-i18n="setDisplayTitle"></h3>
              <span class="field-label" id="set-font-scale-label" data-i18n="setFontScaleLabel"></span>
              <div class="segmented segmented--font" role="radiogroup" aria-labelledby="set-font-scale-label">
                <button id="btn-font-standard" type="button" class="seg-btn" role="radio" aria-checked="false" data-font-scale="standard" data-i18n="fontScaleStandard"></button>
                <button id="btn-font-medium" type="button" class="seg-btn" role="radio" aria-checked="true" data-font-scale="medium" data-i18n="fontScaleMedium"></button>
                <button id="btn-font-large" type="button" class="seg-btn" role="radio" aria-checked="false" data-font-scale="large" data-i18n="fontScaleLarge"></button>
                <button id="btn-font-xlarge" type="button" class="seg-btn" role="radio" aria-checked="false" data-font-scale="xlarge" data-i18n="fontScaleXlarge"></button>
              </div>
              <label class="switch-label" for="toggle-building-labels">
                <span data-i18n="setBuildingLabels"></span>
                <input id="toggle-building-labels" type="checkbox" class="switch-input">
              </label>
            </div>

            <hr class="divider-line">

            <!-- Graphics -->
            <div class="section-block">
              <h3 class="section-heading" data-i18n="setGraphicsTitle"></h3>
              <div class="field-row">
                <label class="field-label" for="select-quality" data-i18n="setQualityLabel"></label>
                <select id="select-quality" class="select-input">
                  <option value="low" data-i18n="qualityLow">Low</option>
                  <option value="medium" data-i18n="qualityMedium">Medium</option>
                  <option value="high" data-i18n="qualityHigh">High</option>
                </select>
              </div>
            </div>

            <hr class="divider-line">

            <!-- Collision -->
            <div class="section-block">
              <h3 class="section-heading" data-i18n="setPhysicsTitle"></h3>
              <div class="segmented" role="group" aria-label="Crash mode">
                <button id="btn-crash-bounce" type="button" class="seg-btn" data-i18n="crashBounce"></button>
                <button id="btn-crash-hard" type="button" class="seg-btn" data-i18n="crashHard"></button>
              </div>
            </div>

            <hr class="divider-line">

            <!-- Audio -->
            <div class="section-block">
              <h3 class="section-heading" data-i18n="setAudioTitle"></h3>
              <label class="switch-label" for="toggle-audio-enabled">
                <span data-i18n="setAudioEnable"></span>
                <input id="toggle-audio-enabled" type="checkbox" class="switch-input">
              </label>
              <div class="range-row">
                <label class="field-label" for="slider-audio-volume" data-i18n="setAudioVolume"></label>
                <input id="slider-audio-volume" type="range" class="range-input range-input--amber" min="0" max="100" step="1">
                <span id="val-audio-volume" class="field-val">45%</span>
              </div>
            </div>

            <hr class="divider-line">

            <!-- OSD & Controls -->
            <div class="section-block">
              <h3 class="section-heading" data-i18n="setOsdTitle"></h3>
              <div class="range-row">
                <label class="field-label" for="slider-osd-opacity" data-i18n="setOsdOpacity"></label>
                <input id="slider-osd-opacity" type="range" class="range-input range-input--cyan" min="20" max="100" step="1">
                <span id="val-osd-opacity" class="field-val">92%</span>
              </div>
              <label class="switch-label" for="toggle-osd-horizon">
                <span data-i18n="setOsdHorizon"></span>
                <input id="toggle-osd-horizon" type="checkbox" class="switch-input">
              </label>
              <label class="switch-label" for="toggle-osd-sticks">
                <span data-i18n="setOsdSticks"></span>
                <input id="toggle-osd-sticks" type="checkbox" class="switch-input">
              </label>
              <div class="field-row">
                <label class="field-label" for="select-virtual-sticks" data-i18n="setVirtualSticks"></label>
                <select id="select-virtual-sticks" class="select-input">
                  <option value="auto" data-i18n="setVStickAuto">Auto</option>
                  <option value="on" data-i18n="setVStickOn">On</option>
                  <option value="off" data-i18n="setVStickOff">Off</option>
                </select>
              </div>
            </div>

            <hr class="divider-line">

            <!-- Records -->
            <div class="section-block">
              <h3 class="section-heading" data-i18n="setRecordTitle"></h3>
              <button id="btn-reset-best-lap" type="button" class="btn btn-danger btn-sm" data-i18n="setResetBestBtn"></button>
            </div>

            <hr class="divider-line">

            <!-- Map Data & 3D Model Attribution -->
            <div class="section-block">
              <h3 class="section-heading" data-i18n="setAttributionTitle"></h3>
              <div class="attribution-card">
                <ul class="attribution-list">
                  <li data-i18n="attrOsm"></li>
                  <li data-i18n="attrNlsc"></li>
                  <li data-i18n="attrFcu"></li>
                </ul>
                <p class="attribution-note" data-i18n="attrNoGoogle"></p>
              </div>
            </div>
          </div>

          <div class="modal-footer">
            <span class="inline-note mono">ApexLine FPV v1.1</span>
            <button id="btn-settings-done" type="button" class="btn btn-primary btn-sm" data-i18n="btnClose"></button>
          </div>
        </aside>
      </div>
    `;

    applyTranslations(root);
    syncControls();
    bindEvents();
  }

  function syncControls() {
    root.querySelectorAll('[data-font-scale]').forEach((btn) => {
      const active = btn.dataset.fontScale === state.fontScale;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-checked', active ? 'true' : 'false');
    });
    root.querySelector('#toggle-building-labels').checked = state.labelsVisible;
    root.querySelector('#select-quality').value = state.quality;
    root.querySelector('#btn-crash-bounce').classList.toggle('is-active', !state.crashDamage);
    root.querySelector('#btn-crash-hard').classList.toggle('is-active', state.crashDamage);
    root.querySelector('#toggle-audio-enabled').checked = state.audioEnabled;
    const volPct = Math.round(state.audioVolume * 100);
    root.querySelector('#slider-audio-volume').value = String(volPct);
    root.querySelector('#val-audio-volume').textContent = `${volPct}%`;

    const opPct = Math.round(state.osdOpacity * 100);
    root.querySelector('#slider-osd-opacity').value = String(opPct);
    root.querySelector('#val-osd-opacity').textContent = `${opPct}%`;

    root.querySelector('#toggle-osd-horizon').checked = state.showHorizon;
    root.querySelector('#toggle-osd-sticks').checked = state.showSticks;
    root.querySelector('#select-virtual-sticks').value = state.virtualSticks;
  }

  function emitOsd() {
    onOsdChange?.({
      opacity: state.osdOpacity,
      showHorizon: state.showHorizon,
      showSticks: state.showSticks,
      virtualSticks: state.virtualSticks,
    });
  }

  function bindEvents() {
    const backdrop = root.querySelector('#drawer-settings');
    const close = () => {
      if (!isOpen) return;
      isOpen = false;
      backdrop.hidden = true;
      onClose?.();
    };

    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) close();
    });

    root.querySelector('#btn-close-settings').addEventListener('click', close);
    root.querySelector('#btn-settings-done').addEventListener('click', close);

    root.querySelectorAll('[data-font-scale]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.fontScale = btn.dataset.fontScale;
        syncControls();
        onFontScaleChange?.(state.fontScale);
      });
    });

    root.querySelector('#toggle-building-labels').addEventListener('change', (e) => {
      state.labelsVisible = e.target.checked;
      onLabelsVisibleChange?.(state.labelsVisible);
    });

    root.querySelector('#select-quality').addEventListener('change', (e) => {
      state.quality = e.target.value;
      onQualityChange?.(state.quality);
    });

    root.querySelector('#btn-crash-bounce').addEventListener('click', () => {
      state.crashDamage = false;
      syncControls();
      onCrashDamageChange?.(false);
    });

    root.querySelector('#btn-crash-hard').addEventListener('click', () => {
      state.crashDamage = true;
      syncControls();
      onCrashDamageChange?.(true);
    });

    root.querySelector('#toggle-audio-enabled').addEventListener('change', (e) => {
      state.audioEnabled = e.target.checked;
      onAudioChange?.({ enabled: state.audioEnabled, volume: state.audioVolume });
    });

    root.querySelector('#slider-audio-volume').addEventListener('input', (e) => {
      state.audioVolume = Number(e.target.value) / 100;
      root.querySelector('#val-audio-volume').textContent = `${e.target.value}%`;
      onAudioChange?.({ enabled: state.audioEnabled, volume: state.audioVolume });
    });

    root.querySelector('#slider-osd-opacity').addEventListener('input', (e) => {
      state.osdOpacity = Number(e.target.value) / 100;
      root.querySelector('#val-osd-opacity').textContent = `${e.target.value}%`;
      emitOsd();
    });

    root.querySelector('#toggle-osd-horizon').addEventListener('change', (e) => {
      state.showHorizon = e.target.checked;
      emitOsd();
    });

    root.querySelector('#toggle-osd-sticks').addEventListener('change', (e) => {
      state.showSticks = e.target.checked;
      emitOsd();
    });

    root.querySelector('#select-virtual-sticks').addEventListener('change', (e) => {
      state.virtualSticks = e.target.value;
      emitOsd();
    });

    root.querySelector('#btn-reset-best-lap').addEventListener('click', () => {
      onResetBestLap?.();
      onNotify?.(t('setBestResetOk'), 'ok');
    });
  }

  function setFontScale(scale) {
    state.fontScale = scale;
    syncControls();
  }

  function open() {
    isOpen = true;
    root.querySelector('#drawer-settings').hidden = false;
    syncControls();
  }

  function close() {
    isOpen = false;
    root.querySelector('#drawer-settings').hidden = true;
  }

  function refreshLocale() {
    applyTranslations(root);
    syncControls();
  }

  render();

  return {
    open,
    close,
    setFontScale,
    isOpen: () => isOpen,
    refreshLocale,
  };
}
