// Rates & Damping Feel Studio with High-DPI live curve canvas

import {
  DEFAULT_QUAD_PARAMS,
  FEEL_PRESETS,
  evaluateRateDegPerSec,
  sampleRateCurve,
  computeMaxRateDeg,
} from '../physics/index.js';
import { t, applyTranslations } from '../i18n/i18n.js';

const AXIS_COLORS = {
  roll: 'hsl(4, 84%, 62%)',
  pitch: 'hsl(152, 68%, 50%)',
  yaw: 'hsl(188, 78%, 52%)',
};

function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

export function createRatesStudio({
  root,
  initialParams,
  initialCameraConfig,
  initialFlightMode,
  onParamsChange,
  onPresetChange,
  onCameraConfigChange,
  onFlightModeChange,
  onNotify,
  onClose,
}) {
  let isOpen = false;
  let params = clone(initialParams || DEFAULT_QUAD_PARAMS);
  let activePreset = detectPreset(params);
  let camCfg = {
    fovDeg: initialCameraConfig?.fovDeg ?? 118,
    tiltDeg: initialCameraConfig?.tiltDeg ?? 28,
    dynamicFov: initialCameraConfig?.dynamicFov !== false,
  };
  let flightMode = initialFlightMode || 'acro';
  let hoverStick = null;
  let lastSticks = { roll: 0, pitch: 0, yaw: 0 };

  let canvas = null;
  let ctx = null;
  let resizeObserver = null;

  function detectPreset(p) {
    for (const [key, preset] of Object.entries(FEEL_PRESETS)) {
      if (
        Math.abs((p.dampingFeel ?? 0) - preset.dampingFeel) < 0.001 &&
        p.rates?.roll?.maxRate === preset.rates?.roll?.maxRate &&
        p.rateType === preset.rateType
      ) {
        return key;
      }
    }
    return 'custom';
  }

  function render() {
    root.innerHTML = `
      <div id="modal-rates" class="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="rates-modal-title" hidden>
        <div class="modal-panel modal-panel--wide">
          <div class="modal-header">
            <div>
              <h2 id="rates-modal-title" class="modal-title" data-i18n="ratesTitle">靈敏度與手感工作室</h2>
              <p class="modal-subtitle" data-i18n="ratesSubtitle"></p>
            </div>
            <button id="btn-close-rates" type="button" class="btn btn-icon btn-ghost" data-i18n-aria="btnClose" aria-label="Close">×</button>
          </div>

          <div class="modal-body">
            <!-- Top Preset + Rate Type bar -->
            <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
              <div class="preset-row" style="min-width:300px;flex:1;">
                <button id="btn-preset-freestyle" type="button" class="preset-btn" data-preset="freestyle" data-i18n="presetFreestyle">Freestyle</button>
                <button id="btn-preset-cinematic" type="button" class="preset-btn" data-preset="cinematic" data-i18n="presetCinematic">Cinematic</button>
                <button id="btn-preset-racing" type="button" class="preset-btn" data-preset="racing" data-i18n="presetRacing">Racing</button>
                <button id="btn-preset-beginner" type="button" class="preset-btn" data-preset="beginner" data-i18n="presetBeginner">Beginner</button>
              </div>
              <div class="segmented" style="min-width:220px;" role="group" aria-label="Rate model">
                <button id="btn-rate-actual" type="button" class="seg-btn" data-i18n="ratesModeActual">Actual</button>
                <button id="btn-rate-bf" type="button" class="seg-btn" data-i18n="ratesModeBf">Betaflight</button>
              </div>
            </div>

            <!-- Main split: Curve Chart + Axis Sliders -->
            <div class="rates-layout">
              <div style="display:flex;flex-direction:column;gap:10px;">
                <div class="rates-canvas-frame">
                  <canvas id="rates-curve-canvas" aria-label="Angular rate curves chart"></canvas>
                </div>
                <div class="rates-legend">
                  <div class="rates-legend-items">
                    <span class="legend-swatch"><span class="legend-line legend-line--roll"></span>R: <strong id="max-rate-roll">670</strong>°/s</span>
                    <span class="legend-swatch"><span class="legend-line legend-line--pitch"></span>P: <strong id="max-rate-pitch">670</strong>°/s</span>
                    <span class="legend-swatch"><span class="legend-line legend-line--yaw"></span>Y: <strong id="max-rate-yaw">560</strong>°/s</span>
                  </div>
                  <span id="rates-hover-readout" class="mono" style="color:var(--ink-primary);"></span>
                </div>
                <p class="inline-note" data-i18n="ratesHoverHint"></p>
              </div>

              <div class="rates-controls">
                <div id="rates-axis-sliders"></div>

                <!-- Master Damping Feel -->
                <div class="axis-param-group">
                  <div class="axis-param-head">
                    <span data-i18n="dampingMasterLabel">阻尼感</span>
                    <span id="val-damping-feel" class="mono" style="color:var(--accent-amber);">25%</span>
                  </div>
                  <input id="slider-damping-feel" type="range" class="range-input range-input--amber" min="0" max="100" step="1">
                  <p class="inline-note" data-i18n="dampingMasterHint"></p>

                  <details class="guide-details" style="margin-top:4px;">
                    <summary data-i18n="dampingAdvSummary"></summary>
                    <div class="guide-details-body" style="gap:10px;">
                      <div class="range-row">
                        <label class="field-label" for="slider-adv-rot" data-i18n="advRotDamping"></label>
                        <input id="slider-adv-rot" type="range" class="range-input" min="0.5" max="1.8" step="0.05">
                        <span id="val-adv-rot" class="field-val">1.00×</span>
                      </div>
                      <div class="range-row">
                        <label class="field-label" for="slider-adv-drag" data-i18n="advLinearDrag"></label>
                        <input id="slider-adv-drag" type="range" class="range-input" min="0.5" max="1.8" step="0.05">
                        <span id="val-adv-drag" class="field-val">1.00×</span>
                      </div>
                      <div class="range-row">
                        <label class="field-label" for="slider-adv-motor" data-i18n="advMotorSmooth"></label>
                        <input id="slider-adv-motor" type="range" class="range-input" min="0.5" max="1.8" step="0.05">
                        <span id="val-adv-motor" class="field-val">1.00×</span>
                      </div>
                      <div class="range-row">
                        <label class="field-label" for="slider-adv-dterm" data-i18n="advDTerm"></label>
                        <input id="slider-adv-dterm" type="range" class="range-input" min="0.5" max="1.8" step="0.05">
                        <span id="val-adv-dterm" class="field-val">1.00×</span>
                      </div>
                      <div class="range-row">
                        <label class="field-label" for="slider-adv-rcsmooth" data-i18n="advRcSmooth"></label>
                        <input id="slider-adv-rcsmooth" type="range" class="range-input" min="0" max="24" step="1">
                        <span id="val-adv-rcsmooth" class="field-val">4 ms</span>
                      </div>
                    </div>
                  </details>
                </div>
              </div>
            </div>

            <!-- Camera & Flight Mode Row -->
            <div class="rates-bottom-grid">
              <div class="section-block" style="gap:10px;">
                <h3 class="section-heading" data-i18n="camSectionTitle"></h3>
                <div class="range-row">
                  <label class="field-label" for="slider-cam-fov" data-i18n="camFovLabel"></label>
                  <input id="slider-cam-fov" type="range" class="range-input range-input--cyan" min="90" max="140" step="1">
                  <span id="val-cam-fov" class="field-val">118°</span>
                </div>
                <div class="range-row">
                  <label class="field-label" for="slider-cam-tilt" data-i18n="camTiltLabel"></label>
                  <input id="slider-cam-tilt" type="range" class="range-input range-input--cyan" min="0" max="55" step="1">
                  <span id="val-cam-tilt" class="field-val">28°</span>
                </div>
                <label class="switch-label" for="toggle-cam-dynfov">
                  <span data-i18n="camDynamicFov"></span>
                  <input id="toggle-cam-dynfov" type="checkbox" class="switch-input">
                </label>
              </div>

              <div class="section-block" style="gap:10px;">
                <h3 class="section-heading" data-i18n="flightModeLabel"></h3>
                <div class="segmented" role="group" aria-label="Flight mode">
                  <button id="btn-fm-acro" type="button" class="seg-btn" data-fm="acro">ACRO</button>
                  <button id="btn-fm-angle" type="button" class="seg-btn" data-fm="angle">ANGLE</button>
                  <button id="btn-fm-horizon" type="button" class="seg-btn" data-fm="horizon">HORIZON</button>
                </div>
                <label class="switch-label" for="toggle-airmode">
                  <span data-i18n="airmodeLabel"></span>
                  <input id="toggle-airmode" type="checkbox" class="switch-input">
                </label>
                <label class="switch-label" for="toggle-propwash">
                  <span data-i18n="propWashLabel"></span>
                  <input id="toggle-propwash" type="checkbox" class="switch-input">
                </label>
              </div>
            </div>
          </div>

          <div class="modal-footer">
            <button id="btn-rates-reset" type="button" class="btn btn-ghost btn-sm" data-i18n="ratesResetDefault"></button>
            <button id="btn-rates-done" type="button" class="btn btn-primary btn-sm" data-i18n="btnClose"></button>
          </div>
        </div>
      </div>
    `;

    canvas = root.querySelector('#rates-curve-canvas');
    ctx = canvas.getContext('2d');
    applyTranslations(root);
    renderAxisSliders();
    syncControls();
    bindEvents();
  }

  function renderAxisSliders() {
    const container = root.querySelector('#rates-axis-sliders');
    const isActual = params.rateType !== 'betaflight';
    const axes = [
      { key: 'roll', labelKey: 'ratesAxisRoll', color: AXIS_COLORS.roll },
      { key: 'pitch', labelKey: 'ratesAxisPitch', color: AXIS_COLORS.pitch },
      { key: 'yaw', labelKey: 'ratesAxisYaw', color: AXIS_COLORS.yaw },
    ];

    container.innerHTML = axes.map((ax) => {
      const r = params.rates?.[ax.key] || DEFAULT_QUAD_PARAMS.rates[ax.key];
      if (isActual) {
        return `
          <div class="axis-param-group">
            <div class="axis-param-head">
              <span style="color:${ax.color};">${t(ax.labelKey)}</span>
              <span class="mono" style="color:var(--ink-secondary);">${Math.round(computeMaxRateDeg(r, 'actual'))}°/s</span>
            </div>
            <div class="range-row">
              <label class="field-label" for="rate-${ax.key}-center">${t('paramCenterSens')}</label>
              <input id="rate-${ax.key}-center" data-axis="${ax.key}" data-param="centerSensitivity" type="range" class="range-input" min="20" max="500" step="5" value="${r.centerSensitivity ?? 180}">
              <span class="field-val">${r.centerSensitivity ?? 180}</span>
            </div>
            <div class="range-row">
              <label class="field-label" for="rate-${ax.key}-max">${t('paramMaxRate')}</label>
              <input id="rate-${ax.key}-max" data-axis="${ax.key}" data-param="maxRate" type="range" class="range-input" min="150" max="1500" step="10" value="${r.maxRate ?? 670}">
              <span class="field-val">${r.maxRate ?? 670}</span>
            </div>
            <div class="range-row">
              <label class="field-label" for="rate-${ax.key}-expo">${t('paramExpo')}</label>
              <input id="rate-${ax.key}-expo" data-axis="${ax.key}" data-param="expo" type="range" class="range-input" min="0" max="1" step="0.02" value="${r.expo ?? 0.45}">
              <span class="field-val">${Number(r.expo ?? 0.45).toFixed(2)}</span>
            </div>
          </div>
        `;
      }
      return `
        <div class="axis-param-group">
          <div class="axis-param-head">
            <span style="color:${ax.color};">${t(ax.labelKey)}</span>
            <span class="mono" style="color:var(--ink-secondary);">${Math.round(computeMaxRateDeg(r, 'betaflight'))}°/s</span>
          </div>
          <div class="range-row">
            <label class="field-label" for="rate-${ax.key}-rcrate">${t('paramRcRate')}</label>
            <input id="rate-${ax.key}-rcrate" data-axis="${ax.key}" data-param="rcRate" type="range" class="range-input" min="0.2" max="2.5" step="0.02" value="${r.rcRate ?? 1.0}">
            <span class="field-val">${Number(r.rcRate ?? 1.0).toFixed(2)}</span>
          </div>
          <div class="range-row">
            <label class="field-label" for="rate-${ax.key}-super">${t('paramSuperRate')}</label>
            <input id="rate-${ax.key}-super" data-axis="${ax.key}" data-param="superRate" type="range" class="range-input" min="0" max="0.95" step="0.01" value="${r.superRate ?? 0.7}">
            <span class="field-val">${Number(r.superRate ?? 0.7).toFixed(2)}</span>
          </div>
          <div class="range-row">
            <label class="field-label" for="rate-${ax.key}-rcexpo">${t('paramRcExpo')}</label>
            <input id="rate-${ax.key}-rcexpo" data-axis="${ax.key}" data-param="rcExpo" type="range" class="range-input" min="0" max="1" step="0.02" value="${r.rcExpo ?? 0}">
            <span class="field-val">${Number(r.rcExpo ?? 0).toFixed(2)}</span>
          </div>
        </div>
      `;
    }).join('');

    container.querySelectorAll('input[type="range"]').forEach((input) => {
      input.addEventListener('input', () => {
        const axis = input.getAttribute('data-axis');
        const param = input.getAttribute('data-param');
        const num = Number(input.value);
        params.rates[axis][param] = num;
        if (param === 'centerSensitivity' && params.rates[axis].maxRate < num) {
          params.rates[axis].maxRate = num;
        }
        const valSpan = input.nextElementSibling;
        if (valSpan) valSpan.textContent = num % 1 === 0 ? String(num) : num.toFixed(2);
        const headVal = input.closest('.axis-param-group')?.querySelector('.axis-param-head .mono');
        if (headVal) headVal.textContent = `${Math.round(computeMaxRateDeg(params.rates[axis], params.rateType))}°/s`;
        activePreset = 'custom';
        syncPresetButtons();
        updateLegendMax();
        onParamsChange?.(clone(params));
        drawCurve();
      });
    });
  }

  function syncPresetButtons() {
    root.querySelectorAll('[data-preset]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.getAttribute('data-preset') === activePreset);
    });
  }

  function updateLegendMax() {
    const type = params.rateType || 'actual';
    root.querySelector('#max-rate-roll').textContent = String(Math.round(computeMaxRateDeg(params.rates.roll, type)));
    root.querySelector('#max-rate-pitch').textContent = String(Math.round(computeMaxRateDeg(params.rates.pitch, type)));
    root.querySelector('#max-rate-yaw').textContent = String(Math.round(computeMaxRateDeg(params.rates.yaw, type)));
  }

  function syncControls() {
    syncPresetButtons();
    root.querySelector('#btn-rate-actual').classList.toggle('is-active', params.rateType !== 'betaflight');
    root.querySelector('#btn-rate-bf').classList.toggle('is-active', params.rateType === 'betaflight');

    const dampPct = Math.round((params.dampingFeel ?? 0.25) * 100);
    root.querySelector('#slider-damping-feel').value = String(dampPct);
    root.querySelector('#val-damping-feel').textContent = `${dampPct}%`;

    const adv = params.dampingAdvanced || {};
    root.querySelector('#slider-adv-rot').value = String(adv.rotDampingScale ?? 1);
    root.querySelector('#val-adv-rot').textContent = `${Number(adv.rotDampingScale ?? 1).toFixed(2)}×`;
    root.querySelector('#slider-adv-drag').value = String(adv.linearDragScale ?? 1);
    root.querySelector('#val-adv-drag').textContent = `${Number(adv.linearDragScale ?? 1).toFixed(2)}×`;
    root.querySelector('#slider-adv-motor').value = String(adv.motorSmoothScale ?? 1);
    root.querySelector('#val-adv-motor').textContent = `${Number(adv.motorSmoothScale ?? 1).toFixed(2)}×`;
    root.querySelector('#slider-adv-dterm').value = String(adv.dTermScale ?? 1);
    root.querySelector('#val-adv-dterm').textContent = `${Number(adv.dTermScale ?? 1).toFixed(2)}×`;
    const derivedSmooth = adv.rcSmoothingMs !== null && adv.rcSmoothingMs !== undefined
      ? adv.rcSmoothingMs
      : Math.round((params.dampingFeel ?? 0.25) * 16);
    root.querySelector('#slider-adv-rcsmooth').value = String(derivedSmooth);
    root.querySelector('#val-adv-rcsmooth').textContent = `${Math.round(derivedSmooth)} ms`;

    root.querySelector('#slider-cam-fov').value = String(camCfg.fovDeg);
    root.querySelector('#val-cam-fov').textContent = `${camCfg.fovDeg}°`;
    root.querySelector('#slider-cam-tilt').value = String(camCfg.tiltDeg);
    root.querySelector('#val-cam-tilt').textContent = `${camCfg.tiltDeg}°`;
    root.querySelector('#toggle-cam-dynfov').checked = camCfg.dynamicFov;

    root.querySelector('#toggle-airmode').checked = params.airmode !== false;
    root.querySelector('#toggle-propwash').checked = params.propWashEnabled !== false;
    root.querySelectorAll('[data-fm]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.getAttribute('data-fm') === flightMode);
    });

    updateLegendMax();
  }

  function bindEvents() {
    const backdrop = root.querySelector('#modal-rates');
    const close = () => {
      if (!isOpen) return;
      isOpen = false;
      backdrop.hidden = true;
      onClose?.();
    };

    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) close();
    });

    root.querySelector('#btn-close-rates').addEventListener('click', close);
    root.querySelector('#btn-rates-done').addEventListener('click', close);

    root.querySelectorAll('[data-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.getAttribute('data-preset');
        const preset = FEEL_PRESETS[key];
        if (!preset) return;
        activePreset = key;
        params = {
          ...params,
          rateType: preset.rateType || params.rateType,
          rates: clone(preset.rates),
          dampingFeel: preset.dampingFeel,
          dampingAdvanced: clone(preset.dampingAdvanced),
          airmode: preset.airmode,
          propWashEnabled: preset.propWashEnabled,
          maxAngleDeg: preset.maxAngleDeg,
          thrustScale: preset.thrustScale ?? params.thrustScale,
        };
        renderAxisSliders();
        syncControls();
        onPresetChange?.(key, clone(params));
        onNotify?.(`${t('toastPresetApplied')}: ${t('preset' + key[0].toUpperCase() + key.slice(1))}`, 'ok');
        drawCurve();
      });
    });

    root.querySelector('#btn-rate-actual').addEventListener('click', () => {
      if (params.rateType === 'actual') return;
      params.rateType = 'actual';
      activePreset = 'custom';
      renderAxisSliders();
      syncControls();
      onParamsChange?.(clone(params));
      drawCurve();
    });

    root.querySelector('#btn-rate-bf').addEventListener('click', () => {
      if (params.rateType === 'betaflight') return;
      params.rateType = 'betaflight';
      activePreset = 'custom';
      renderAxisSliders();
      syncControls();
      onParamsChange?.(clone(params));
      drawCurve();
    });

    root.querySelector('#slider-damping-feel').addEventListener('input', (e) => {
      const val = Number(e.target.value) / 100;
      params.dampingFeel = val;
      root.querySelector('#val-damping-feel').textContent = `${e.target.value}%`;
      if (params.dampingAdvanced?.rcSmoothingMs === null) {
        const derived = Math.round(val * 16);
        root.querySelector('#slider-adv-rcsmooth').value = String(derived);
        root.querySelector('#val-adv-rcsmooth').textContent = `${derived} ms`;
      }
      activePreset = 'custom';
      syncPresetButtons();
      onParamsChange?.(clone(params));
    });

    const bindAdv = (id, valId, key, fmt) => {
      root.querySelector(id).addEventListener('input', (e) => {
        const num = Number(e.target.value);
        params.dampingAdvanced = params.dampingAdvanced || {};
        params.dampingAdvanced[key] = num;
        root.querySelector(valId).textContent = fmt(num);
        onParamsChange?.(clone(params));
      });
    };

    bindAdv('#slider-adv-rot', '#val-adv-rot', 'rotDampingScale', (v) => `${v.toFixed(2)}×`);
    bindAdv('#slider-adv-drag', '#val-adv-drag', 'linearDragScale', (v) => `${v.toFixed(2)}×`);
    bindAdv('#slider-adv-motor', '#val-adv-motor', 'motorSmoothScale', (v) => `${v.toFixed(2)}×`);
    bindAdv('#slider-adv-dterm', '#val-adv-dterm', 'dTermScale', (v) => `${v.toFixed(2)}×`);
    bindAdv('#slider-adv-rcsmooth', '#val-adv-rcsmooth', 'rcSmoothingMs', (v) => `${Math.round(v)} ms`);

    root.querySelector('#slider-cam-fov').addEventListener('input', (e) => {
      camCfg.fovDeg = Number(e.target.value);
      root.querySelector('#val-cam-fov').textContent = `${camCfg.fovDeg}°`;
      onCameraConfigChange?.({ ...camCfg });
    });

    root.querySelector('#slider-cam-tilt').addEventListener('input', (e) => {
      camCfg.tiltDeg = Number(e.target.value);
      root.querySelector('#val-cam-tilt').textContent = `${camCfg.tiltDeg}°`;
      onCameraConfigChange?.({ ...camCfg });
    });

    root.querySelector('#toggle-cam-dynfov').addEventListener('change', (e) => {
      camCfg.dynamicFov = e.target.checked;
      onCameraConfigChange?.({ ...camCfg });
    });

    root.querySelector('#toggle-airmode').addEventListener('change', (e) => {
      params.airmode = e.target.checked;
      onParamsChange?.(clone(params));
    });

    root.querySelector('#toggle-propwash').addEventListener('change', (e) => {
      params.propWashEnabled = e.target.checked;
      onParamsChange?.(clone(params));
    });

    root.querySelectorAll('[data-fm]').forEach((btn) => {
      btn.addEventListener('click', () => {
        flightMode = btn.getAttribute('data-fm');
        root.querySelectorAll('[data-fm]').forEach((b) => {
          b.classList.toggle('is-active', b.getAttribute('data-fm') === flightMode);
        });
        onFlightModeChange?.(flightMode);
      });
    });

    root.querySelector('#btn-rates-reset').addEventListener('click', () => {
      params = clone(DEFAULT_QUAD_PARAMS);
      activePreset = 'freestyle';
      renderAxisSliders();
      syncControls();
      onParamsChange?.(clone(params));
      drawCurve();
    });

    // Canvas hover readout
    canvas.addEventListener('pointermove', (e) => {
      const rect = canvas.getBoundingClientRect();
      const padL = 48;
      const padR = 16;
      const innerW = Math.max(1, rect.width - padL - padR);
      const frac = (e.clientX - rect.left - padL) / innerW;
      hoverStick = Math.max(-1, Math.min(1, frac * 2 - 1));
      updateHoverText();
      drawCurve();
    });

    canvas.addEventListener('pointerleave', () => {
      hoverStick = null;
      root.querySelector('#rates-hover-readout').textContent = '';
      drawCurve();
    });

    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        if (isOpen) drawCurve();
      });
      resizeObserver.observe(canvas.parentElement);
    }
  }

  function updateHoverText() {
    const out = root.querySelector('#rates-hover-readout');
    if (hoverStick === null) {
      out.textContent = '';
      return;
    }
    const type = params.rateType || 'actual';
    const r = Math.round(evaluateRateDegPerSec(hoverStick, params.rates.roll, type));
    const p = Math.round(evaluateRateDegPerSec(hoverStick, params.rates.pitch, type));
    const y = Math.round(evaluateRateDegPerSec(hoverStick, params.rates.yaw, type));
    out.textContent = `${Math.round(hoverStick * 100)}% · R ${r} / P ${p} / Y ${y} °/s`;
  }

  function drawCurve() {
    if (!canvas || !ctx) return;
    const rect = canvas.parentElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.floor(rect.width);
    const h = Math.floor(rect.height);
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
      canvas.width = w * dpr;
      canvas.height = h * dpr;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Clear with deep slate canvas surface
    ctx.fillStyle = 'hsl(220, 18%, 8%)';
    ctx.fillRect(0, 0, w, h);

    const padL = 48;
    const padR = 16;
    const padT = 18;
    const padB = 28;
    const plotW = Math.max(10, w - padL - padR);
    const plotH = Math.max(10, h - padT - padB);

    const type = params.rateType || 'actual';
    const rawMax = Math.max(
      computeMaxRateDeg(params.rates.roll, type),
      computeMaxRateDeg(params.rates.pitch, type),
      computeMaxRateDeg(params.rates.yaw, type),
      400
    );
    const maxY = Math.ceil(rawMax / 200) * 200;

    const xOf = (stick) => padL + ((stick + 1) * 0.5) * plotW;
    const yOf = (dps) => padT + ((maxY - dps) / (2 * maxY)) * plotH;

    // Subtle hairline reference lines
    ctx.strokeStyle = 'hsla(216, 20%, 82%, 0.10)';
    ctx.lineWidth = 1;
    ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = 'hsl(215, 12%, 56%)';

    const ySteps = [-maxY, -maxY / 2, 0, maxY / 2, maxY];
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (const v of ySteps) {
      const yy = Math.round(yOf(v)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(padL, yy);
      ctx.lineTo(w - padR, yy);
      ctx.stroke();
      ctx.fillText(`${Math.round(v)}`, padL - 7, yy);
    }

    const xSteps = [-1, -0.5, 0, 0.5, 1];
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (const s of xSteps) {
      const xx = Math.round(xOf(s)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(xx, padT);
      ctx.lineTo(xx, h - padB);
      ctx.stroke();
      ctx.fillText(`${Math.round(s * 100)}%`, xx, h - padB + 8);
    }

    // Stronger center axes
    ctx.strokeStyle = 'hsla(216, 20%, 82%, 0.22)';
    ctx.beginPath();
    ctx.moveTo(xOf(0), padT);
    ctx.lineTo(xOf(0), h - padB);
    ctx.moveTo(padL, yOf(0));
    ctx.lineTo(w - padR, yOf(0));
    ctx.stroke();

    // Plot Roll, Pitch, Yaw curves
    for (const axis of ['yaw', 'pitch', 'roll']) {
      const pts = sampleRateCurve(params.rates[axis], type, 101);
      ctx.strokeStyle = AXIS_COLORS[axis];
      ctx.lineWidth = 2;
      ctx.lineJoin = 'round';
      ctx.beginPath();
      for (let i = 0; i < pts.length; i++) {
        const px = xOf(pts[i].stick);
        const py = yOf(Math.max(-maxY, Math.min(maxY, pts[i].dps)));
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
    }

    // Hover crosshair guide
    if (hoverStick !== null) {
      const hx = xOf(hoverStick);
      ctx.strokeStyle = 'hsla(38, 92%, 56%, 0.45)';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(hx, padT);
      ctx.lineTo(hx, h - padB);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Live controller deflection dots
    for (const axis of ['roll', 'pitch', 'yaw']) {
      const stickVal = Math.max(-1, Math.min(1, lastSticks[axis] || 0));
      const dpsVal = evaluateRateDegPerSec(stickVal, params.rates[axis], type);
      const dx = xOf(stickVal);
      const dy = yOf(Math.max(-maxY, Math.min(maxY, dpsVal)));

      ctx.beginPath();
      ctx.arc(dx, dy, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = AXIS_COLORS[axis];
      ctx.fill();
      ctx.strokeStyle = 'hsl(220, 18%, 8%)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }

  function updateSticks(controlFrame) {
    if (!isOpen || !controlFrame) return;
    lastSticks.roll = controlFrame.roll ?? 0;
    lastSticks.pitch = controlFrame.pitch ?? 0;
    lastSticks.yaw = controlFrame.yaw ?? 0;
    drawCurve();
  }

  function setFlightMode(mode) {
    flightMode = mode;
    root.querySelectorAll('[data-fm]').forEach((b) => {
      b.classList.toggle('is-active', b.getAttribute('data-fm') === flightMode);
    });
  }

  function getActivePresetKey() {
    return activePreset;
  }

  function open() {
    isOpen = true;
    root.querySelector('#modal-rates').hidden = false;
    syncControls();
    requestAnimationFrame(drawCurve);
  }

  function close() {
    isOpen = false;
    root.querySelector('#modal-rates').hidden = true;
  }

  function refreshLocale() {
    applyTranslations(root);
    renderAxisSliders();
    syncControls();
    if (isOpen) drawCurve();
  }

  function dispose() {
    resizeObserver?.disconnect();
  }

  render();

  return {
    open,
    close,
    isOpen: () => isOpen,
    updateSticks,
    setFlightMode,
    getActivePresetKey,
    refreshLocale,
    dispose,
  };
}
