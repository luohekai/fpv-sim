// Betaflight-style FPV OSD + Draggable Virtual Dual Gimbals

import { t, getLocale, applyTranslations } from '../i18n/i18n.js';

function formatTimer(sec) {
  const safe = Math.max(0, Number(sec) || 0);
  const mins = Math.floor(safe / 60);
  const rem = safe - mins * 60;
  return `${String(mins).padStart(2, '0')}:${rem.toFixed(1).padStart(4, '0')}`;
}

function formatDistance(m) {
  const d = Math.max(0, Number(m) || 0);
  if (d >= 1000) return `${(d / 1000).toFixed(d >= 10000 ? 0 : 1)}km`;
  return `${Math.round(d)}m`;
}

function formatLap(sec) {
  if (typeof sec !== 'number' || !Number.isFinite(sec) || sec <= 0) return '--.--';
  return `${sec.toFixed(2)}s`;
}

export function createOsdRenderer({ osdRoot, virtualGimbalsRoot, hub, initialOsd }) {
  let config = {
    opacity: typeof initialOsd?.opacity === 'number' ? initialOsd.opacity : 0.92,
    showHorizon: initialOsd?.showHorizon !== false,
    showSticks: initialOsd?.showSticks !== false,
    virtualSticks: initialOsd?.virtualSticks || 'auto',
  };

  let visible = false;
  let gateFlashUntilMs = 0;
  let gateFlashText = '';
  let gateFlashRecord = false;

  // Virtual stick states (left vertical = throttle mapped -1..+1 where -1 = 0% throttle)
  const leftStick = { x: 0, y: -1, activePointer: null };
  const rightStick = { x: 0, y: 0, activePointer: null };

  const els = {};

  function buildDom() {
    osdRoot.innerHTML = `
      <div class="osd-safe">
        <div class="osd-top-left">
          <div class="osd-row">
            <span id="osd-mode" class="osd-value-lg">ACRO</span>
            <span id="osd-source" class="osd-label">KB</span>
          </div>
          <div class="osd-row">
            <span class="osd-label" data-i18n="osdLq">LQ</span>
            <span id="osd-lq" class="osd-value">100%</span>
          </div>
          <div class="osd-row">
            <span class="osd-label" data-i18n="osdThr">THR</span>
            <span id="osd-thr" class="osd-value">0%</span>
          </div>
        </div>

        <div class="osd-top-center">
          <div id="osd-race-box" class="osd-race-box" hidden>
            <div class="osd-row">
              <span id="osd-lap" class="osd-race-lap">LAP 1/3</span>
              <span id="osd-gate" class="osd-label">GATE 1/8</span>
            </div>
            <div id="osd-race-time" class="osd-race-time">00:00.0</div>
          </div>
          <div id="osd-free-timer" class="osd-value">00:00.0</div>
          <div id="osd-landmark" class="osd-landmark" hidden>
            <span class="osd-landmark-tag" data-i18n="osdLandmarkTag">FCU</span>
            <span id="osd-landmark-name" class="osd-landmark-name"></span>
            <span id="osd-landmark-dist" class="osd-landmark-dist"></span>
          </div>
        </div>

        <div class="osd-top-right">
          <div id="osd-battery-row" class="osd-row">
            <span id="osd-voltage" class="osd-value-lg">25.2V</span>
            <span id="osd-cell" class="osd-label">4.20V</span>
          </div>
          <div class="osd-row">
            <span id="osd-mah" class="osd-value">0</span>
            <span class="osd-label">mAh</span>
          </div>
          <div id="osd-best-row" class="osd-row" hidden>
            <span class="osd-label" data-i18n="osdBest">BEST</span>
            <span id="osd-best" class="osd-value">--.--</span>
          </div>
        </div>

        <div class="osd-center">
          <div id="osd-horizon" class="osd-horizon">
            <div class="osd-horizon-line">
              <span class="osd-horizon-tick"></span>
              <span class="osd-horizon-tick"></span>
            </div>
          </div>
          <div class="osd-crosshair"></div>
        </div>

        <div id="osd-gate-flash" class="osd-gate-flash" hidden></div>

        <div class="osd-status-center">
          <div id="osd-arm-state" class="osd-arm-state osd-arm-state--disarmed" data-i18n="osdDisarmed">DISARMED</div>
          <div id="osd-warning" class="osd-warning" hidden></div>
          <div id="osd-roam-badge" class="osd-roam-badge" data-i18n="osdRoamBadge" hidden>ROAM</div>
          <div id="osd-roam-hint" class="osd-roam-hint" hidden>
            <span id="osd-roam-hint-text" data-i18n="osdRoamHint"></span>
            <span id="osd-roam-speed" class="osd-roam-speed">1.0×</span>
          </div>
        </div>

        <div class="osd-bottom-left">
          <div class="osd-row">
            <span class="osd-label" data-i18n="osdAlt">ALT</span>
            <span id="osd-alt" class="osd-value-lg">0.4m</span>
          </div>
          <div class="osd-row">
            <span class="osd-label" data-i18n="osdSpd">SPD</span>
            <span id="osd-spd" class="osd-value">0 km/h</span>
          </div>
        </div>

        <div class="osd-bottom-center">
          <div id="osd-sticks" class="osd-sticks">
            <div class="osd-stick-box" aria-label="Left stick">
              <div id="osd-stick-left-dot" class="osd-stick-dot" style="left:50%;top:100%;"></div>
            </div>
            <div class="osd-stick-box" aria-label="Right stick">
              <div id="osd-stick-right-dot" class="osd-stick-dot" style="left:50%;top:50%;"></div>
            </div>
          </div>
        </div>

        <div class="osd-bottom-right">
          <div id="osd-last-row" class="osd-row" hidden>
            <span class="osd-label" data-i18n="osdLast">LAST</span>
            <span id="osd-last" class="osd-value">--.--</span>
          </div>
          <div class="osd-row">
            <span id="osd-cam-mode" class="osd-label">FPV</span>
          </div>
        </div>
      </div>
    `;

    virtualGimbalsRoot.innerHTML = `
      <div class="virtual-gimbal">
        <div id="vg-left-pad" class="vg-pad" role="slider" aria-label="Throttle and Yaw gimbal">
          <div id="vg-left-knob" class="vg-knob" style="left:50%;top:100%;"></div>
        </div>
        <span class="vg-label" data-i18n="vgLeftLabel">THR / YAW</span>
      </div>
      <div class="virtual-gimbal">
        <div id="vg-right-pad" class="vg-pad" role="slider" aria-label="Pitch and Roll gimbal">
          <div id="vg-right-knob" class="vg-knob" style="left:50%;top:50%;"></div>
        </div>
        <span class="vg-label" data-i18n="vgRightLabel">PIT / ROL</span>
      </div>
    `;

    applyTranslations(osdRoot);
    applyTranslations(virtualGimbalsRoot);

    els.mode = osdRoot.querySelector('#osd-mode');
    els.source = osdRoot.querySelector('#osd-source');
    els.lq = osdRoot.querySelector('#osd-lq');
    els.thr = osdRoot.querySelector('#osd-thr');
    els.raceBox = osdRoot.querySelector('#osd-race-box');
    els.lap = osdRoot.querySelector('#osd-lap');
    els.gate = osdRoot.querySelector('#osd-gate');
    els.raceTime = osdRoot.querySelector('#osd-race-time');
    els.freeTimer = osdRoot.querySelector('#osd-free-timer');
    els.landmark = osdRoot.querySelector('#osd-landmark');
    els.landmarkName = osdRoot.querySelector('#osd-landmark-name');
    els.landmarkDist = osdRoot.querySelector('#osd-landmark-dist');
    els.batteryRow = osdRoot.querySelector('#osd-battery-row');
    els.voltage = osdRoot.querySelector('#osd-voltage');
    els.cell = osdRoot.querySelector('#osd-cell');
    els.mah = osdRoot.querySelector('#osd-mah');
    els.bestRow = osdRoot.querySelector('#osd-best-row');
    els.best = osdRoot.querySelector('#osd-best');
    els.lastRow = osdRoot.querySelector('#osd-last-row');
    els.last = osdRoot.querySelector('#osd-last');
    els.horizon = osdRoot.querySelector('#osd-horizon');
    els.gateFlash = osdRoot.querySelector('#osd-gate-flash');
    els.armState = osdRoot.querySelector('#osd-arm-state');
    els.warning = osdRoot.querySelector('#osd-warning');
    els.roamBadge = osdRoot.querySelector('#osd-roam-badge');
    els.roamHint = osdRoot.querySelector('#osd-roam-hint');
    els.roamHintText = osdRoot.querySelector('#osd-roam-hint-text');
    els.roamSpeed = osdRoot.querySelector('#osd-roam-speed');
    els.alt = osdRoot.querySelector('#osd-alt');
    els.spd = osdRoot.querySelector('#osd-spd');
    els.sticks = osdRoot.querySelector('#osd-sticks');
    els.leftDot = osdRoot.querySelector('#osd-stick-left-dot');
    els.rightDot = osdRoot.querySelector('#osd-stick-right-dot');
    els.camMode = osdRoot.querySelector('#osd-cam-mode');

    els.vgLeftPad = virtualGimbalsRoot.querySelector('#vg-left-pad');
    els.vgLeftKnob = virtualGimbalsRoot.querySelector('#vg-left-knob');
    els.vgRightPad = virtualGimbalsRoot.querySelector('#vg-right-pad');
    els.vgRightKnob = virtualGimbalsRoot.querySelector('#vg-right-knob');

    bindVirtualGimbal('left', els.vgLeftPad, els.vgLeftKnob, leftStick, false);
    bindVirtualGimbal('right', els.vgRightPad, els.vgRightKnob, rightStick, true);
    applyConfig();
  }

  function bindVirtualGimbal(name, padEl, knobEl, stickState, autoCenterY) {
    const updateKnob = () => {
      const px = ((stickState.x + 1) * 0.5) * 100;
      const py = ((1 - stickState.y) * 0.5) * 100;
      knobEl.style.left = `${px.toFixed(1)}%`;
      knobEl.style.top = `${py.toFixed(1)}%`;
    };

    const setFromEvent = (e) => {
      const rect = padEl.getBoundingClientRect();
      const nx = Math.max(-1, Math.min(1, ((e.clientX - rect.left) / rect.width) * 2 - 1));
      const ny = Math.max(-1, Math.min(1, -(((e.clientY - rect.top) / rect.height) * 2 - 1)));
      stickState.x = nx;
      stickState.y = ny;
      updateKnob();
      hub.setVirtualStick(name, stickState.x, stickState.y);
    };

    padEl.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      stickState.activePointer = e.pointerId;
      padEl.setPointerCapture?.(e.pointerId);
      setFromEvent(e);
    });

    padEl.addEventListener('pointermove', (e) => {
      if (stickState.activePointer !== e.pointerId) return;
      setFromEvent(e);
    });

    const release = (e) => {
      if (stickState.activePointer !== e.pointerId) return;
      stickState.activePointer = null;
      // Left yaw re-centers, left throttle stays where pilot set it!
      stickState.x = 0;
      if (autoCenterY) {
        stickState.y = 0;
      }
      updateKnob();
      if (autoCenterY) {
        hub.setVirtualStick(name, 0, 0);
      } else {
        hub.setVirtualStick(name, 0, stickState.y);
      }
    };

    padEl.addEventListener('pointerup', release);
    padEl.addEventListener('pointercancel', release);
    updateKnob();
  }

  function resetVirtualSticks() {
    leftStick.x = 0;
    leftStick.y = -1;
    rightStick.x = 0;
    rightStick.y = 0;
    if (els.vgLeftKnob) {
      els.vgLeftKnob.style.left = '50%';
      els.vgLeftKnob.style.top = '100%';
    }
    if (els.vgRightKnob) {
      els.vgRightKnob.style.left = '50%';
      els.vgRightKnob.style.top = '50%';
    }
    hub.clearVirtualSticks?.();
  }

  function applyConfig() {
    osdRoot.style.opacity = String(config.opacity);
    if (els.horizon) els.horizon.hidden = !config.showHorizon;
    if (els.sticks) els.sticks.hidden = !config.showSticks;
  }

  function setConfig(patch) {
    config = { ...config, ...patch };
    applyConfig();
  }

  function setVisible(show) {
    visible = Boolean(show);
    osdRoot.hidden = !visible;
    if (!visible) {
      virtualGimbalsRoot.hidden = true;
    }
  }

  function triggerGateFlash(text, isRecord = false, nowMs = performance.now()) {
    gateFlashText = text;
    gateFlashRecord = isRecord;
    gateFlashUntilMs = nowMs + 1600;
  }

  // Nearest FCU landmark readout (campus map only; hidden on AeroPark)
  let lastLandmarkKey = '';
  function updateLandmark(mapId, landmark) {
    if (!els.landmark) return;
    const show = mapId === 'fcu' && landmark && Number.isFinite(landmark.distM);
    if (!show) {
      if (!els.landmark.hidden) els.landmark.hidden = true;
      lastLandmarkKey = '';
      return;
    }
    const isEn = getLocale() === 'en';
    const name = isEn ? (landmark.en || landmark.zh || landmark.id) : (landmark.zh || landmark.en || landmark.id);
    const alt = isEn ? (landmark.zh || '') : (landmark.en || '');
    const dist = formatDistance(landmark.distM);
    const key = `${name}|${dist}`;
    if (key !== lastLandmarkKey) {
      lastLandmarkKey = key;
      els.landmarkName.textContent = name;
      els.landmarkDist.textContent = dist;
      els.landmark.title = alt ? `${name} · ${alt}` : name;
    }
    els.landmark.hidden = false;
  }

  let roamSpeedMul = 1.0;

  function setRoamHint(speedMul) {
    if (Number.isFinite(speedMul) && speedMul > 0) {
      roamSpeedMul = speedMul;
      if (els.roamSpeed) els.roamSpeed.textContent = `${roamSpeedMul.toFixed(1)}×`;
    }
  }

  function getVirtualStickInput() {
    return {
      leftActive: leftStick.activePointer !== null,
      leftX: leftStick.x,
      leftY: leftStick.y,
      rightActive: rightStick.activePointer !== null,
      rightX: rightStick.x,
      rightY: rightStick.y,
    };
  }

  function update({ simState, controlFrame, diagnostics, raceState, cameraMode, bestLapTimeSec, nowMs, mapId, landmark, roamSpeed }) {
    if (!visible) return;

    const isRoam = cameraMode === 'roam';
    osdRoot.classList.toggle('is-roam', isRoam);
    if (els.roamBadge) els.roamBadge.hidden = !isRoam;
    if (els.roamHint) els.roamHint.hidden = !isRoam;
    if (Number.isFinite(roamSpeed) && roamSpeed > 0) {
      roamSpeedMul = roamSpeed;
    }
    if (els.roamSpeed) els.roamSpeed.textContent = `${roamSpeedMul.toFixed(1)}×`;

    updateLandmark(mapId, landmark);

    const modeKey = controlFrame.flightMode || simState.flightMode || 'acro';
    els.mode.textContent = modeKey.toUpperCase();

    const src = diagnostics?.source || 'keyboard';
    els.source.textContent = src === 'webserial' ? 'SERIAL' : src === 'webhid' ? 'HID' : src === 'gamepad' ? 'GP' : 'KB';
    const lq = typeof diagnostics?.linkQuality === 'number' ? diagnostics.linkQuality : (diagnostics?.connected ? 100 : 100);
    els.lq.textContent = `${Math.round(lq)}%`;

    const thrPct = Math.round((controlFrame.throttle || 0) * 100);
    els.thr.textContent = `${thrPct}%`;

    // Battery
    const v = simState.battery?.voltage ?? 25.2;
    const cell = simState.battery?.cellVoltage ?? (v / 6);
    const mah = Math.round(simState.battery?.mahUsed ?? 0);
    els.voltage.textContent = `${v.toFixed(1)}V`;
    els.cell.textContent = `${cell.toFixed(2)}V`;
    els.mah.textContent = `${mah}`;
    els.batteryRow.classList.toggle('osd-battery-low', cell < 3.5);

    // Speed & Altitude
    els.alt.textContent = `${Math.max(0, simState.altitudeM ?? 0).toFixed(1)}m`;
    els.spd.textContent = `${Math.round(simState.speedKmh ?? 0)} km/h`;
    els.camMode.textContent = (cameraMode || 'fpv').toUpperCase();

    // Timer / Race
    if (raceState && raceState.active) {
      els.raceBox.hidden = false;
      els.freeTimer.hidden = true;
      els.lap.textContent = `${t('osdLap')} ${Math.min(raceState.lap || 1, raceState.totalLaps || 3)}/${raceState.totalLaps || 3}`;
      els.gate.textContent = `${t('osdGate')} ${(raceState.currentGateIndex ?? 0) + 1}/${raceState.totalGates || 8}`;
      els.raceTime.textContent = formatTimer(raceState.currentLapTimeSec ?? 0);
      els.bestRow.hidden = false;
      els.best.textContent = formatLap(bestLapTimeSec);
      if (raceState.lastLapTimeSec > 0) {
        els.lastRow.hidden = false;
        els.last.textContent = formatLap(raceState.lastLapTimeSec);
      } else {
        els.lastRow.hidden = true;
      }
    } else {
      els.raceBox.hidden = true;
      els.freeTimer.hidden = false;
      els.freeTimer.textContent = formatTimer(simState.simTimeSec ?? 0);
      els.bestRow.hidden = !(bestLapTimeSec > 0);
      if (bestLapTimeSec > 0) els.best.textContent = formatLap(bestLapTimeSec);
      els.lastRow.hidden = true;
    }

    // Gate flash notification
    if (gateFlashUntilMs > nowMs && gateFlashText) {
      els.gateFlash.hidden = false;
      els.gateFlash.textContent = gateFlashText;
      els.gateFlash.classList.toggle('osd-gate-flash--record', gateFlashRecord);
    } else {
      els.gateFlash.hidden = true;
    }

    // Artificial Horizon subtle tick marks (hidden via .is-roam during free-roam exploration)
    if (!isRoam && config.showHorizon && els.horizon) {
      const rollDeg = simState.eulerDeg?.roll ?? 0;
      const pitchDeg = simState.eulerDeg?.pitch ?? 0;
      const pitchOffsetPx = Math.max(-45, Math.min(45, pitchDeg * 1.4));
      els.horizon.style.transform = `rotate(${rollDeg.toFixed(1)}deg) translateY(${pitchOffsetPx.toFixed(1)}px)`;
    }

    // Armed / Disarmed / Crash / Arm block warnings (suppressed while peacefully roaming disarmed)
    if (isRoam && !simState.armed && !controlFrame.armed) {
      els.armState.textContent = '';
      els.warning.hidden = true;
    } else if (simState.crashed) {
      els.armState.textContent = t('osdCrashed');
      els.armState.className = 'osd-arm-state osd-arm-state--crashed';
      els.warning.hidden = true;
    } else if (simState.armed || controlFrame.armed) {
      els.armState.textContent = t('osdArmed');
      els.armState.className = 'osd-arm-state osd-arm-state--armed';
      els.warning.hidden = true;
    } else {
      els.armState.textContent = t('osdDisarmed');
      els.armState.className = 'osd-arm-state osd-arm-state--disarmed';
      if (controlFrame.armBlockedReason === 'throttle_high') {
        els.warning.hidden = false;
        els.warning.textContent = t('osdWarnThrottle');
      } else if (controlFrame.armBlockedReason === 'prearm_toggle') {
        els.warning.hidden = false;
        els.warning.textContent = t('osdWarnPrearm');
      } else {
        els.warning.hidden = true;
      }
    }

    // Live corner dual sticks
    if (config.showSticks) {
      const lx = ((controlFrame.yaw + 1) * 0.5) * 100;
      const ly = (1 - controlFrame.throttle) * 100;
      const rx = ((controlFrame.roll + 1) * 0.5) * 100;
      const ry = ((1 - controlFrame.pitch) * 0.5) * 100;
      els.leftDot.style.left = `${lx.toFixed(1)}%`;
      els.leftDot.style.top = `${ly.toFixed(1)}%`;
      els.rightDot.style.left = `${rx.toFixed(1)}%`;
      els.rightDot.style.top = `${ry.toFixed(1)}%`;
    }

    // Virtual gimbals visibility
    const showVirtual = config.virtualSticks === 'on'
      || (config.virtualSticks === 'auto' && src === 'keyboard');
    virtualGimbalsRoot.hidden = !(visible && showVirtual);

    // Sync left throttle virtual knob when keyboard changes throttle while not actively dragging
    if (showVirtual && leftStick.activePointer === null) {
      const thrNormY = (controlFrame.throttle ?? 0) * 2 - 1;
      leftStick.y = thrNormY;
      els.vgLeftKnob.style.top = `${((1 - thrNormY) * 0.5 * 100).toFixed(1)}%`;
      const yx = ((controlFrame.yaw + 1) * 0.5) * 100;
      els.vgLeftKnob.style.left = `${yx.toFixed(1)}%`;
    }
    if (showVirtual && rightStick.activePointer === null) {
      const rx = ((controlFrame.roll + 1) * 0.5) * 100;
      const ry = ((1 - controlFrame.pitch) * 0.5) * 100;
      els.vgRightKnob.style.left = `${rx.toFixed(1)}%`;
      els.vgRightKnob.style.top = `${ry.toFixed(1)}%`;
    }
  }

  function refreshLocale() {
    lastLandmarkKey = '';
    applyTranslations(osdRoot);
    applyTranslations(virtualGimbalsRoot);
  }

  buildDom();

  return {
    setVisible,
    setConfig,
    setRoamHint,
    getVirtualStickInput,
    resetVirtualSticks,
    triggerGateFlash,
    update,
    refreshLocale,
  };
}
