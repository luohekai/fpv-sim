// Interactive 60s Controller Calibration Wizard Modal

import { t, applyTranslations } from '../i18n/i18n.js';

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
  let lastCalState = null;

  function render() {
    root.innerHTML = `
      <div id="modal-calibrate" class="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="cal-modal-title" hidden>
        <div class="modal-panel">
          <div class="modal-header">
            <div>
              <h2 id="cal-modal-title" class="modal-title" data-i18n="calTitle">60 秒遙控器校正精靈</h2>
              <p class="modal-subtitle" data-i18n="calSubtitle"></p>
            </div>
            <button id="btn-close-calibrate" type="button" class="btn btn-icon btn-ghost" data-i18n-aria="btnClose" aria-label="Close">×</button>
          </div>

          <div class="modal-body">
            <div id="cal-stepper" class="cal-stepper" aria-label="Calibration progress"></div>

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
    bindEvents();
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

    // Stepper progress pips
    const stepper = root.querySelector('#cal-stepper');
    stepper.innerHTML = ALL_STEPS.map((name, idx) => {
      const cls = idx < calState.stepIndex ? 'is-done' : idx === calState.stepIndex ? 'is-current' : '';
      return `<div class="cal-step-pip ${cls}" title="${t(STEP_META[name].labelKey)}"></div>`;
    }).join('');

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

  function update({ rawAxes, controlFrame, diagnostics }) {
    if (!isOpen) return;
    lastRawAxes = rawAxes || [];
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
