// Interactive 60s Controller Calibration Wizard Modal

import { t, applyTranslations, getLocale } from '../i18n/i18n.js';
import {
  AXIS_STEPS,
  CALIBRATION_STEPS,
  DEFAULT_PROFILE,
  applyAxisCalibration,
} from '../input/calibration.js';
import { createPocketDiagram } from './pocketDiagram.js';

// Locale-aware fallback so new keys render sensibly before translations.js ships them.
function tf(key, zh, en) {
  return t(key, getLocale() === 'en' ? en : zh);
}

// ---- Pocket tracker mapping helpers ----------------------------------------
// EdgeTX USB-joystick / ELRS default channel order on the Pocket: CH5..CH8 = SA, SB, SC, SD.
const AXIS_TO_SWITCH = { 4: 'SA', 5: 'SB', 6: 'SC', 7: 'SD' };
const SWITCH_TO_AXIS = { SA: 4, SB: 5, SC: 6, SD: 7 };
const SWITCH_KIND = { SA: '2pos', SB: '3pos', SC: '3pos', SD: '2pos', SE: 'momentary' };
const FN_DEFAULT_SWITCH = { arm: 'SA', mode: 'SB', reset: 'SE' };
const SWITCH_STEP_FN = { arm_switch: 'arm', mode_switch: 'mode', reset_switch: 'reset' };
const FLIGHT_MODE_POS = { acro: 0, angle: 1, horizon: 2 };
const LCD_STEP_TAG = {
  throttle: 'THR', roll: 'ROLL', pitch: 'PITCH', yaw: 'YAW',
  arm_switch: 'ARM', mode_switch: 'MODE', reset_switch: 'RESET', verify: 'VERIFY',
};
const STICK_TARGET_DESC = {
  throttle: 'L-STICK ↕', yaw: 'L-STICK ↔', pitch: 'R-STICK ↕', roll: 'R-STICK ↔', verify: 'L + R STICKS',
};

function readButton(b) {
  if (b === null || b === undefined) return null;
  if (typeof b === 'object') return Boolean(b.pressed || (Number(b.value) > 0.5));
  if (typeof b === 'number') return b > 0.5;
  return Boolean(b);
}

/** Resolve the mapping each switch function would use right now (draft + live detection). */
function resolveSwitchMappings(calState) {
  const draft = calState.mappingPreview?.draftProfile || DEFAULT_PROFILE;
  const mp = calState.mappingPreview || {};
  const out = {};
  for (const fn of ['arm', 'mode', 'reset']) {
    const cfg = { ...(draft.switches?.[fn] || DEFAULT_PROFILE.switches[fn]) };
    if (SWITCH_STEP_FN[calState.step] === fn) {
      if (mp.detectedType === 'button' && Number.isInteger(mp.buttonIndex)) {
        cfg.type = 'button';
        cfg.buttonIndex = mp.buttonIndex;
      } else if (Number.isInteger(calState.detectedAxis)) {
        cfg.type = 'axis';
        cfg.index = calState.detectedAxis;
        cfg.buttonIndex = null;
      }
    }
    let phys;
    if (cfg.type === 'button' && Number.isInteger(cfg.buttonIndex)) phys = 'SE';
    else if (AXIS_TO_SWITCH[cfg.index]) phys = AXIS_TO_SWITCH[cfg.index];
    else phys = FN_DEFAULT_SWITCH[fn];
    out[fn] = { cfg, phys };
  }
  return out;
}

/**
 * Stick values for the tracker. Axis steps blend the draft profile with the axis that is
 * being detected right now (before nextStep() commits it); verify uses calibrated output.
 */
