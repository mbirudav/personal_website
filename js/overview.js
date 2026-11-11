/*
 * overview.js — the full-track waveform under the top bar.
 * The whole page is the track: the playhead is your scroll position,
 * the red markers are the hot cues (sections). Click or drag to scrub.
 */
(function () {
  "use strict";
  const Site = window.Site;

  const BAR_W = 2;
  const GAP = 1;
  const MAX_DPR = 2;
  const UNPLAYED = "#d3ccbf";
  const PLAYED = "#171614";
  const ACCENT = "#d93a1a";

  Site.createOverview = function createOverview({ canvas, sections }) {
    const g = canvas.getContext("2d");
    let w = 0, h = 0, maxScroll = 1, marks = [], queued = false;

    function measure() {
      const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
      w = canvas.clientWidth;
      h = canvas.clientHeight;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      marks = sections
        .filter((el) => el.offsetParent) // hidden while a post or project is open
        .map((el) => Site.clamp01((el.getBoundingClientRect().top + window.scrollY) / maxScroll));
      schedule();
    }

    function draw() {
      queued = false;
      if (!w || !h) return;
      const progress = Site.clamp01(window.scrollY / maxScroll);
      const head = progress * w;
      g.clearRect(0, 0, w, h);
      const n = Math.floor(w / (BAR_W + GAP));
      for (let i = 0; i < n; i++) {
        const x = i * (BAR_W + GAP);
        const env = 0.55 + 0.45 * Math.abs(Math.sin(i * 0.045));
        const amp = 0.18 + 0.82 * Site.hash(i * 7 + 3) * env;
        const bh = Math.max(2, amp * (h - 8));
        g.fillStyle = x < head ? PLAYED : UNPLAYED;
        g.fillRect(x, (h - bh) / 2, BAR_W, bh);
      }
      g.fillStyle = ACCENT;
      for (const p of marks) {
        const x = Math.round(p * (w - 7));
        g.beginPath();
        g.moveTo(x, 0); g.lineTo(x + 7, 0); g.lineTo(x, 8);
        g.fill();
      }
      g.fillRect(Math.round(head) - 1, 0, 2, h);
    }

    function schedule() {
      if (queued) return;
      queued = true;
      requestAnimationFrame(draw);
    }

    let scrubbing = false;
    function scrubTo(e) {
      const r = canvas.getBoundingClientRect();
      const p = Site.clamp01((e.clientX - r.left) / r.width);
      window.scrollTo({ top: p * maxScroll, behavior: "instant" });
    }
    canvas.addEventListener("pointerdown", (e) => {
      scrubbing = true;
      canvas.setPointerCapture(e.pointerId);
      scrubTo(e);
    });
    canvas.addEventListener("pointermove", (e) => scrubbing && scrubTo(e));
    const end = () => { scrubbing = false; };
    canvas.addEventListener("pointerup", end);
    canvas.addEventListener("pointercancel", end);

    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("site:view", measure);
    new ResizeObserver(measure).observe(document.body);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(measure);
    measure();

    return { measure };
  };
})();
