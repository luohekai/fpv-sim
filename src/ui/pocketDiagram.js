// RadioMaster Pocket (ELRS) live inline-SVG illustration for the calibration wizard.
// Pure DOM module, no dependencies. All per-frame work is attribute writes on cached
// nodes inside one requestAnimationFrame callback (no layout reads, no innerHTML).

const SVG_NS = 'http://www.w3.org/2000/svg';
let instanceSeq = 0;

// Geometry (viewBox 0 0 400 272)
const GIMBAL_L = { x: 112, y: 106 };
const GIMBAL_R = { x: 288, y: 106 };
const STICK_TRAVEL = 25;
const STICK_REST_LIFT = 5; // perspective: knob sits slightly above its pivot at rest
const KNOB_R = 11;

const SWITCHES = {
  SE: { x: 52, kind: 'momentary' },
  SA: { x: 88, kind: '2pos', led: true },
  SB: { x: 124, kind: '3pos' },
  SC: { x: 276, kind: '3pos' },
  SD: { x: 312, kind: '2pos', led: true },
};
const SWITCH_PIVOT_Y = 37;

const LCD = { x: 136, y: 171, w: 128, h: 64 };
const LCD_ROWS = [
  { ch: 'CH1', key: 'roll', tag: 'R' },
  { ch: 'CH2', key: 'pitch', tag: 'P' },
  { ch: 'CH3', key: 'throttle', tag: 'T' },
  { ch: 'CH4', key: 'yaw', tag: 'Y' },
];

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function num(v, fallback = 0) {
  return Number.isFinite(v) ? v : fallback;
}

function fmt(v) {
  return (Math.round(v * 10) / 10).toFixed(1);
}

function arrowPath(cx, cy, len, vertical) {
  return vertical
    ? `M${cx} ${cy - len} L${cx} ${cy + len}`
    : `M${cx - len} ${cy} L${cx + len} ${cy}`;
}