function computeStickValues(calState, rawAxes, controlFrame) {
  const mp = calState.mappingPreview || {};
  if (calState.step === 'verify') {
    const p = mp.previewControl || controlFrame || {};
    return {
      throttle: p.throttle ?? controlFrame?.throttle ?? 0,
      yaw: p.yaw ?? controlFrame?.yaw ?? 0,
      roll: p.roll ?? controlFrame?.roll ?? 0,
      pitch: p.pitch ?? controlFrame?.pitch ?? 0,
    };
  }

  const draft = mp.draftProfile || DEFAULT_PROFILE;
  const curIdx = Number.isInteger(calState.stepIndex) ? calState.stepIndex : 0;
  const detected = Number.isInteger(calState.detectedAxis) ? calState.detectedAxis : null;
  const isAxisStep = AXIS_STEPS.includes(calState.step);
  const committed = new Set();
  for (const key of AXIS_STEPS) {
    if (CALIBRATION_STEPS.indexOf(key) < curIdx) committed.add(draft.axes[key].index);
  }

  const out = {};
  for (const key of AXIS_STEPS) {
    const isThr = key === 'throttle';
    let cfg = draft.axes[key];
    const stepPos = CALIBRATION_STEPS.indexOf(key);

    if (key === calState.step && detected !== null) {
      // Live-detected axis: use tracked bounds once a meaningful sweep exists.
      const span = Number(mp.max) - Number(mp.min);
      const wide = Number.isFinite(span) && span >= 1.2;
      cfg = {
        ...cfg,
        index: detected,
        min: wide ? mp.min : -1,
        center: wide ? mp.center : 0,
        max: wide ? mp.max : 1,
        inverted: Boolean(calState.inverted),
        deadzone: Number.isFinite(mp.deadzone) ? mp.deadzone : cfg.deadzone,
      };
    } else if (isAxisStep && stepPos >= curIdx) {
      // Not yet calibrated: don't let a stick mirror an axis that belongs to another stick.
      const collides = (detected !== null && cfg.index === detected) || committed.has(cfg.index);
      if (collides) {
        out[key] = 0;
        continue;
      }
    }

    const raw = rawAxes[cfg.index];
    if (Number.isFinite(raw)) {
      out[key] = applyAxisCalibration(raw, cfg, isThr);
    } else {
      out[key] = Number.isFinite(controlFrame?.[key]) ? controlFrame[key] : 0;
    }
  }
  return out;
}

function axisToSwitchPos(kind, v) {
  if (kind === '3pos') return v < -0.33 ? 0 : v > 0.33 ? 2 : 1;
  if (kind === 'momentary') return v > 0 ? 1 : 0;
  return v > 0 ? 2 : 0; // 2-pos: up (0) / down (2)
}

const STEP_META = {
  throttle: { labelKey: 'calStepThrottle', promptKey: 'calPromptThrottle', isAxis: true },
  roll: { labelKey: 'calStepRoll', promptKey: 'calPromptRoll', isAxis: true },
  pitch: { labelKey: 'calStepPitch', promptKey: 'calPromptPitch', isAxis: true },
  yaw: { labelKey: 'calStepYaw', promptKey: 'calPromptYaw', isAxis: true },
  arm_switch: { labelKey: 'calStepArm', promptKey: 'calPromptArm', isAxis: false },
  mode_switch: { labelKey: 'calStepMode', promptKey: 'calPromptMode', isAxis: false },
  reset_switch: { labelKey: 'calStepReset', promptKey: 'calPromptReset', isAxis: false },
  verify: { labelKey: 'calStepVerify', promptKey: 'calPromptVerify', isAxis: false },
};

const ALL_STEPS = Object.keys(STEP_META);

