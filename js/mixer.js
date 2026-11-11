/*
 * mixer.js — core beliefs as mixer channels. Picking a channel pushes its
 * fader to the top, dips the others, and crossfades its text into view.
 */
(function () {
  "use strict";
  const Site = window.Site;
  const { el, pad2 } = Site;

  const VU_SEGMENTS = 10;
  const DIP = 0.42; // inactive faders sit at this fraction of their level
  const SWAP_MS = 220;
  const VU_JITTER_MS = 90;
  const BANDS = ["lo", "mid", "hi"];

  Site.createMixer = function createMixer({ beliefs, channelsEl, viewEl }) {
    const total = beliefs.length;
    const view = {
      num: el("div", { class: "bv-num", "aria-hidden": "true" }),
      meta: el("p", { class: "bv-meta" }),
      title: el("h3", { class: "bv-title" }),
      body: el("p", { class: "bv-body" }),
    };
    viewEl.append(view.num, view.meta, view.title, view.body);

    const strips = beliefs.map((b, i) => {
      const segs = Array.from({ length: VU_SEGMENTS }, () => el("i"));
      const btn = el(
        "button",
        {
          class: "channel",
          type: "button",
          "aria-pressed": "false",
          "aria-controls": viewEl.id,
          "aria-label": `${b.label}: ${b.title}`,
          style: { "--pos": "0" },
        },
        [
          el("span", { class: "ch-num", text: `CH ${i + 1}` }),
          el("span", { class: "knob", "aria-hidden": "true" }),
          el("span", { class: "strip", "aria-hidden": "true" }, [
            el("span", { class: "vu" }, segs),
            el("span", { class: "fader" }, [el("span", { class: "cap" })]),
          ]),
          el("span", { class: "ch-label", text: b.label, "data-path": `beliefs.${i}.label` }),
        ]
      );
      btn.addEventListener("click", () => select(i));
      channelsEl.append(btn);
      return { btn, segs, lit: -1 };
    });

    let active = -1, armed = false, swapTimer = null;

    function setPositions() {
      strips.forEach((s, i) => {
        const level = Site.clamp01(beliefs[i].level ?? 0.8);
        const pos = !armed ? 0 : i === active ? 1 : level * DIP;
        s.btn.style.setProperty("--pos", pos.toFixed(3));
        s.btn.setAttribute("aria-pressed", String(i === active));
      });
    }

    function fillView(i) {
      // Read the live content so edits made in the editor survive switching channels.
      const b = (Site.store ? Site.store.get().beliefs?.[i] : null) || beliefs[i];
      view.num.textContent = `No. ${pad2(i + 1)}`;
      view.meta.textContent = `CH ${pad2(i + 1)} / ${pad2(total)} — ${b.label}`;
      view.title.textContent = b.title;
      view.body.textContent = b.body;
      view.title.dataset.path = `beliefs.${i}.title`;
      view.body.dataset.path = `beliefs.${i}.body`;
      viewEl.classList.remove("swap");
    }

    function select(i, instant) {
      if (i === active || !strips[i]) return;
      active = i;
      setPositions();
      clearTimeout(swapTimer);
      if (instant || Site.reducedMotion.matches) return fillView(i);
      viewEl.classList.add("swap");
      swapTimer = setTimeout(() => fillView(i), SWAP_MS);
    }

    function arm() {
      if (armed) return;
      armed = true;
      setPositions();
    }

    function update(levels, playing, now) {
      const jitterSlot = Math.floor(now / VU_JITTER_MS);
      strips.forEach((s, i) => {
        const gain = i === active ? 1 : DIP;
        const raw = playing
          ? levels[BANDS[i % BANDS.length]] * gain * (0.7 + 0.3 * Site.hash(jitterSlot + i * 17))
          : 0.08 + 0.06 * Math.sin(now / 400 + i);
        const lit = Math.round(Site.clamp01(raw) * VU_SEGMENTS);
        if (lit === s.lit) return;
        s.segs.forEach((seg, k) => seg.classList.toggle("on", k < lit));
        s.lit = lit;
      });
    }

    channelsEl.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
      e.preventDefault();
      const next = (active + (e.key === "ArrowRight" ? 1 : -1) + total) % total;
      strips[next].btn.focus();
      select(next);
    });

    if (total) select(0, true);
    return { update, arm };
  };
})();
