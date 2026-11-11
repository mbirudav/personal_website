/*
 * beat.js — a small Web Audio house groove plus a waveform model.
 * Both read the same arrangement, so the waveform on screen always
 * matches what you hear.
 */
(function () {
  "use strict";

  const STEPS_PER_BEAT = 4;
  const STEPS_PER_BAR = 16;
  const LOOP_BARS = 32;
  const LOOKAHEAD_MS = 25;
  const SCHEDULE_AHEAD_S = 0.15;
  const START_DELAY_S = 0.06;
  const MASTER_LEVEL = 0.7;
  const FADE_IN_S = 0.05;
  const FADE_OUT_S = 0.25;
  const SUSPEND_AFTER_MS = 400;
  const WAVE_LOOKBACK_STEPS = 6;

  // Parts enabled per bar
  const P_KICK = 1, P_HAT = 2, P_CLAP = 4, P_BASS = 8, P_STAB = 16;
  // Voices triggered per 16th step
  const V_KICK = 1, V_CLAP = 2, V_HAT_OPEN = 4, V_HAT_CLOSED = 8, V_BASS = 16, V_STAB = 32;

  const BASS_HZ = [55, 55, 65.41, 49]; // A1 A1 C2 G1, one per bar
  const STAB_HZ = [220, 261.63, 329.63, 392]; // A minor 7 (Camelot 8A)

  /** 32-bar loop: 4-bar intro, groove, 4-bar breakdown at bar 16, groove. */
  function barParts(bar) {
    const b = ((bar % LOOP_BARS) + LOOP_BARS) % LOOP_BARS;
    if (b < 4) return P_KICK | P_HAT;
    if (b >= 16 && b < 20) return P_HAT | P_BASS | P_STAB;
    return P_KICK | P_HAT | P_CLAP | P_BASS | (b % 4 === 3 ? P_STAB : 0);
  }

  function voicesAt(stepIndex) {
    const bar = Math.floor(stepIndex / STEPS_PER_BAR);
    const s = stepIndex - bar * STEPS_PER_BAR;
    const parts = barParts(bar);
    let v = 0;
    if ((parts & P_KICK) && s % 4 === 0) v |= V_KICK;
    if ((parts & P_CLAP) && (s === 4 || s === 12)) v |= V_CLAP;
    if ((parts & P_HAT) && s % 4 === 2) v |= V_HAT_OPEN;
    if ((parts & P_HAT) && (parts & P_CLAP) && s % 2 === 1) v |= V_HAT_CLOSED;
    if ((parts & P_BASS) && s % 4 !== 0) v |= V_BASS;
    if ((parts & P_STAB) && s === 10) v |= V_STAB;
    return v;
  }

  /** Low / mid / high energy (0..1) of the track at time t seconds. Writes into `out`. */
  function levelsAt(t, stepLen, out) {
    let lo = 0.03, mid = 0.02, hi = 0.015;
    if (t >= 0) {
      const cur = Math.floor(t / stepLen);
      for (let k = 0; k < WAVE_LOOKBACK_STEPS && cur - k >= 0; k++) {
        const step = cur - k;
        const v = voicesAt(step);
        if (v === 0) continue;
        const dt = t - step * stepLen;
        if (v & V_KICK) { lo += Math.exp(-dt * 7); mid += 0.3 * Math.exp(-dt * 30); }
        if (v & V_CLAP) { mid += 0.75 * Math.exp(-dt * 14); hi += 0.3 * Math.exp(-dt * 20); }
        if (v & V_HAT_OPEN) hi += 0.7 * Math.exp(-dt * 16);
        if (v & V_HAT_CLOSED) hi += 0.3 * Math.exp(-dt * 40);
        if (v & V_BASS) { lo += 0.42 * Math.exp(-dt * 11); mid += 0.18 * Math.exp(-dt * 14); }
        if (v & V_STAB) { mid += 0.55 * Math.exp(-dt * 3.2); hi += 0.15 * Math.exp(-dt * 5); }
      }
    }
    out.lo = Math.min(1, lo);
    out.mid = Math.min(1, mid);
    out.hi = Math.min(1, hi);
    return out;
  }

  function makeNoise(ctx) {
    const buf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    return buf;
  }

  function createEngine(bpm) {
    const stepLen = 60 / bpm / STEPS_PER_BEAT;
    const listeners = new Set();
    let ctx = null, master = null, fxIn = null, noise = null;
    let timer = null, suspendTimer = null;
    let nextStep = 0, nextTime = 0, t0 = 0, offset = 0, playing = false;

    const notify = () => listeners.forEach((fn) => fn(playing));

    function build() {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) throw new Error("Web Audio is not supported in this browser");
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = 0;
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.ratio.value = 4;
      comp.attack.value = 0.003;
      comp.release.value = 0.2;
      master.connect(comp).connect(ctx.destination);

      // Dotted-eighth echo send for claps and stabs.
      fxIn = ctx.createGain();
      fxIn.gain.value = 0.35;
      const delay = ctx.createDelay(1);
      delay.delayTime.value = stepLen * 3;
      const feedback = ctx.createGain();
      feedback.gain.value = 0.38;
      const tone = ctx.createBiquadFilter();
      tone.type = "lowpass";
      tone.frequency.value = 2400;
      fxIn.connect(delay);
      delay.connect(tone);
      tone.connect(feedback);
      feedback.connect(delay);
      tone.connect(master);

      noise = makeNoise(ctx);
    }

    function kick(t) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(160, t);
      osc.frequency.exponentialRampToValueAtTime(45, t + 0.12);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(1, t + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.42);
      osc.connect(g).connect(master);
      osc.start(t);
      osc.stop(t + 0.45);
    }

    function noiseHit(t, { type, freq, q, peak, decay, send }) {
      const src = ctx.createBufferSource();
      src.buffer = noise;
      const f = ctx.createBiquadFilter();
      f.type = type;
      f.frequency.value = freq;
      f.Q.value = q;
      const g = ctx.createGain();
      g.gain.setValueAtTime(peak, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
      src.connect(f).connect(g).connect(master);
      if (send) g.connect(fxIn);
      src.start(t, Math.random() * 0.5);
      src.stop(t + decay + 0.02);
    }

    function clap(t) {
      const opts = { type: "bandpass", freq: 1500, q: 0.9, peak: 0.45, decay: 0.16, send: true };
      noiseHit(t, opts);
      noiseHit(t + 0.012, { ...opts, peak: 0.3, send: false });
    }

    function bass(t, hz, accent) {
      const osc = ctx.createOscillator();
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(hz, t);
      const f = ctx.createBiquadFilter();
      f.type = "lowpass";
      f.Q.value = 6;
      f.frequency.setValueAtTime(accent ? 1100 : 700, t);
      f.frequency.exponentialRampToValueAtTime(160, t + 0.12);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(accent ? 0.32 : 0.22, t + 0.005);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.13);
      osc.connect(f).connect(g).connect(master);
      osc.start(t);
      osc.stop(t + 0.15);
    }

    function stab(t) {
      const f = ctx.createBiquadFilter();
      f.type = "lowpass";
      f.frequency.setValueAtTime(2600, t);
      f.frequency.exponentialRampToValueAtTime(500, t + 0.5);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.09, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.6);
      f.connect(g);
      g.connect(master);
      g.connect(fxIn);
      STAB_HZ.forEach((hz, i) => {
        const osc = ctx.createOscillator();
        osc.type = "sawtooth";
        osc.frequency.value = hz;
        osc.detune.value = i % 2 ? 7 : -7;
        osc.connect(f);
        osc.start(t);
        osc.stop(t + 0.65);
      });
    }

    function scheduleStep(stepIndex, time) {
      const v = voicesAt(stepIndex);
      const bar = Math.floor(stepIndex / STEPS_PER_BAR);
      if (v & V_KICK) kick(time);
      if (v & V_CLAP) clap(time);
      if (v & V_HAT_OPEN) noiseHit(time, { type: "highpass", freq: 7500, q: 0.7, peak: 0.22, decay: 0.09 });
      if (v & V_HAT_CLOSED) noiseHit(time, { type: "highpass", freq: 9000, q: 0.7, peak: 0.07, decay: 0.03 });
      if (v & V_BASS) bass(time, BASS_HZ[bar % BASS_HZ.length], stepIndex % 4 === 2);
      if (v & V_STAB) stab(time);
    }

    function tick() {
      while (nextTime < ctx.currentTime + SCHEDULE_AHEAD_S) {
        scheduleStep(nextStep, nextTime);
        nextStep++;
        nextTime += stepLen;
      }
    }

    /** Start playing from (just after) track position `fromTime`. Returns false if audio is unavailable. */
    function start(fromTime) {
      if (playing) return true;
      try {
        if (!ctx) build();
      } catch (err) {
        console.error("Audio engine failed to start:", err);
        return false;
      }
      clearTimeout(suspendTimer);
      ctx.resume().catch((err) => {
        console.error("Audio context could not resume:", err);
        stop();
      });
      nextStep = Math.max(0, Math.ceil((fromTime || 0) / stepLen));
      offset = nextStep * stepLen;
      t0 = ctx.currentTime + START_DELAY_S;
      nextTime = t0;
      const now = ctx.currentTime;
      master.gain.cancelScheduledValues(now);
      master.gain.setValueAtTime(master.gain.value, now);
      master.gain.linearRampToValueAtTime(MASTER_LEVEL, t0 + FADE_IN_S);
      playing = true;
      tick();
      timer = setInterval(tick, LOOKAHEAD_MS);
      notify();
      return true;
    }

    function stop() {
      if (!playing) return;
      playing = false;
      clearInterval(timer);
      timer = null;
      const now = ctx.currentTime;
      master.gain.cancelScheduledValues(now);
      master.gain.setValueAtTime(master.gain.value, now);
      master.gain.linearRampToValueAtTime(0, now + FADE_OUT_S);
      suspendTimer = setTimeout(() => {
        if (!playing) ctx.suspend().catch((err) => console.warn("Audio suspend failed:", err));
      }, SUSPEND_AFTER_MS);
      notify();
    }

    /** Current audible track position in seconds, or null when stopped. */
    function trackTime() {
      if (!playing) return null;
      const heard = ctx.currentTime - (ctx.outputLatency || 0);
      return offset + Math.max(0, heard - t0);
    }

    return {
      kind: "synth",
      start,
      stop,
      trackTime,
      heldTime: () => null,
      getBpm: () => bpm,
      isPlaying: () => playing,
      onChange: (fn) => listeners.add(fn),
      onTrack: () => {},
      onError: () => {},
    };
  }

  window.Beat = { createEngine, levelsAt, STEPS_PER_BEAT };
})();