export function createCalibrationWizard({ root, hub, onNotify, onProfileSaved, onClose }) {
  let isOpen = false;
  let lastRawAxes = [];
  let lastRawButtons = [];
  let lastControlFrame = null;
  let lastCalState = null;
  let lastStepperKey = '';
  let pocket = null;
  let resetPulseUntil = 0;
  let lastTargetText = '';

  function render() {
    root.innerHTML = `
      <div id="modal-calibrate" class="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="cal-modal-title" hidden>
        <div class="modal-panel modal-panel--cal">
          <div class="modal-header">
            <div>
              <h2 id="cal-modal-title" class="modal-title" data-i18n="calTitle">60 秒遙控器校正精靈</h2>
              <p class="modal-subtitle" data-i18n="calSubtitle"></p>
            </div>
            <button id="btn-close-calibrate" type="button" class="btn btn-icon btn-ghost" data-i18n-aria="btnClose" aria-label="Close">×</button>
          </div>

          <div class="modal-body">
            <div id="cal-stepper" class="cal-stepper" aria-label="Calibration progress"></div>

            <div class="cal-layout">
            <aside class="cal-pocket-col" aria-labelledby="cal-pocket-title">
              <div class="cal-pocket-head">
                <span id="cal-pocket-title" class="section-heading"></span>
                <span id="cal-pocket-target" class="cal-pocket-target"></span>
              </div>
              <div id="cal-pocket" class="cal-pocket"></div>
              <p id="cal-pocket-caption" class="inline-note cal-pocket-caption"></p>
            </aside>

            <div class="cal-main-col">
            <div class="cal-stage">
              <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap;">
                <div>
                  <h3 id="cal-step-title" class="cal-prompt-title"></h3>
                  <p id="cal-step-desc" class="cal-prompt-desc"></p>
                </div>
                <span id="cal-detected-chip" class="chip chip-off"></span>
              </div>

              <p id="cal-no-hw-note" class="inline-note inline-note--warn" data-i18n="calNoHardwareTip" hidden></p>

              <!-- Axis / switch controls -->
              <div id="cal-step-controls" class="section-block" style="gap:10px;">
                <label class="switch-label" for="cal-toggle-invert">
                  <span data-i18n="calInvertToggle">反轉此軸極性</span>
                  <input id="cal-toggle-invert" type="checkbox" class="switch-input">
                </label>

                <div id="cal-deadzone-row" class="range-row">
                  <label class="field-label" for="cal-slider-deadzone" data-i18n="calDeadzoneLabel">中心死區</label>
                  <input id="cal-slider-deadzone" type="range" class="range-input range-input--amber" min="0" max="20" step="0.5" value="0.8">
                  <span id="cal-val-deadzone" class="field-val">0.8%</span>
                </div>
              </div>

              <!-- Live raw axes -->
              <div id="cal-axes-wrap" class="section-block" style="gap:8px;">
                <div class="section-heading" data-i18n="calRawTitle">即時原始軸訊號</div>
                <div id="cal-axes-list" class="cal-axes-list"></div>
              </div>

              <!-- Verify Dual Virtual Gimbals -->
              <div id="cal-verify-wrap" class="cal-gimbals-verify" hidden>
                <div class="gimbal-box-wrap">
                  <div class="gimbal-box">
                    <div id="cal-gimbal-left-dot" class="gimbal-dot"></div>
                  </div>
                  <span class="gimbal-caption" data-i18n="calLeftGimbal">左搖桿 (THR / YAW)</span>
                </div>
                <div class="gimbal-box-wrap">
                  <div class="gimbal-box">
                    <div id="cal-gimbal-right-dot" class="gimbal-dot"></div>
                  </div>
                  <span class="gimbal-caption" data-i18n="calRightGimbal">右搖桿 (PIT / ROL)</span>
                </div>
              </div>
            </div>

            <!-- Profile JSON management -->
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <button id="btn-cal-export" type="button" class="btn btn-secondary btn-sm" data-i18n="calBtnExport"></button>
              <button id="btn-cal-import" type="button" class="btn btn-secondary btn-sm" data-i18n="calBtnImport"></button>
              <button id="btn-cal-reset-profile" type="button" class="btn btn-ghost btn-sm" data-i18n="calBtnResetProfile"></button>
              <input id="input-cal-import-file" type="file" accept="application/json,.json" hidden>
            </div>
            </div>
            </div>
          </div>

          <div class="modal-footer">
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <button id="btn-cal-cancel" type="button" class="btn btn-ghost btn-sm" data-i18n="btnCancel"></button>
              <button id="btn-cal-skip-switches" type="button" class="btn btn-secondary btn-sm" data-i18n="calBtnSkipSwitches"></button>
            </div>
            <div style="display:flex;gap:8px;">
              <button id="btn-cal-next" type="button" class="btn btn-primary btn-sm" data-i18n="calBtnNext"></button>
              <button id="btn-cal-finish" type="button" class="btn btn-primary btn-sm" data-i18n="calBtnFinish" hidden></button>
            </div>
          </div>
        </div>
      </div>
    `;

    applyTranslations(root);
    mountPocket();
    renderPocketCopy();
    bindEvents();
  }

  function mountPocket() {
    pocket?.destroy();
    const host = root.querySelector('#cal-pocket');
    pocket = host ? createPocketDiagram(host) : null;
  }

  function renderPocketCopy() {
    const titleEl = root.querySelector('#cal-pocket-title');
    const capEl = root.querySelector('#cal-pocket-caption');
    if (titleEl) titleEl.textContent = tf('calPocketTitle', 'RadioMaster Pocket 即時追蹤', 'RadioMaster Pocket live tracker');
    if (capEl) {
      capEl.textContent = tf(
        'calPocketCaption',
        'Mode 2：左搖桿＝油門／偏航，右搖桿＝俯仰／橫滾。琥珀色圈標示本步驟要操作的搖桿或開關。',
        'Mode 2: left stick = throttle / yaw, right stick = pitch / roll. The amber ring marks the control to move in this step.',
      );
    }
    lastTargetText = '';
  }

  function bindEvents() {
    const backdrop = root.querySelector('#modal-calibrate');
    const cancelAndClose = () => {
      if (!isOpen) return;
      isOpen = false;
      hub.calibration.cancel();
      backdrop.hidden = true;
      onClose?.();
    };

    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) cancelAndClose();
    });

    root.querySelector('#btn-close-calibrate').addEventListener('click', cancelAndClose);
    root.querySelector('#btn-cal-cancel').addEventListener('click', cancelAndClose);

    root.querySelector('#btn-cal-next').addEventListener('click', () => {
      const nextState = hub.calibration.nextStep();
      renderStepState(nextState);
    });

    root.querySelector('#btn-cal-skip-switches').addEventListener('click', () => {
      const nextState = hub.calibration.skipSwitches();
      renderStepState(nextState);
    });

    root.querySelector('#btn-cal-finish').addEventListener('click', () => {
      const saved = hub.calibration.finishAndSave();
      isOpen = false;
      backdrop.hidden = true;
      onProfileSaved?.(saved);
      onNotify?.(t('calSavedOk'), 'ok');
      onClose?.();
    });

    root.querySelector('#cal-toggle-invert').addEventListener('change', (e) => {
      const st = hub.calibration.getState();
      if (typeof hub.calibration.toggleInvert === 'function') {
        const updated = hub.calibration.toggleInvert();
        renderStepState(updated);
      } else {
        const step = st.step;
        if (['throttle', 'roll', 'pitch', 'yaw'].includes(step)) {
          hub.updateProfile({ axes: { [step]: { inverted: e.target.checked } } });
        } else if (step.endsWith('_switch')) {
          const swKey = step.replace('_switch', '');
          hub.updateProfile({ switches: { [swKey]: { inverted: e.target.checked } } });
        }
      }
    });

    root.querySelector('#cal-slider-deadzone').addEventListener('input', (e) => {
      const pct = Number(e.target.value);
      const val = pct / 100;
      root.querySelector('#cal-val-deadzone').textContent = `${pct.toFixed(1)}%`;
      const st = hub.calibration.getState();
      if (typeof hub.calibration.setDeadzone === 'function') {
        hub.calibration.setDeadzone(val);
      } else if (['throttle', 'roll', 'pitch', 'yaw'].includes(st.step)) {
        hub.updateProfile({ axes: { [st.step]: { deadzone: val } } });
      }
    });

    root.querySelector('#btn-cal-export').addEventListener('click', () => {
      const json = hub.exportProfileJson();
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'apexline-fpv-controller-profile.json';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });

    const fileInput = root.querySelector('#input-cal-import-file');
    root.querySelector('#btn-cal-import').addEventListener('click', () => {
      fileInput.value = '';
      fileInput.click();
    });

    fileInput.addEventListener('change', async () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        hub.importProfileJson(text);
        onProfileSaved?.(hub.getProfile());
        onNotify?.(t('calImportedOk'), 'ok');
        renderStepState(hub.calibration.getState());
      } catch {
        onNotify?.(t('calImportedErr'), 'err');
      }
    });

    root.querySelector('#btn-cal-reset-profile').addEventListener('click', () => {
      const fresh = hub.resetProfile();
      onProfileSaved?.(fresh);
      onNotify?.(t('calProfileResetOk'), 'ok');
      renderStepState(hub.calibration.getState());
    });
  }

  function renderStepState(calState) {
    if (!calState) return;
    lastCalState = calState;
    const step = calState.step || 'throttle';
    const meta = STEP_META[step] || STEP_META.throttle;
    const isVerify = step === 'verify';

    // Stepper progress pips (rebuilt only when the step changes; update() runs every frame)
    const stepper = root.querySelector('#cal-stepper');
    const stepperKey = `${calState.stepIndex}|${getLocale()}`;
    if (stepperKey !== lastStepperKey) {
      lastStepperKey = stepperKey;
      stepper.innerHTML = ALL_STEPS.map((name, idx) => {
        const cls = idx < calState.stepIndex ? 'is-done' : idx === calState.stepIndex ? 'is-current' : '';
        return `<div class="cal-step-pip ${cls}" title="${t(STEP_META[name].labelKey)}"></div>`;
      }).join('');
    }

    root.querySelector('#cal-step-title').textContent = `${calState.stepIndex + 1}/${calState.totalSteps} · ${t(meta.labelKey)}`;
    root.querySelector('#cal-step-desc').textContent = t(meta.promptKey);

    const chip = root.querySelector('#cal-detected-chip');
    const mp = calState.mappingPreview || {};
    if (isVerify) {
      chip.className = 'chip chip-ok';
      chip.textContent = t('statusReady');
    } else if (mp.detectedType === 'button' && mp.buttonIndex !== null && mp.buttonIndex !== undefined) {
      chip.className = 'chip chip-ok';
      chip.textContent = `${t('calDetectedAxis')}: BTN ${mp.buttonIndex}`;
    } else if (calState.detectedAxis !== null && calState.detectedAxis !== undefined) {
      chip.className = 'chip chip-ok';
      chip.textContent = `${t('calDetectedAxis')}: CH${calState.detectedAxis + 1}`;
    } else {
      chip.className = 'chip chip-off';
      chip.textContent = `${t('calDetectedAxis')}: ${t('calAxisNone')}`;
    }

    root.querySelector('#cal-step-controls').hidden = isVerify;
    root.querySelector('#cal-deadzone-row').hidden = !meta.isAxis;
    root.querySelector('#cal-axes-wrap').hidden = isVerify;
    root.querySelector('#cal-verify-wrap').hidden = !isVerify;

    const invEl = root.querySelector('#cal-toggle-invert');
    if (invEl && document.activeElement !== invEl) {
      invEl.checked = Boolean(calState.inverted);
    }

    const dzEl = root.querySelector('#cal-slider-deadzone');
    const dzValEl = root.querySelector('#cal-val-deadzone');
    if (meta.isAxis && typeof mp.deadzone === 'number' && document.activeElement !== dzEl) {
      const pct = mp.deadzone * 100;
      dzEl.value = String(pct.toFixed(1));
      dzValEl.textContent = `${pct.toFixed(1)}%`;
    }

    const skipBtn = root.querySelector('#btn-cal-skip-switches');
    const nextBtn = root.querySelector('#btn-cal-next');
    const finishBtn = root.querySelector('#btn-cal-finish');

    skipBtn.hidden = isVerify || step === 'reset_switch';
    nextBtn.hidden = isVerify;
    finishBtn.hidden = !isVerify;

    syncPocket(calState, lastRawAxes, lastRawButtons, lastControlFrame);
  }

  function syncPocket(calState, rawAxes, rawButtons, controlFrame) {
    if (!pocket || !calState) return;
    const step = calState.step || 'throttle';
    const swMap = resolveSwitchMappings(calState);
    const fn = SWITCH_STEP_FN[step];
    const hlTarget = fn ? swMap[fn].phys : step;
    pocket.setHighlight(hlTarget);

    const targetEl = root.querySelector('#cal-pocket-target');
    if (targetEl) {
      const targetText = fn
        ? `${hlTarget} · ${(SWITCH_KIND[hlTarget] || 'switch').toUpperCase()}`
        : (STICK_TARGET_DESC[step] || '');
      if (targetText !== lastTargetText) {
        lastTargetText = targetText;
        targetEl.textContent = targetText;
      }
    }

    const sticks = computeStickValues(calState, rawAxes, controlFrame);
    const switches = { SA: 0, SB: 0, SC: 0, SD: 0, SE: 0 };

    // Read physical shoulder axes directly when present (CH5..CH8 = SA..SD)
    for (const [phys, idx] of Object.entries(SWITCH_TO_AXIS)) {
      if (Number.isFinite(rawAxes[idx])) {
        switches[phys] = axisToSwitchPos(SWITCH_KIND[phys], rawAxes[idx]);
      }
    }

    // Overlay mapped arm / mode / reset functions (supports rawButtons, custom axes, and keyboard fallback)
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (controlFrame?.resetTriggered) {
      resetPulseUntil = now + 350;
    }

    for (const swFn of ['arm', 'mode', 'reset']) {
      const { cfg, phys } = swMap[swFn];
      const kind = SWITCH_KIND[phys] || '2pos';
      if (cfg.type === 'button' && Number.isInteger(cfg.buttonIndex)) {
        const pressed = readButton(rawButtons[cfg.buttonIndex]);
        if (pressed !== null) {
          const active = cfg.inverted ? !pressed : pressed;
          switches[phys] = active ? (kind === 'momentary' ? 1 : 2) : 0;
          continue;
        }
      } else if (Number.isInteger(cfg.index) && Number.isFinite(rawAxes[cfg.index])) {
        const v = (cfg.inverted ? -1 : 1) * rawAxes[cfg.index];
        switches[phys] = axisToSwitchPos(kind, v);
        continue;
      }

      if (swFn === 'arm' && typeof controlFrame?.armed === 'boolean') {
        switches[phys] = controlFrame.armed ? 2 : 0;
      } else if (swFn === 'mode' && controlFrame?.flightMode in FLIGHT_MODE_POS) {
        switches[phys] = FLIGHT_MODE_POS[controlFrame.flightMode];
      } else if (swFn === 'reset' && now < resetPulseUntil) {
        switches[phys] = kind === 'momentary' ? 1 : 2;
      }
    }

    // S1 rotary pot on CH9 (index 8) when available
    const pot = Number.isFinite(rawAxes[8]) ? Math.max(-1, Math.min(1, rawAxes[8])) : 0;

    pocket.update({
      sticks,
      switches,
      pot,
      title: LCD_STEP_TAG[step] || 'CAL',
    });
  }

  function updateRawAxes(rawAxes, detectedAxis) {
    const list = root.querySelector('#cal-axes-list');
    if (!list) return;
    const count = Math.min(Math.max(rawAxes.length, 4), 10);
    if (list.children.length !== count) {
      list.innerHTML = Array.from({ length: count }, (_, i) => `
        <div class="cal-axis-row" data-axis-idx="${i}">
          <span>CH${i + 1}</span>
          <div class="cal-axis-track">
            <div class="cal-axis-center"></div>
            <div class="cal-axis-fill" style="left:50%;width:0%;"></div>
          </div>
          <span class="cal-axis-val" style="text-align:right;">0.00</span>
        </div>
      `).join('');
    }

    for (let i = 0; i < count; i++) {
      const row = list.children[i];
      const v = Number.isFinite(rawAxes[i]) ? Math.max(-1, Math.min(1, rawAxes[i])) : 0;
      const isDet = detectedAxis === i;
      row.classList.toggle('is-detected', isDet);
      const fill = row.querySelector('.cal-axis-fill');
      const valEl = row.querySelector('.cal-axis-val');
      if (v >= 0) {
        fill.style.left = '50%';
        fill.style.width = `${(v * 50).toFixed(1)}%`;
      } else {
        const w = -v * 50;
        fill.style.left = `${(50 - w).toFixed(1)}%`;
        fill.style.width = `${w.toFixed(1)}%`;
      }
      valEl.textContent = v.toFixed(2);
    }
  }

  function update({ rawAxes, rawButtons, controlFrame, diagnostics } = {}) {
    if (!isOpen) return;
    lastRawAxes = rawAxes || [];
    lastRawButtons = rawButtons || [];
    lastControlFrame = controlFrame || null;
    const calState = hub.calibration.getState();
    const noHwNote = root.querySelector('#cal-no-hw-note');
    if (noHwNote) {
      noHwNote.hidden = diagnostics?.source !== 'keyboard';
    }

    renderStepState(calState);

    if (calState.step === 'verify') {
      const preview = calState.mappingPreview?.previewControl || controlFrame;
      const thr = preview?.throttle ?? controlFrame?.throttle ?? 0;
      const yaw = preview?.yaw ?? controlFrame?.yaw ?? 0;
      const roll = preview?.roll ?? controlFrame?.roll ?? 0;
      const pitch = preview?.pitch ?? controlFrame?.pitch ?? 0;

      const leftDot = root.querySelector('#cal-gimbal-left-dot');
      const rightDot = root.querySelector('#cal-gimbal-right-dot');
      if (leftDot) {
        leftDot.style.left = `${((yaw + 1) * 50).toFixed(1)}%`;
        leftDot.style.top = `${((1 - thr) * 100).toFixed(1)}%`;
      }
      if (rightDot) {
        rightDot.style.left = `${((roll + 1) * 50).toFixed(1)}%`;
        rightDot.style.top = `${((1 - pitch) * 50).toFixed(1)}%`;
      }
    } else {
      updateRawAxes(lastRawAxes, calState.detectedAxis);
    }
  }

  function open() {
    isOpen = true;
    lastRawButtons = [];
    lastStepperKey = '';
    resetPulseUntil = 0;
    root.querySelector('#modal-calibrate').hidden = false;
    const st = hub.calibration.start();
    renderStepState(st);
  }

  function close() {
    if (!isOpen) return;
    isOpen = false;
    hub.calibration.cancel();
    root.querySelector('#modal-calibrate').hidden = true;
  }

  function refreshLocale() {
    applyTranslations(root);
    renderPocketCopy();
    if (lastCalState) renderStepState(lastCalState);
  }

  render();

  return {
    open,
    close,
    isOpen: () => isOpen,
    update,
    refreshLocale,
  };
}
