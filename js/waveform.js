/*
 * waveform.js — a DJ-style 3-band waveform strip under the intro, in the colours
 * DJ software uses: blue = lows (kick and bass), orange = mids, white = highs.
 * Beat grid lines on every beat, red ticks on every bar, blue cue lines every
 * 16 bars, and a playhead in the middle with the bar count beside it.
 *
 * Spotify's player doesn't expose the audio, so the shape is drawn from the beat:
 * a four-on-the-floor pattern at the song's BPM, with a breakdown (no kick) in the
 * last 4 bars of every 16. It scrolls in time with the song and holds when paused.
 */
(function () {
  "use strict";
  const Site = window.Site;

  const SPAN_S = 9;            // seconds of track visible across the strip
  const COL_PX = 2;            // width of one waveform column
  const BEATS_PER_BAR = 4;
  const BARS_PER_PHRASE = 16;
  const BREAKDOWN_BARS = 4;    // last bars of each phrase have no kick
  const PAST_ALPHA = 0.55;     // what already played is dimmed
  const MAX_DPR = 2;
  const MAX_DT_S = 0.1;
  const DEFAULT_BPM = 124;

  const COLORS = {
    lo: "#2f6bff",
    mid: "#f2a33a",
    hi: "#ffffff",
    beat: "rgba(255,255,255,0.35)",
    bar: "#ff3b30",
    cue: "#2f6bff",
    head: "#ffffff",
  };

  /** Deterministic noise in 0..1, so the same song always draws the same shape. */
  const noise = (n, seed) => {
    const x = Math.sin(n * 12.9898 + seed * 78.233) * 43758.5453;
    return x - Math.floor(x);
  };
  const seedOf = (id) => [...String(id || "beat")].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) % 9973, 7);

  /** Band levels (0..1) at time t seconds. */
  function levelsAt(t, beatLen, seed, out) {
    const beat = t / beatLen;
    const b = Math.floor(beat);
    const f = beat - b;
    const bar = Math.floor(b / BEATS_PER_BAR);
    const inBar = ((b % BEATS_PER_BAR) + BEATS_PER_BAR) % BEATS_PER_BAR;
    const breakdown = (bar % BARS_PER_PHRASE) >= BARS_PER_PHRASE - BREAKDOWN_BARS;
    // Per-column jitter, so the bands look like audio rather than smooth envelopes.
    const n = Math.floor(t * 240);
    const g1 = noise(n, seed), g2 = noise(n, seed + 3), g3 = noise(n, seed + 5);

    const ATTACK = 0.03;
    const kick = breakdown ? 0 : f < ATTACK ? f / ATTACK : Math.exp(-(f - ATTACK) * 4.5);
    const bass = breakdown ? 0 : 0.28 * (0.6 + 0.4 * Math.cos(f * Math.PI)) * (0.8 + 0.4 * noise(b, seed + 1));
    const snare = inBar === 1 || inBar === 3 ? Math.exp(-f * 7) : 0;
    const step = beat * 4;
    const sf = step - Math.floor(step);
    const hat = (Math.floor(step) % 2 === 1 ? 0.5 : 0.18) * Math.exp(-sf * 8);
    const melody = 0.14 * noise(b * 4 + Math.floor(sf * 4), seed + 2);

    out.lo = Math.min(1, (0.85 * kick + bass) * (0.72 + 0.28 * g1));
    out.mid = Math.min(1, (0.3 + 0.45 * snare + melody + (breakdown ? 0.12 : 0)) * (0.7 + 0.3 * g2));
    out.hi = Math.min(1, (0.1 + hat + 0.4 * snare) * (0.55 + 0.45 * g3));
    return out;
  }

  Site.createWaveform = function createWaveform({ engine }) {
    const canvas = Site.byId("wave");
    const label = Site.byId("waveLabel");
    if (!canvas) return;
    const g = canvas.getContext("2d");

    let width = 0, height = 0, cols = 0;
    let seed = seedOf(engine.current && engine.current() && engine.current().id);
    let time = 0, last = performance.now(), lastDrawn = -1, visible = true, lastLabel = "";
    const col = { lo: 0, mid: 0, hi: 0 };
    let lo = new Float32Array(0), mid = new Float32Array(0), hi = new Float32Array(0);

    function resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      cols = Math.ceil(width / COL_PX);
      lo = new Float32Array(cols); mid = new Float32Array(cols); hi = new Float32Array(cols);
      lastDrawn = -1;
    }

    function fillBand(arr, scale, color, from, to, midY) {
      g.fillStyle = color;
      g.beginPath();
      for (let i = from; i < to; i++) {
        const h = arr[i] * scale * midY;
        if (h > 0.5) g.rect(i * COL_PX, midY - h, COL_PX - 0.5, h * 2);
      }
      g.fill();
    }

    function drawGrid(t, cx, spp, beatLen) {
      const tStart = t - cx * spp;
      const tEnd = t + (width - cx) * spp;
      const tick = Math.max(4, Math.round(height * 0.07));
      for (let b = Math.max(0, Math.ceil(tStart / beatLen)); b * beatLen <= tEnd; b++) {
        const x = Math.round(cx + (b * beatLen - t) / spp);
        if (b % (BEATS_PER_BAR * BARS_PER_PHRASE) === 0) {
          g.fillStyle = COLORS.cue;
          g.fillRect(x - 1, 0, 2, height);
        } else {
          g.fillStyle = COLORS.beat;
          g.fillRect(x, 0, 1, height);
        }
        if (b % BEATS_PER_BAR === 0) {
          g.fillStyle = COLORS.bar;
          g.fillRect(x - 1, 0, 3, tick);
          g.fillRect(x - 1, height - tick, 3, tick);
        }
      }
    }

    function draw(t) {
      if (!width || !height) return;
      const beatLen = 60 / (Number(engine.getBpm()) || DEFAULT_BPM);
      const cx = Math.round(width / 2);
      const spp = SPAN_S / width;
      const midY = height / 2;
      g.clearRect(0, 0, width, height);
      for (let i = 0; i < cols; i++) {
        const tt = t + (i * COL_PX - cx) * spp;
        if (tt < 0) { lo[i] = mid[i] = hi[i] = 0; continue; }
        levelsAt(tt, beatLen, seed, col);
        lo[i] = col.lo; mid[i] = col.mid; hi[i] = col.hi;
      }
      const split = Math.floor(cx / COL_PX);
      for (const [from, to, alpha] of [[0, split, PAST_ALPHA], [split, cols, 1]]) {
        g.globalAlpha = alpha;
        fillBand(lo, 0.95, COLORS.lo, from, to, midY);
        fillBand(mid, 0.78, COLORS.mid, from, to, midY);
        fillBand(hi, 0.46, COLORS.hi, from, to, midY);
      }
      g.globalAlpha = 1;
      drawGrid(t, cx, spp, beatLen);
      g.fillStyle = COLORS.head;
      g.fillRect(cx - 1, 0, 2, height);

      const beats = Math.floor(t / beatLen);
      const text = `${Math.floor(beats / BEATS_PER_BAR) + 1}.${(beats % BEATS_PER_BAR) + 1} Bars`;
      if (text !== lastLabel) { label.textContent = text; lastLabel = text; }
      lastDrawn = t;
    }

    function frame(now) {
      const dt = Math.min(MAX_DT_S, (now - last) / 1000);
      last = now;
      if (engine.isPlaying()) {
        const tt = engine.trackTime();
        time = tt === null ? time + dt : tt;
      } else {
        const held = engine.heldTime();
        if (held !== null) time = held;
      }
      if (visible && time !== lastDrawn && !Site.reducedMotion.matches) draw(time);
      requestAnimationFrame(frame);
    }

    if (engine.onTrack) engine.onTrack((song) => {
      seed = seedOf(song && song.id);
      time = 0;
      lastDrawn = -1;
      draw(0);
    });
    new IntersectionObserver((entries) => entries.forEach((e) => { visible = e.isIntersecting; })).observe(canvas);
    new ResizeObserver(() => { resize(); draw(time); }).observe(canvas);
    resize();
    draw(0);
    requestAnimationFrame(frame);
  };
})();
