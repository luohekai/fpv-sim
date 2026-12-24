// Procedural Web Audio API 4-motor brushless quadcopter synthesizer,
// prop-whoosh wind filter, gate chimes, and crash thud foley.
// Zero external audio files; safe no-op in headless/Node environments.

export function createFpvAudio() {
  let ctx = null;
  let masterGain = null;
  let motorNodes = [];
  let noiseGain = null;
  let noiseFilter = null;
  let enabled = true;
  let volume = 0.6;
  let initialized = false;
  let disposed = false;

  // Stereo pan positions matching [RR, FR, RL, FL]
  const panPositions = [0.35, 0.35, -0.35, -0.35];
  const detuneMult = [0.985, 1.012, 1.004, 0.992];

  function ensureContext() {
    if (disposed || initialized) return ctx;
    const AudioCtx = typeof window !== 'undefined'
      ? (window.AudioContext || window.webkitAudioContext)
      : null;
    if (!AudioCtx) return null;

    try {
      ctx = new AudioCtx();
      masterGain = ctx.createGain();
      masterGain.gain.value = enabled ? volume * 0.42 : 0;
      masterGain.connect(ctx.destination);

      // Build 4 individual motor harmonic voices
      motorNodes = [];
      for (let i = 0; i < 4; i++) {
        const oscMain = ctx.createOscillator();
        oscMain.type = 'sawtooth';
        oscMain.frequency.value = 110;

        const oscSub = ctx.createOscillator();
        oscSub.type = 'triangle';
        oscSub.frequency.value = 55;

        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = 420;
        lp.Q.value = 1.6;

        const vGain = ctx.createGain();
        vGain.gain.value = 0;

        const panner = typeof ctx.createStereoPanner === 'function' ? ctx.createStereoPanner() : null;
        if (panner) panner.pan.value = panPositions[i];

        const subGain = ctx.createGain();
        subGain.gain.value = 0.55;

        oscMain.connect(lp);
        oscSub.connect(subGain);
        subGain.connect(lp);
        lp.connect(vGain);
        if (panner) {
          vGain.connect(panner);
          panner.connect(masterGain);
        } else {
          vGain.connect(masterGain);
        }

        oscMain.start();
        oscSub.start();
        motorNodes.push({ oscMain, oscSub, lp, vGain, detune: detuneMult[i] });
      }

      // Shared white-noise buffer for prop wash & high-speed air whoosh
      const bufferSize = ctx.sampleRate * 2;
      const noiseBuf = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const data = noiseBuf.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      const noiseSrc = ctx.createBufferSource();
      noiseSrc.buffer = noiseBuf;
      noiseSrc.loop = true;

      noiseFilter = ctx.createBiquadFilter();
      noiseFilter.type = 'bandpass';
      noiseFilter.frequency.value = 600;
      noiseFilter.Q.value = 0.7;

      noiseGain = ctx.createGain();
      noiseGain.gain.value = 0;

      noiseSrc.connect(noiseFilter);
      noiseFilter.connect(noiseGain);
      noiseGain.connect(masterGain);
      noiseSrc.start();

      initialized = true;
    } catch {
      ctx = null;
      initialized = false;
    }
    return ctx;
  }

  function unlock() {
    if (disposed) return;
    const ac = ensureContext();
    if (ac && ac.state === 'suspended') {
      ac.resume().catch(() => {});
    }
  }

  function setEnabled(bool) {
    enabled = Boolean(bool);
    if (masterGain && ctx) {
      masterGain.gain.setTargetAtTime(enabled ? volume * 0.42 : 0, ctx.currentTime, 0.03);
    }
  }

  function isEnabled() {
    return enabled;
  }

  function setVolume(v01) {
    const clamped = Number.isFinite(v01) ? Math.max(0, Math.min(1, v01)) : volume;
    volume = clamped;
    if (masterGain && ctx) {
      masterGain.gain.setTargetAtTime(enabled ? volume * 0.42 : 0, ctx.currentTime, 0.03);
    }
  }

  function getVolume() {
    return volume;
  }

  function update(physicsState) {
    if (disposed || !ctx || ctx.state !== 'running' || !initialized) return;
    const now = ctx.currentTime;

    if (!enabled || !physicsState || !physicsState.armed || physicsState.crashed) {
      for (let i = 0; i < motorNodes.length; i++) {
        motorNodes[i].vGain.gain.setTargetAtTime(0, now, 0.05);
      }
      if (noiseGain) noiseGain.gain.setTargetAtTime(0, now, 0.05);
      return;
    }

    const norms = physicsState.motorNormalized || [0, 0, 0, 0];
    const speedMs = Math.max(0, physicsState.speedMs || 0);
    let avgNorm = 0;

    for (let i = 0; i < motorNodes.length; i++) {
      const m = motorNodes[i];
      const n = Math.max(0, Math.min(1, norms[i] || 0));
      avgNorm += n * 0.25;
      // 3-blade 5" prop blade-pass frequency feel: ~125 Hz idle -> ~760 Hz full throttle
      const baseFreq = (118 + n * 640) * m.detune;
      m.oscMain.frequency.setTargetAtTime(baseFreq, now, 0.025);
      m.oscSub.frequency.setTargetAtTime(baseFreq * 0.5, now, 0.025);
      m.lp.frequency.setTargetAtTime(360 + n * 2100, now, 0.03);
      m.vGain.gain.setTargetAtTime(0.025 + n * 0.14, now, 0.03);
    }

    if (noiseGain && noiseFilter) {
      const windLevel = Math.min(1, speedMs / 38);
      noiseFilter.frequency.setTargetAtTime(480 + avgNorm * 1400 + windLevel * 1100, now, 0.04);
      noiseGain.gain.setTargetAtTime(0.02 + avgNorm * 0.16 + windLevel * 0.18, now, 0.04);
    }
  }

  function playGateChime(isRecord = false) {
    if (disposed || !enabled) return;
    const ac = ensureContext();
    if (!ac || ac.state !== 'running') return;

    const now = ac.currentTime;
    const notes = isRecord ? [587.33, 880.0, 1174.66, 1567.98] : [659.25, 987.77];
    notes.forEach((freq, idx) => {
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = 'triangle';
      const t0 = now + idx * (isRecord ? 0.07 : 0.06);
      osc.frequency.setValueAtTime(freq, t0);
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(0.28, t0 + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + (isRecord ? 0.34 : 0.22));
      osc.connect(gain);
      gain.connect(masterGain);
      osc.start(t0);
      osc.stop(t0 + 0.38);
    });
  }

  function playCrashThud(intensity01 = 0.7) {
    if (disposed || !enabled) return;
    const ac = ensureContext();
    if (!ac || ac.state !== 'running') return;

    const intensity = Math.max(0.1, Math.min(1, Number.isFinite(intensity01) ? intensity01 : 0.7));
    const now = ac.currentTime;

    // Low body thump
    const osc = ac.createOscillator();
    const g = ac.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(140 * (0.8 + intensity * 0.4), now);
    osc.frequency.exponentialRampToValueAtTime(34, now + 0.16);
    g.gain.setValueAtTime(0.45 * intensity, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.19);
    osc.connect(g);
    g.connect(masterGain);
    osc.start(now);
    osc.stop(now + 0.22);

    // Short crunchy prop-scrape noise burst
    const len = Math.floor(ac.sampleRate * 0.14);
    const buf = ac.createBuffer(1, len, ac.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      ch[i] = (Math.random() * 2 - 1) * (1 - i / len);
    }
    const src = ac.createBufferSource();
    src.buffer = buf;
    const lp = ac.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 650 + intensity * 900;
    const ng = ac.createGain();
    ng.gain.setValueAtTime(0.28 * intensity, now);
    ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);
    src.connect(lp);
    lp.connect(ng);
    ng.connect(masterGain);
    src.start(now);
  }

  function dispose() {
    disposed = true;
    if (ctx) {
      ctx.close().catch(() => {});
      ctx = null;
    }
    motorNodes = [];
    initialized = false;
  }

  return {
    unlock,
    setEnabled,
    isEnabled,
    setVolume,
    getVolume,
    update,
    playGateChime,
    playCrashThud,
    dispose,
  };
}
