/*
 * turntable.js — the record next to the intro. It spins at 33⅓ rpm while music
 * plays and coasts to a stop when it pauses. The label shows the album cover
 * of the song playing. Drag it to scratch; click it to play or pause.
 */
(function () {
  "use strict";
  const Site = window.Site;

  const DEG_PER_S = 200;      // 33⅓ rpm
  const SPIN_UP_RATE = 3;     // how fast it reaches full speed
  const BRAKE_RATE = 1.6;     // how fast it coasts to a stop
  const CLICK_MAX_DEG = 4;    // less movement than this counts as a click, not a scratch
  const MAX_DT_S = 0.1;

  Site.createTurntable = function createTurntable({ engine }) {
    const jog = Site.byId("jog");
    const platter = Site.byId("platter");
    if (!jog || !platter) return;

    let angle = 0, speed = 0, drag = null, last = performance.now();

    const label = platter.querySelector(".label");
    const cover = Site.el("img", { class: "cover", alt: "", decoding: "async" });
    cover.hidden = true;
    cover.addEventListener("load", () => { cover.hidden = false; label.classList.add("has-cover"); });
    cover.addEventListener("error", () => showCover(""));
    label.prepend(cover);
    function showCover(src) {
      if (!src) {
        cover.hidden = true;
        cover.removeAttribute("src");
        label.classList.remove("has-cover");
        return;
      }
      if (cover.getAttribute("src") !== src) cover.src = src; // the load handler reveals it
    }
    if (engine.kind === "spotify") {
      const coverFor = (song) => {
        if (!song) return;
        Site.fetchTrackInfo(song.id).then((info) => {
          if (engine.current() === song) showCover(info.cover);
        });
      };
      engine.onTrack(coverFor);
      coverFor(engine.current());
    }

    const pointerAngle = (e) => {
      const r = jog.getBoundingClientRect();
      return (Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2)) * 180) / Math.PI;
    };

    jog.addEventListener("pointerdown", (e) => {
      drag = { last: pointerAngle(e), moved: 0 };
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
      drag.moved += Math.abs(d);
      angle += d;
    });
    const endDrag = (toggle) => {
      if (drag && toggle && drag.moved < CLICK_MAX_DEG) document.querySelector("[data-play]")?.click();
      drag = null;
      jog.classList.remove("is-scratching");
    };
    jog.addEventListener("pointerup", () => endDrag(true));
    jog.addEventListener("pointercancel", () => endDrag(false));
    jog.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      e.preventDefault();
      document.querySelector("[data-play]")?.click();
    });

    function frame(now) {
      const dt = Math.min(MAX_DT_S, (now - last) / 1000);
      last = now;
      if (!Site.reducedMotion.matches && !drag) {
        const target = engine.isPlaying() ? 1 : 0;
        const rate = target > speed ? SPIN_UP_RATE : BRAKE_RATE;
        speed += (target - speed) * Math.min(1, dt * rate);
        if (speed < 0.002) speed = 0;
        angle += dt * DEG_PER_S * speed;
      }
      platter.style.transform = `rotate(${angle.toFixed(2)}deg)`;
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  };
})();