function buildMarkup(id) {
  const sw = Object.entries(SWITCHES).map(([name, s]) => {
    const x = s.x;
    const isMom = s.kind === 'momentary';
    const lever = isMom
      ? `<rect data-sw-cap="${name}" class="pk-sw-cap" x="${x - 7}" y="27" width="14" height="10" rx="4"></rect>`
      : `<line data-sw-lever="${name}" class="pk-sw-lever" x1="${x}" y1="${SWITCH_PIVOT_Y}" x2="${x}" y2="${SWITCH_PIVOT_Y - 22}"></line>
         <circle data-sw-tip="${name}" class="pk-sw-tip" cx="${x}" cy="${SWITCH_PIVOT_Y - 22}" r="3.6"></circle>`;
    const led = s.led
      ? `<circle data-sw-led="${name}" class="pk-led" cx="${x + 12}" cy="53" r="2.2"></circle>`
      : '';
    const posMarks = s.kind === '3pos' ? '3' : s.kind === '2pos' ? '2' : 'M';
    return `
      <g class="pk-switch" data-sw="${name}">
        <title>${name} (${isMom ? 'momentary' : `${posMarks}-pos`})</title>
        ${lever}
        <rect class="pk-sw-collar" x="${x - 9}" y="35" width="18" height="8" rx="3"></rect>
        <text class="pk-label" x="${x}" y="55" text-anchor="middle">${name}</text>
        ${led}
      </g>`;
  }).join('');

  const gimbal = (g, side) => `
    <g class="pk-gimbal" data-gimbal="${side}">
      <rect class="pk-gimbal-housing" x="${g.x - 46}" y="${g.y - 46}" width="92" height="92" rx="16"></rect>
      <circle class="pk-gimbal-well" cx="${g.x}" cy="${g.y}" r="37"></circle>
      <path class="pk-gimbal-cross" d="M${g.x - 30} ${g.y} H${g.x + 30} M${g.x} ${g.y - 30} V${g.y + 30}"></path>
      <rect class="pk-gimbal-gate" x="${g.x - STICK_TRAVEL}" y="${g.y - STICK_TRAVEL * 0.9 - STICK_REST_LIFT}" width="${STICK_TRAVEL * 2}" height="${STICK_TRAVEL * 1.8}" rx="4"></rect>
      <circle class="pk-gimbal-boot" cx="${g.x}" cy="${g.y}" r="13"></circle>
      <polygon data-shaft="${side}" class="pk-stick-shaft" points=""></polygon>
      <ellipse data-shadow="${side}" class="pk-knob-shadow" cx="${g.x + 2}" cy="${g.y + 3}" rx="11" ry="9"></ellipse>
      <circle data-knob="${side}" class="pk-knob" fill="url(#${id}-knob)" cx="${g.x}" cy="${g.y - STICK_REST_LIFT}" r="${KNOB_R}"></circle>
      <circle data-knob-cap="${side}" class="pk-knob-cap" cx="${g.x}" cy="${g.y - STICK_REST_LIFT}" r="${KNOB_R * 0.6}"></circle>
    </g>`;

  const trim = (label, x, y, vertical, lx, ly) => `
    <g class="pk-trim">
      <rect class="pk-trim-body" x="${x}" y="${y}" width="${vertical ? 8 : 44}" height="${vertical ? 44 : 8}" rx="4"></rect>
      <path class="pk-trim-mark" d="${vertical ? `M${x + 2} ${y + 22} H${x + 6}` : `M${x + 22} ${y + 2} V${y + 6}`}"></path>
      <text class="pk-label pk-label--xs" x="${lx}" y="${ly}" text-anchor="middle">${label}</text>
    </g>`;

  const pill = (label, x, y) => `
    <g class="pk-btn">
      <rect class="pk-btn-body" x="${x}" y="${y}" width="34" height="11" rx="5.5"></rect>
      <text class="pk-label pk-label--btn" x="${x + 17}" y="${y + 8}" text-anchor="middle">${label}</text>
    </g>`;

  const lcdRows = LCD_ROWS.map((r, i) => {
    const y = LCD.y + 22 + i * 11;
    return `
      <text class="pk-lcd-text" x="${LCD.x + 4}" y="${y}">${r.ch}</text>
      <text class="pk-lcd-text pk-lcd-text--tag" x="${LCD.x + 27}" y="${y}">${r.tag}</text>
      <text data-lcd-val="${r.key}" class="pk-lcd-text" x="${LCD.x + 70}" y="${y}" text-anchor="end">0.0</text>
      <rect class="pk-lcd-track" x="${LCD.x + 76}" y="${y - 6}" width="48" height="6"></rect>
      <line class="pk-lcd-center" x1="${LCD.x + 100}" y1="${y - 7}" x2="${LCD.x + 100}" y2="${y + 1}"></line>
      <rect data-lcd-bar="${r.key}" class="pk-lcd-bar" x="${LCD.x + 100}" y="${y - 5}" width="0" height="4"></rect>`;
  }).join('');

  const hlStick = (name, g, vertical) => `
    <g class="pk-hl" data-hl="${name}">
      <circle class="pk-hl-ring" cx="${g.x}" cy="${g.y}" r="48"></circle>
      <path class="pk-hl-arrow" d="${arrowPath(g.x, g.y - STICK_REST_LIFT, 33, vertical)}" marker-start="url(#${id}-ah)" marker-end="url(#${id}-ah)"></path>
    </g>`;

  const hlSwitch = (name) => {
    const x = SWITCHES[name].x;
    return `
      <g class="pk-hl" data-hl="${name}">
        <circle class="pk-hl-ring" cx="${x}" cy="29" r="14"></circle>
        <path class="pk-hl-arrow" d="M${x} 1 V13" marker-start="url(#${id}-ah)" marker-end="url(#${id}-ah)"></path>
      </g>`;
  };

  return `
  <svg class="pocket-svg" viewBox="0 -4 400 276" role="img" aria-label="RadioMaster Pocket ELRS" xmlns="${SVG_NS}">
    <defs>
      <linearGradient id="${id}-shell" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="hsl(220, 7%, 21%)"></stop>
        <stop offset="1" stop-color="hsl(220, 8%, 14%)"></stop>
      </linearGradient>
      <radialGradient id="${id}-knob" cx="0.38" cy="0.32" r="0.75">
        <stop offset="0" stop-color="hsl(220, 6%, 42%)"></stop>
        <stop offset="1" stop-color="hsl(220, 8%, 16%)"></stop>
      </radialGradient>
      <marker id="${id}-ah" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
        <path class="pk-hl-arrowhead" d="M0 1 L9 5 L0 9 Z"></path>
      </marker>
    </defs>

    <!-- Folding T-antenna -->
    <g class="pk-antenna">
      <title>ELRS T-antenna</title>
      <rect class="pk-antenna-part" x="197" y="9" width="6" height="30" rx="2"></rect>
      <rect class="pk-antenna-part" x="166" y="5" width="68" height="7" rx="3.5"></rect>
      <circle class="pk-antenna-hinge" cx="200" cy="40" r="6"></circle>
    </g>

    <!-- Shell -->
    <path class="pk-shell" fill="url(#${id}-shell)" d="M44 40 H356 Q384 40 388 68 L394 196 Q398 262 348 264 Q312 265 294 250 H106 Q88 265 52 264 Q2 262 6 196 L12 68 Q16 40 44 40 Z"></path>
    <path class="pk-shell-line" d="M30 60 H370"></path>

    <!-- USB-C + S1 pot on the top edge -->
    <rect class="pk-usb" x="166" y="38" width="16" height="5" rx="2.5"><title>USB-C</title></rect>
    <g class="pk-pot">
      <title>S1</title>
      <circle class="pk-pot-body" cx="234" cy="42" r="8"></circle>
      <line data-pot class="pk-pot-ind" x1="234" y1="42" x2="234" y2="36"></line>
      <text class="pk-label pk-label--xs" x="234" y="58" text-anchor="middle">S1</text>
    </g>

    ${sw}

    ${gimbal(GIMBAL_L, 'L')}
    ${gimbal(GIMBAL_R, 'R')}

    ${trim('T3', 52, GIMBAL_L.y - 22, true, 56, GIMBAL_L.y + 33)}
    ${trim('T1', GIMBAL_L.x - 22, 155, false, GIMBAL_L.x, 170)}
    ${trim('T2', 340, GIMBAL_R.y - 22, true, 344, GIMBAL_R.y + 33)}
    ${trim('T4', GIMBAL_R.x - 22, 155, false, GIMBAL_R.x, 170)}

    <!-- Power button -->
    <g class="pk-power">
      <title>Power</title>
      <circle class="pk-power-body" cx="200" cy="94" r="9"></circle>
      <path class="pk-power-icon" d="M197.2 90.6 A4.6 4.6 0 1 0 202.8 90.6 M200 88.4 V94"></path>
    </g>
    <text class="pk-brand" x="200" y="124" text-anchor="middle">POCKET</text>
    <text class="pk-label pk-label--xs" x="200" y="134" text-anchor="middle">ELRS · MODE 2</text>

    <!-- Navigation -->
    ${pill('SYS', 86, 172)}
    ${pill('MDL', 86, 188)}
    ${pill('TELE', 86, 204)}
    ${pill('‹PAGE›', 280, 172)}
    ${pill('RTN', 280, 188)}
    <g class="pk-wheel">
      <title>Scroll wheel</title>
      <circle class="pk-wheel-body" cx="297" cy="222" r="10"></circle>
      <path class="pk-wheel-knurl" d="M289 222 H305 M291 216 H303 M291 228 H303"></path>
    </g>

    <!-- 128x64 monochrome LCD -->
    <rect class="pk-lcd-bezel" x="${LCD.x - 8}" y="${LCD.y - 7}" width="${LCD.w + 16}" height="${LCD.h + 14}" rx="6"></rect>
    <rect class="pk-lcd" x="${LCD.x}" y="${LCD.y}" width="${LCD.w}" height="${LCD.h}"></rect>
    <rect class="pk-lcd-head" x="${LCD.x}" y="${LCD.y}" width="${LCD.w}" height="10"></rect>
    <text data-lcd-title class="pk-lcd-text pk-lcd-text--inv" x="${LCD.x + 3}" y="${LCD.y + 8}">CAL</text>
    <text class="pk-lcd-text pk-lcd-text--inv" x="${LCD.x + LCD.w - 3}" y="${LCD.y + 8}" text-anchor="end">ELRS</text>
    ${lcdRows}

    <!-- Step target highlights -->
    ${hlStick('throttle', GIMBAL_L, true)}
    ${hlStick('yaw', GIMBAL_L, false)}
    ${hlStick('pitch', GIMBAL_R, true)}
    ${hlStick('roll', GIMBAL_R, false)}
    <g class="pk-hl" data-hl="verify">
      <circle class="pk-hl-ring" cx="${GIMBAL_L.x}" cy="${GIMBAL_L.y}" r="48"></circle>
      <circle class="pk-hl-ring" cx="${GIMBAL_R.x}" cy="${GIMBAL_R.y}" r="48"></circle>
    </g>
    ${Object.keys(SWITCHES).map(hlSwitch).join('')}
  </svg>`;
}

