// Controller Connection Modal (Gamepad API, WebHID, Web Serial CRSF/SBUS, Keyboard + Guides)

import { t, applyTranslations } from '../i18n/i18n.js';

export function createConnectionModal({ root, hub, onNotify, onOpenCalibration, onClose }) {
  let isOpen = false;
  let serialProtocol = 'crsf';

  function render() {
    root.innerHTML = `
      <div id="modal-connect" class="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="conn-modal-title" hidden>
        <div class="modal-panel modal-panel--wide">
          <div class="modal-header">
            <div>
              <h2 id="conn-modal-title" class="modal-title" data-i18n="connTitle">連接遙控器</h2>
              <p class="modal-subtitle" data-i18n="connSubtitle">選擇適合您硬體與瀏覽器的連線方式。</p>
            </div>
            <button id="btn-close-connect" type="button" class="btn btn-icon btn-ghost" data-i18n-aria="btnClose" aria-label="Close">×</button>
          </div>

          <div class="modal-body">
            <!-- Live diagnostics strip -->
            <div class="diag-strip" aria-live="polite">
              <div class="spec-cell">
                <span class="spec-label" data-i18n="diagSource">輸入來源</span>
                <span id="conn-diag-source" class="spec-value">keyboard</span>
              </div>
              <div class="spec-cell">
                <span class="spec-label" data-i18n="diagDevice">裝置名稱</span>
                <span id="conn-diag-device" class="spec-value">—</span>
              </div>
              <div class="spec-cell">
                <span class="spec-label" data-i18n="diagRate">更新頻率</span>
                <span id="conn-diag-rate" class="spec-value">0 Hz</span>
              </div>
              <div class="spec-cell">
                <span class="spec-label" data-i18n="diagLink">訊號 / 延遲</span>
                <span id="conn-diag-link" class="spec-value">—</span>
              </div>
            </div>

            <!-- Connection method tiles -->
            <div class="method-list">
              <section class="method-tile">
                <div class="method-tile-head">
                  <h3 class="method-tile-title" data-i18n="connGamepadTitle">Gamepad API</h3>
                  <span id="conn-chip-gamepad" class="chip chip-off">—</span>
                </div>
                <p class="method-tile-desc" data-i18n="connGamepadDesc"></p>
                <p class="method-tile-note" data-i18n="connGamepadTip"></p>
                <div class="method-tile-actions">
                  <button id="btn-select-gamepad" type="button" class="btn btn-secondary btn-sm" data-i18n="btnUseGamepad"></button>
                </div>
              </section>

              <section class="method-tile">
                <div class="method-tile-head">
                  <h3 class="method-tile-title" data-i18n="connHidTitle">WebHID</h3>
                  <span id="conn-chip-webhid" class="chip chip-off">—</span>
                </div>
                <p class="method-tile-desc" data-i18n="connHidDesc"></p>
                <p class="method-tile-note" data-i18n="connHidNote"></p>
                <div class="method-tile-actions">
                  <button id="btn-connect-webhid" type="button" class="btn btn-secondary btn-sm" data-i18n="btnConnectHid"></button>
                </div>
              </section>

              <section class="method-tile">
                <div class="method-tile-head">
                  <h3 class="method-tile-title" data-i18n="connSerialTitle">Web Serial</h3>
                  <span id="conn-chip-webserial" class="chip chip-off">—</span>
                </div>
                <p class="method-tile-desc" data-i18n="connSerialDesc"></p>
                <div class="method-tile-actions">
                  <label for="select-serial-protocol" class="sr-only" data-i18n="connSerialProtocol"></label>
                  <select id="select-serial-protocol" class="select-input">
                    <option value="crsf">CRSF · 420000 baud</option>
                    <option value="sbus">SBUS · 100000 baud</option>
                  </select>
                  <button id="btn-connect-webserial" type="button" class="btn btn-secondary btn-sm" data-i18n="btnConnectSerial"></button>
                </div>
              </section>

              <section class="method-tile">
                <div class="method-tile-head">
                  <h3 class="method-tile-title" data-i18n="connKbTitle">Keyboard + Virtual</h3>
                  <span id="conn-chip-keyboard" class="chip chip-ok" data-i18n="statusReady">就緒</span>
                </div>
                <p class="method-tile-desc" data-i18n="connKbDesc"></p>
                <p class="method-tile-note" data-i18n="connKbNote"></p>
                <div class="method-tile-actions">
                  <button id="btn-select-keyboard" type="button" class="btn btn-secondary btn-sm" data-i18n="btnUseKeyboardMode"></button>
                </div>
              </section>
            </div>

            <!-- Collapsible Setup & Compatibility Guides -->
            <div class="section-block">
              <details class="guide-details" open>
                <summary data-i18n="guideEdgeTxTitle"></summary>
                <div class="guide-details-body">
                  <ol>
                    <li data-i18n="guideEdgeTxStep1"></li>
                    <li data-i18n="guideEdgeTxStep2"></li>
                    <li data-i18n="guideEdgeTxStep3"></li>
                    <li data-i18n="guideEdgeTxStep4"></li>
                  </ol>
                </div>
              </details>

              <details class="guide-details">
                <summary data-i18n="guideBleTitle"></summary>
                <div class="guide-details-body">
                  <p data-i18n="guideBleDesc"></p>
                </div>
              </details>

              <details class="guide-details">
                <summary data-i18n="guideLinuxTitle"></summary>
                <div class="guide-details-body">
                  <p data-i18n="guideLinuxDesc"></p>
                  <pre class="guide-pre">SUBSYSTEM=="hidraw", ATTRS{idVendor}=="1209", ATTRS{idProduct}=="4f54", MODE="0666"
SUBSYSTEM=="usb", ATTRS{idVendor}=="1209", ATTRS{idProduct}=="4f54", MODE="0666"</pre>
                </div>
              </details>

              <details class="guide-details">
                <summary data-i18n="guideUnsupportedTitle"></summary>
                <div class="guide-details-body">
                  <p data-i18n="guideUnsupportedDesc"></p>
                </div>
              </details>
            </div>
          </div>

          <div class="modal-footer">
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <button id="btn-disconnect-hardware" type="button" class="btn btn-danger btn-sm" data-i18n="btnDisconnectHw"></button>
              <button id="btn-conn-open-cal" type="button" class="btn btn-secondary btn-sm" data-i18n="btnCalibrate"></button>
            </div>
            <button id="btn-conn-done" type="button" class="btn btn-primary btn-sm" data-i18n="btnClose"></button>
          </div>
        </div>
      </div>
    `;

    applyTranslations(root);
    bindEvents();
    refreshCapabilities();
  }

  function bindEvents() {
    const backdrop = root.querySelector('#modal-connect');
    const close = () => {
      if (!isOpen) return;
      isOpen = false;
      backdrop.hidden = true;
      onClose?.();
    };

    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) close();
    });

    root.querySelector('#btn-close-connect').addEventListener('click', close);
    root.querySelector('#btn-conn-done').addEventListener('click', close);

    root.querySelector('#btn-select-gamepad').addEventListener('click', () => {
      hub.setActiveSource('gamepad');
      refreshCapabilities();
    });

    root.querySelector('#btn-select-keyboard').addEventListener('click', () => {
      hub.setActiveSource('keyboard');
      refreshCapabilities();
    });

    root.querySelector('#select-serial-protocol').addEventListener('change', (e) => {
      serialProtocol = e.target.value === 'sbus' ? 'sbus' : 'crsf';
    });

    root.querySelector('#btn-connect-webhid').addEventListener('click', async () => {
      const btn = root.querySelector('#btn-connect-webhid');
      btn.disabled = true;
      try {
        const res = await hub.connectWebHid();
        if (res?.ok) {
          onNotify?.(`${t('toastHidConnected')}: ${res.deviceName || 'WebHID'}`, 'ok');
        } else if (res?.error) {
          onNotify?.(`${t('toastConnectFailed')}: ${res.error}`, 'warn');
        }
      } catch (err) {
        onNotify?.(`${t('toastConnectFailed')}: ${err?.message || err}`, 'err');
      } finally {
        btn.disabled = false;
        refreshCapabilities();
      }
    });

    root.querySelector('#btn-connect-webserial').addEventListener('click', async () => {
      const btn = root.querySelector('#btn-connect-webserial');
      btn.disabled = true;
      try {
        const res = await hub.connectWebSerial({ protocol: serialProtocol });
        if (res?.ok) {
          onNotify?.(`${t('toastSerialConnected')}: ${(res.protocol || serialProtocol).toUpperCase()}`, 'ok');
        } else if (res?.error) {
          onNotify?.(`${t('toastConnectFailed')}: ${res.error}`, 'warn');
        }
      } catch (err) {
        onNotify?.(`${t('toastConnectFailed')}: ${err?.message || err}`, 'err');
      } finally {
        btn.disabled = false;
        refreshCapabilities();
      }
    });

    root.querySelector('#btn-disconnect-hardware').addEventListener('click', async () => {
      await hub.disconnectHardware();
      onNotify?.(t('toastDisconnected'), 'warn');
      refreshCapabilities();
    });

    root.querySelector('#btn-conn-open-cal').addEventListener('click', () => {
      close();
      onOpenCalibration?.();
    });
  }

  function refreshCapabilities() {
    const caps = hub.getCapabilities();
    const active = hub.getActiveSource?.() || 'auto';

    const setChip = (sel, supported, activeFlag) => {
      const el = root.querySelector(sel);
      if (!el) return;
      el.className = 'chip ' + (activeFlag ? 'chip-ok' : supported ? 'chip-warn' : 'chip-off');
      el.textContent = activeFlag
        ? t('statusActive')
        : supported
          ? t('statusSupported')
          : t('statusUnavailable');
    };

    setChip('#conn-chip-gamepad', caps.gamepad, active === 'gamepad');
    setChip('#conn-chip-webhid', caps.webhid, active === 'webhid');
    setChip('#conn-chip-webserial', caps.webserial, active === 'webserial');

    const kbChip = root.querySelector('#conn-chip-keyboard');
    if (kbChip) {
      kbChip.className = 'chip ' + (active === 'keyboard' ? 'chip-ok' : 'chip-off');
      kbChip.textContent = active === 'keyboard' ? t('statusActive') : t('statusReady');
    }

    const hidBtn = root.querySelector('#btn-connect-webhid');
    if (hidBtn) hidBtn.disabled = !caps.webhid;

    const serialBtn = root.querySelector('#btn-connect-webserial');
    if (serialBtn) serialBtn.disabled = !caps.webserial;
  }

  function update(diagnostics) {
    if (!isOpen || !diagnostics) return;
    const srcEl = root.querySelector('#conn-diag-source');
    const devEl = root.querySelector('#conn-diag-device');
    const rateEl = root.querySelector('#conn-diag-rate');
    const linkEl = root.querySelector('#conn-diag-link');

    if (srcEl) srcEl.textContent = diagnostics.source || 'keyboard';
    if (devEl) devEl.textContent = diagnostics.deviceName || (diagnostics.source === 'keyboard' ? t('ctrlDisconnected') : '—');
    if (rateEl) rateEl.textContent = diagnostics.updateRateHz ? `${Math.round(diagnostics.updateRateHz)} Hz` : '—';
    if (linkEl) {
      const parts = [];
      if (typeof diagnostics.linkQuality === 'number') parts.push(`LQ ${diagnostics.linkQuality}%`);
      if (typeof diagnostics.packetAgeMs === 'number' && Number.isFinite(diagnostics.packetAgeMs)) {
        parts.push(`${Math.round(diagnostics.packetAgeMs)} ms`);
      }
      linkEl.textContent = parts.length ? parts.join(' · ') : '—';
    }
  }

  function open() {
    isOpen = true;
    const backdrop = root.querySelector('#modal-connect');
    if (backdrop) backdrop.hidden = false;
    refreshCapabilities();
  }

  function close() {
    isOpen = false;
    const backdrop = root.querySelector('#modal-connect');
    if (backdrop) backdrop.hidden = true;
  }

  function refreshLocale() {
    applyTranslations(root);
    refreshCapabilities();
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
