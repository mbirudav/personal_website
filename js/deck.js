/*
 * deck.js — the hero "deck": scrolling 3-band waveform, spinning platter
 * (drag to scratch/scrub), and the BPM / key / time readout.
 */
(function () {
  "use strict";
  const Site = window.Site;

  const SPAN_S = 5.5; // seconds of track visible across the waveform strip
  const COL_PX = 2;
  const IDLE_SPEED = 0.14; // slow-motion drift before you press play
  const BRAKE_RATE = 2.2; // how quickly the platter spins down after stop
  const DEG_PER_S = 200; // 33⅓ rpm
  const SCRUB_S_PER_DEG = 2 / DEG_PER_S;
  const MAX_DPR = 2;

  const COLORS = {
    lo: "#171614",
    mid: "#7d776c",
    hi: "#c9c2b4",
    grid: "rgba(23,22,20,0.08)",
    bar: "rgba(217,58,26,0.45)",
    head: "#d93a1a",
  };
  const PAST_ALPHA = 0.32;

  function formatTime(t) {
    const m = Math.floor(t / 60);
    const s = Math.floor(t % 60);
    const tenth = Math.floor((t * 10) % 10);
    return `${Site.pad2(m)}:${Site.pad2(s)}.${tenth}`;
  }

  Site.createDeck = function createDeck({ engine }) {
    const canvas = Site.byId("wave");
    const g = canvas.getContext("2d");
    const platter = Site.byId("platter");
    const jog = Site.byId("jog");
    const bpmEl = Site.byId("bpmVal");
    const timeEl = Site.byId("timeVal");
    const phaseCells = Array.from(document.querySelectorAll("#phase i"));
    // Tempo can change per track (each song has its own BPM), so it is re-read every frame.
    let bpm = engine.getBpm();
    let beatLen = 60 / bpm;
    let stepLen = beatLen / window.Beat.STEPS_PER_BEAT;
    const levels = { lo: 0, mid: 0, hi: 0 };
    const col = { lo: 0, mid: 0, hi: 0 };

    let width = 0, height = 0;
    let lo = new Float32Array(0), mid = new Float32Array(0), hi = new Float32Array(0);
    let time = 0, speed = IDLE_SPEED, angle = 0;
    let drag = null;
    let lastPhase = -1, lastTimeText = "", lastBpmText = "";

    function resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      const cols = Math.ceil(width / COL_PX);
      lo = new Float32Array(cols);
      mid = new Float32Array(cols);
      hi = new Float32Array(cols);
    }

    function drawGrid(t, cx, spp) {
      const tStart = t - cx * spp;
      const tEnd = t + (width - cx) * spp;
      for (let b = Math.max(0, Math.ceil(tStart / beatLen)); b * beatLen <= tEnd; b++) {
        const x = cx + (b * beatLen - t) / spp;
        g.fillStyle = b % 4 === 0 ? COLORS.bar : COLORS.grid;
        g.fillRect(Math.round(x), 0, 1, height);
      }
    }

    function fillBand(arr, scale, color, from, to, midY) {
      g.fillStyle = color;
      g.beginPath();
      for (let i = from; i < to; i++) {
        const h = arr[i] * scale * midY;
        if (h > 0) g.rect(i * COL_PX, midY - h, COL_PX - 0.6, h * 2);
      }
      g.fill();
    }

    function draw(t) {
      if (!width || !height) return;
      g.clearRect(0, 0, width, height);
      const cx = Math.round(width / 2);
      const spp = SPAN_S / width;
      const midY = height / 2;
      drawGrid(t, cx, spp);

      const cols = lo.length;
      for (let i = 0; i < cols; i++) {
        const tt = t + (i * COL_PX - cx) * spp;
        if (tt < 0) { lo[i] = mid[i] = hi[i] = 0; continue; }
        window.Beat.levelsAt(tt, stepLen, col);
        lo[i] = col.lo; mid[i] = col.mid; hi[i] = col.hi;
      }
      const split = Math.floor(cx / COL_PX);
      for (const [from, to, alpha] of [[0, split, PAST_ALPHA], [split, cols, 1]]) {
        g.globalAlpha = alpha;
        fillBand(lo, 0.95, COLORS.lo, from, to, midY);
        fillBand(mid, 0.72, COLORS.mid, from, to, midY);
        fillBand(hi, 0.42, COLORS.hi, from, to, midY);
      }
      g.globalAlpha = 1;
      g.fillStyle = COLORS.head;
      g.fillRect(cx - 1, 0, 2, height);
      g.beginPath();
      g.moveTo(cx - 6, 0); g.lineTo(cx + 6, 0); g.lineTo(cx, 7);
      g.moveTo(cx - 6, height); g.lineTo(cx + 6, height); g.lineTo(cx, height - 7);
      g.fill();
    }

    function pointerAngle(e) {
      const r = jog.getBoundingClientRect();
      return (Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2)) * 180) / Math.PI;
    }

    jog.addEventListener("pointerdown", (e) => {
      drag = { last: pointerAngle(e) };
      jog.setPointerCapture(e.pointerId);
      jog.classList.add("is-scratching");
    });
    jog.addEventListener("pointermove", (e) => {
      if (!drag) return;
      const a = pointerAngle(e);
      let d = a - drag.last;
      if (d > 180) d -= 360;
      if (d < -180) d += 360;
      drag.last = a;
      angle += d;
      if (!engine.isPlaying() && engine.heldTime() === null) time = Math.max(0, time + d * SCRUB_S_PER_DEG);
    });
    const endDrag = () => {
      drag = null;
      jog.classList.remove("is-scratching");
    };
    jog.addEventListener("pointerup", endDrag);
    jog.addEventListener("pointercancel", endDrag);

    /** Advance the deck clock. Returns the state everything else reacts to. */
    function refreshTempo() {
      bpm = engine.getBpm();
      beatLen = 60 / bpm;
      stepLen = beatLen / window.Beat.STEPS_PER_BEAT;
    }

    function update(dt, animate) {
      refreshTempo();
      const playing = engine.isPlaying();
      const held = engine.heldTime();
      if (playing) {
        time = engine.trackTime();
        speed = 1;
      } else {
        if (animate) speed += (IDLE_SPEED - speed) * Math.min(1, dt * BRAKE_RATE);
        if (held !== null) time = held; // paused Spotify track: hold its real position
        else if (animate && !drag) time += dt * speed;
      }
      if (animate && !drag) angle += dt * DEG_PER_S * speed;
      window.Beat.levelsAt(time, stepLen, levels);
      const energy = Site.clamp01((speed - IDLE_SPEED) / (1 - IDLE_SPEED));
      return { time, speed, energy, playing, levels };
    }

    function updateDisplay(st) {
      const timeText = formatTime(st.time);
      if (timeText !== lastTimeText) { timeEl.textContent = timeText; lastTimeText = timeText; }
      const bpmText = (bpm * st.speed).toFixed(2);
      if (bpmText !== lastBpmText) { bpmEl.textContent = bpmText; lastBpmText = bpmText; }
      const phase = Math.floor(st.time / beatLen) % 4;
      if (phase !== lastPhase) {
        phaseCells.forEach((c, i) => c.classList.toggle("on", i === phase));
        lastPhase = phase;
      }
    }

    function render(st, visible, animate) {
      if (!visible) return;
      updateDisplay(st);
      if (!animate) return;
      draw(st.time);
      platter.style.transform = `rotate(${angle.toFixed(2)}deg)`;
    }

    resize();
    draw(0);
    new ResizeObserver(() => { resize(); draw(time); }).observe(canvas);

    return { update, render, getTime: () => time };
  };
})();
