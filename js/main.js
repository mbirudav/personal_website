/* main.js — boot, scroll reveals, hot-cue nav, play buttons, frame loop. */
(function () {
  "use strict";
  const Site = window.Site;
  const DEFAULT_BPM = 124;
  const IDLE_BEAT_SCALE = 0.25;
  const MAX_DT_S = 0.1;
  const ACTIVE_LINE = 0.45;

  function setupReveal() {
    const items = document.querySelectorAll(".reveal");
    if (Site.reducedMotion.matches || !("IntersectionObserver" in window)) {
      items.forEach((n) => n.classList.add("in"));
      return;
    }
    const io = new IntersectionObserver(
      (entries) => entries.forEach((e) => {
        if (!e.isIntersecting) return;
        e.target.classList.add("in");
        io.unobserve(e.target);
      }),
      { threshold: 0.12, rootMargin: "0px 0px -8% 0px" }
    );
    items.forEach((n) => io.observe(n));
  }

  function setupCueNav(sections) {
    const cues = Array.from(document.querySelectorAll(".cue"));
    let current = "", queued = false;
    // Active section = the last one whose top has passed 45% of the viewport.
    function update() {
      queued = false;
      const line = window.innerHeight * ACTIVE_LINE;
      let id = sections[0] ? sections[0].id : "";
      const reading = Site.reader.section();
      if (reading) id = reading; // the open post/project belongs to that section
      else for (const s of sections) if (s.getBoundingClientRect().top <= line) id = s.id;
      if (id === current) return;
      current = id;
      cues.forEach((c) => c.classList.toggle("is-active", c.hash === `#${id}`));
    }
    const schedule = () => { if (!queued) { queued = true; requestAnimationFrame(update); } };
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    window.addEventListener("site:view", schedule);
    update();
  }

  function setupHotkeys() {
    document.addEventListener("keydown", (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      const cue = document.querySelector(`.cue[data-cue="${e.key}"]`);
      if (!cue) return;
      e.preventDefault();
      if (Site.reader.section()) return void (location.hash = cue.hash); // leave the post first
      const target = document.querySelector(cue.hash);
      if (!target) return;
      target.scrollIntoView({ behavior: Site.reducedMotion.matches ? "auto" : "smooth" });
      history.replaceState(null, "", cue.hash);
    });
  }

  function setupPlay(engine, deck) {
    const buttons = Array.from(document.querySelectorAll("[data-play]"));
    const label = (key) => Site.getIn(Site.store.get(), `ui.${key}`) || (key === "play" ? "Play" : "Pause");
    const sync = (playing) => {
      document.body.classList.toggle("is-playing", playing);
      buttons.forEach((b) => {
        b.setAttribute("aria-pressed", String(playing));
        b.setAttribute("aria-label", playing ? "Pause the music" : "Play the music");
        const txt = b.querySelector(".txt");
        if (!txt) return;
        txt.dataset.path = playing ? "ui.pause" : "ui.play";
        txt.textContent = label(playing ? "pause" : "play");
      });
    };
    const fail = (message) => buttons.forEach((b) => {
      b.disabled = true;
      const txt = b.querySelector(".txt");
      if (txt) txt.textContent = message;
    });
    engine.onChange(sync);
    buttons.forEach((b) =>
      b.addEventListener("click", () => {
        if (engine.isPlaying()) engine.stop();
        else if (!engine.start(deck.getTime())) fail("Audio unavailable");
      })
    );
    // The built-in beat pauses with the tab; Spotify songs keep playing in the background.
    document.addEventListener("visibilitychange", () => {
      if (document.hidden && engine.kind === "synth") engine.stop();
    });
  }

  function setupTrackInfo(engine, intro) {
    const keyEl = Site.byId("keyVal");
    const trackEl = Site.byId("trackVal");
    if (engine.kind !== "spotify") {
      keyEl.textContent = intro.key || "—";
      trackEl.textContent = `Now playing: ${intro.title}`;
      return;
    }
    const nextBtn = Site.byId("nextBtn");
    Site.byId("player").hidden = false;
    nextBtn.hidden = false;
    nextBtn.addEventListener("click", () => engine.next());
    engine.onTrack((song, i, total) => {
      const position = `track ${i + 1} of ${total} · shuffled`;
      keyEl.textContent = song.key || "—";
      if (song.title) {
        trackEl.textContent = `${[song.title, song.artist].filter(Boolean).join(" — ")} · ${position}`;
        return;
      }
      trackEl.textContent = `Loading title · ${position}`;
      Site.fetchTrackTitle(song.id).then((title) => {
        if (engine.current() === song) trackEl.textContent = title ? `${title} · ${position}` : position;
      });
    });
    engine.onError((err) => {
      trackEl.textContent = `${err.message}.`;
      document.querySelectorAll("[data-play], #nextBtn").forEach((b) => (b.disabled = true));
    });
  }

  /**
   * Music on arrival. Browsers block sound until the visitor interacts, so:
   * try to start right away, and otherwise start on the first click or key press.
   */
  function setupAutoplay(engine, deck) {
    if (Site.getIn(Site.store.get(), "music.autoplay") === false) return;
    const SKIP = ".editor, .edit-toggle, [data-play], #nextBtn, .player"; // these have their own handlers
    const SKIP_KEYS = new Set(["Tab", "Escape", "Shift", "Meta", "Control", "Alt"]);
    const events = ["click", "keydown"];
    const off = () => events.forEach((t) => document.removeEventListener(t, onGesture, true));
    function onGesture(e) {
      if (engine.isPlaying()) return off();
      if (document.body.classList.contains("is-editing")) return;
      if (e.target.closest && e.target.closest(SKIP)) return;
      if (e.type === "keydown" && (SKIP_KEYS.has(e.key) || e.metaKey || e.ctrlKey)) return;
      off();
      engine.start(deck.getTime());
    }
    events.forEach((t) => document.addEventListener(t, onGesture, true));
    engine.onChange((playing) => playing && off());
    if (engine.autoplay) engine.autoplay();
  }

  function watchVisible(el, onChange) {
    const state = { on: true };
    new IntersectionObserver((entries) => entries.forEach((e) => {
      state.on = e.isIntersecting;
      if (onChange) onChange(state.on);
    })).observe(el);
    return state;
  }

  function startLoop({ deck, mixer, heroVis, mixerVis }) {
    const body = document.body;
    let last = performance.now();
    let lastBeat = -1;
    function frame(now) {
      const dt = Math.min(MAX_DT_S, (now - last) / 1000);
      last = now;
      const animate = !Site.reducedMotion.matches;
      const st = deck.update(dt, animate);
      deck.render(st, heroVis.on, animate);
      if (mixerVis.on) mixer.update(st.levels, st.playing, now);
      const beat = animate ? st.levels.lo * (st.playing ? 1 : IDLE_BEAT_SCALE) : 0;
      if (Math.abs(beat - lastBeat) > 0.01) {
        body.style.setProperty("--beat", beat.toFixed(3));
        lastBeat = beat;
      }
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  }

  function createEngine(content) {
    const intro = Site.getIn(content, "music.intro") || {};
    const bpm = Number(intro.bpm) || DEFAULT_BPM;
    const songs = Site.parseSongs(Site.getIn(content, "music.songs"));
    const engine = songs.length
      ? Site.createSpotifyEngine({ songs, defaultBpm: bpm, mountEl: Site.byId("spotifyMount") })
      : window.Beat.createEngine(bpm);
    return { engine, intro };
  }

  const CONTENT_URL = "/api/content";
  const CONTENT_TIMEOUT_MS = 4000;

  /**
   * The saved site from the database, or js/content.js when there is none yet
   * (first visit before any save, opened as a file, or the database is down).
   */
  async function loadContent() {
    const fallback = { data: window.SITE_CONTENT, version: 0, source: "file" };
    if (location.protocol === "file:") return fallback;
    try {
      // Right after a save, skip the shared 10-second cache so the owner sees the new version.
      const fresh = sessionStorage.getItem("editor:reopen") ? `?fresh=${Date.now()}` : "";
      const res = await fetch(CONTENT_URL + fresh, { cache: "no-store", signal: AbortSignal.timeout(CONTENT_TIMEOUT_MS) });
      if (res.status === 404) return fallback; // nothing saved yet
      const reply = await res.json();
      if (!res.ok || !reply.data) throw new Error(reply.error || `HTTP ${res.status}`);
      return { data: reply.data, version: reply.version, source: "database" };
    } catch (err) {
      console.warn("Couldn't load saved content; showing js/content.js instead:", err);
      return { ...fallback, source: "fallback" };
    }
  }

  async function boot() {
    const loaded = await loadContent();
    document.documentElement.classList.remove("is-loading");
    const content = loaded.data;
    if (!content || !window.Beat) {
      console.error("Site failed to start: content.js or beat.js did not load.");
      return;
    }
    Site.contentInfo = { version: loaded.version, source: loaded.source };
    Site.store = Site.createStore(content);
    Site.render(content);
    const { engine, intro } = createEngine(content);
    const deck = Site.createDeck({ engine });
    const mixer = Site.createMixer({
      beliefs: content.beliefs || [],
      channelsEl: Site.byId("channels"),
      viewEl: Site.byId("beliefView"),
    });
    const sections = Array.from(document.querySelectorAll("[data-section]"));
    Site.createOverview({ canvas: Site.byId("overview"), sections });
    const heroVis = watchVisible(Site.byId("intro"));
    const mixerVis = watchVisible(Site.byId("mixer"), (on) => on && mixer.arm());

    setupReveal();
    setupCueNav(sections);
    setupHotkeys();
    setupPlay(engine, deck);
    setupTrackInfo(engine, intro);
    setupAutoplay(engine, deck);
    Site.reader.init();
    startLoop({ deck, mixer, heroVis, mixerVis });
    if (Site.initEditor) Site.initEditor(Site.store);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