/**
 * @param {HTMLElement} containerEl
 * @returns {{ update(state: object): void, setHighlight(target: string|null): void, destroy(): void }}
 */
export function createPocketDiagram(containerEl) {
  const id = `pocket${++instanceSeq}`;
  containerEl.innerHTML = buildMarkup(id);
  const svg = containerEl.querySelector('svg');
  const q = (sel) => svg.querySelector(sel);

  const sticks = {
    L: { g: GIMBAL_L, shaft: q('[data-shaft="L"]'), knob: q('[data-knob="L"]'), cap: q('[data-knob-cap="L"]'), shadow: q('[data-shadow="L"]') },
    R: { g: GIMBAL_R, shaft: q('[data-shaft="R"]'), knob: q('[data-knob="R"]'), cap: q('[data-knob-cap="R"]'), shadow: q('[data-shadow="R"]') },
  };
  const switchEls = {};
  for (const name of Object.keys(SWITCHES)) {
    switchEls[name] = {
      group: q(`[data-sw="${name}"]`),
      lever: q(`[data-sw-lever="${name}"]`),
      tip: q(`[data-sw-tip="${name}"]`),
      cap: q(`[data-sw-cap="${name}"]`),
      led: q(`[data-sw-led="${name}"]`),
    };
  }
  const potEl = q('[data-pot]');
  const lcdTitleEl = q('[data-lcd-title]');
  const lcdVals = {};
  const lcdBars = {};
  for (const r of LCD_ROWS) {
    lcdVals[r.key] = q(`[data-lcd-val="${r.key}"]`);
    lcdBars[r.key] = q(`[data-lcd-bar="${r.key}"]`);
  }
  const hlGroups = Array.from(svg.querySelectorAll('[data-hl]'));

  // Target (latest input) and displayed (eased) state
  const target = {
    throttle: 0, yaw: 0, roll: 0, pitch: 0, pot: 0,
    switches: { SA: 0, SB: 0, SC: 0, SD: 0, SE: 0 },
    title: 'CAL',
  };
  const shown = { switches: { SA: 0, SB: 0, SC: 0, SD: 0, SE: 0 }, pot: 0 };
  const attrCache = new WeakMap();
  const textCache = new WeakMap();
  let rafId = 0;
  let destroyed = false;
  let highlight = null;

  function setAttr(el, name, value) {
    if (!el) return;
    let cache = attrCache.get(el);
    if (!cache) { cache = {}; attrCache.set(el, cache); }
    if (cache[name] === value) return;
    cache[name] = value;
    el.setAttribute(name, value);
  }

  function setText(el, value) {
    if (!el || textCache.get(el) === value) return;
    textCache.set(el, value);
    el.textContent = value;
  }

  function setClass(el, cls, on) {
    if (!el) return;
    const key = `class:${cls}`;
    let cache = attrCache.get(el);
    if (!cache) { cache = {}; attrCache.set(el, cache); }
    if (cache[key] === on) return;
    cache[key] = on;
    el.classList.toggle(cls, on);
  }

  function renderStick(s, x, y) {
    const { g } = s;
    const kx = g.x + clamp(x, -1, 1) * STICK_TRAVEL;
    const ky = g.y - STICK_REST_LIFT - clamp(y, -1, 1) * STICK_TRAVEL * 0.9;
    const r = KNOB_R * (1 - 0.06 * clamp(y, -1, 1));
    // Tapered shaft from pivot (wide) to knob (narrow), perpendicular to its direction
    const dx = kx - g.x;
    const dy = ky - g.y;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    const w0 = 4;
    const w1 = 2.4;
    const pts = [
      g.x + nx * w0, g.y + ny * w0,
      kx + nx * w1, ky + ny * w1,
      kx - nx * w1, ky - ny * w1,
      g.x - nx * w0, g.y - ny * w0,
    ].map(fmt);
    setAttr(s.shaft, 'points', `${pts[0]},${pts[1]} ${pts[2]},${pts[3]} ${pts[4]},${pts[5]} ${pts[6]},${pts[7]}`);
    const kxs = fmt(kx);
    const kys = fmt(ky);
    setAttr(s.knob, 'cx', kxs);
    setAttr(s.knob, 'cy', kys);
    setAttr(s.knob, 'r', fmt(r));
    setAttr(s.cap, 'cx', kxs);
    setAttr(s.cap, 'cy', kys);
    setAttr(s.cap, 'r', fmt(r * 0.6));
    setAttr(s.shadow, 'cx', fmt(kx + 2 + dx * 0.15));
    setAttr(s.shadow, 'cy', fmt(ky + 4 + Math.max(0, dy) * 0.1));
  }

  function renderSwitch(name, pos) {
    const spec = SWITCHES[name];
    const els = switchEls[name];
    if (spec.kind === 'momentary') {
      setAttr(els.cap, 'y', fmt(27 + pos * 4));
      setAttr(els.cap, 'height', fmt(10 - pos * 4));
      setClass(els.group, 'is-active', pos > 0.5);
      return;
    }
    // pos: 0 = up (away from pilot), 1 = middle, 2 = down (toward pilot) — foreshortened lever
    const tipLen = 22 - pos * 8.5;
    const tipX = spec.x;
    const tipY = SWITCH_PIVOT_Y - tipLen;
    setAttr(els.lever, 'x2', fmt(tipX));
    setAttr(els.lever, 'y2', fmt(tipY));
    setAttr(els.tip, 'cx', fmt(tipX));
    setAttr(els.tip, 'cy', fmt(tipY));
    setAttr(els.tip, 'r', fmt(3.6 + pos * 0.35));
    setClass(els.group, 'is-active', pos > 1.5);
    if (els.led) setClass(els.led, 'is-on', pos > 1.5);
  }

  function renderLcd() {
    setText(lcdTitleEl, target.title);
    for (const r of LCD_ROWS) {
      const v = r.key === 'throttle' ? target.throttle * 2 - 1 : target[r.key];
      const pct = Math.round(clamp(num(v), -1, 1) * 100);
      setText(lcdVals[r.key], `${pct > 0 ? '+' : ''}${pct}`);
      const w = Math.abs(pct) * 0.24;
      setAttr(lcdBars[r.key], 'x', fmt(pct >= 0 ? LCD.x + 100 : LCD.x + 100 - w));
      setAttr(lcdBars[r.key], 'width', fmt(w));
    }
  }

  function frame() {
    rafId = 0;
    if (destroyed) return;
    renderStick(sticks.L, target.yaw, target.throttle * 2 - 1);
    renderStick(sticks.R, target.roll, target.pitch);

    let settling = false;
    for (const name of Object.keys(SWITCHES)) {
      const goal = target.switches[name];
      let cur = shown.switches[name];
      const diff = goal - cur;
      if (Math.abs(diff) > 0.01) {
        cur += diff * 0.45;
        settling = true;
      } else {
        cur = goal;
      }
      shown.switches[name] = cur;
      renderSwitch(name, cur);
    }
    const potDiff = target.pot - shown.pot;
    shown.pot = Math.abs(potDiff) > 0.002 ? shown.pot + potDiff * 0.5 : target.pot;
    if (shown.pot !== target.pot) settling = true;
    setAttr(potEl, 'transform', `rotate(${fmt(shown.pot * 140)} 234 42)`);

    renderLcd();
    if (settling) schedule();
  }

  function schedule() {
    if (rafId || destroyed) return;
    rafId = typeof requestAnimationFrame === 'function'
      ? requestAnimationFrame(frame)
      : setTimeout(frame, 16);
  }

  function update(state = {}) {
    if (destroyed) return;
    const s = state.sticks || state;
    target.throttle = clamp(num(s.throttle), 0, 1);
    target.yaw = clamp(num(s.yaw), -1, 1);
    target.roll = clamp(num(s.roll), -1, 1);
    target.pitch = clamp(num(s.pitch), -1, 1);
    if (state.switches) {
      for (const name of Object.keys(SWITCHES)) {
        if (name in state.switches) target.switches[name] = clamp(num(state.switches[name]), 0, 2);
      }
    }
    if ('pot' in state) target.pot = clamp(num(state.pot), -1, 1);
    if (typeof state.title === 'string') target.title = state.title.slice(0, 18);
    schedule();
  }

  function setHighlight(next) {
    const key = next || null;
    if (key === highlight) return;
    highlight = key;
    for (const g of hlGroups) {
      g.classList.toggle('is-on', g.getAttribute('data-hl') === key);
    }
    svg.setAttribute('data-target', key || '');
  }

  function destroy() {
    destroyed = true;
    if (rafId) {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId);
      else clearTimeout(rafId);
    }
    rafId = 0;
    containerEl.innerHTML = '';
  }

  schedule();
  return { update, setHighlight, destroy };
}
