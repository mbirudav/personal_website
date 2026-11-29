/* main.js — boot, section nav, number-key shortcuts, music controls. */
(function () {
  "use strict";
  const Site = window.Site;
  const DEFAULT_BPM = 124;
  const ACTIVE_LINE = 0.45;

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

  function setupPlay(engine) {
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
        else if (!engine.start(0)) fail("music unavailable");
      })
    );
    // The built-in beat pauses with the tab; Spotify songs keep playing in the background.
    document.addEventListener("visibilitychange", () => {
      if (document.hidden && engine.kind === "synth") engine.stop();
    });
  }

  function setupTrackInfo(engine) {
    const trackEl = Site.byId("trackVal");
    if (engine.kind !== "spotify") return;
    const nextBtn = Site.byId("nextBtn");
    Site.byId("player").hidden = false;
    nextBtn.hidden = false;
    nextBtn.addEventListener("click", () => engine.next());
    const show = (text) => {
      trackEl.textContent = text ? `♪ ${text}` : "";
      trackEl.title = text || "";
    };
    engine.onTrack((song) => {
      if (song.title) return show([song.title, song.artist].filter(Boolean).join(" — "));
      show("");
      Site.fetchTrackTitle(song.id).then((title) => {
        if (engine.current() === song) show(title || "");
      });
    });
    engine.onError((err) => {
      show("");
      trackEl.textContent = `${err.message}.`;
      document.querySelectorAll("[data-play], #nextBtn").forEach((b) => (b.disabled = true));
    });
  }

  /**
   * Music on arrival. Browsers block sound until the visitor interacts, so:
   * try to start right away, and otherwise start on the first click or key press.
   */
  function setupAutoplay(engine) {
    if (Site.getIn(Site.store.get(), "music.autoplay") === false) return;
    const SKIP = ".editor, .edit-toggle, [data-play], #nextBtn, .player, .jog, [data-song]"; // these have their own handlers
    const SKIP_KEYS = new Set(["Tab", "Escape", "Shift", "Meta", "Control", "Alt"]);
    const events = ["click", "keydown"];
    const off = () => events.forEach((t) => document.removeEventListener(t, onGesture, true));
    function onGesture(e) {
      if (engine.isPlaying()) return off();
      if (document.body.classList.contains("is-editing")) return;
      if (e.target.closest && e.target.closest(SKIP)) return;
      if (e.type === "keydown" && (SKIP_KEYS.has(e.key) || e.metaKey || e.ctrlKey)) return;
      off();
      engine.start(0);
    }
    events.forEach((t) => document.addEventListener(t, onGesture, true));
    engine.onChange((playing) => playing && off());
    if (engine.autoplay) engine.autoplay();
  }

  /**
   * The Music section's rows: click one to play it, and the one playing is marked.
   * Only the Spotify engine has songs; with the built-in beat the section says so.
   */
  function setupSongList(engine) {
    const list = Site.byId("songList");
    if (!list) return;
    if (engine.kind !== "spotify") {
      Site.byId("music").hidden = true;
      return;
    }
    const playingLabel = () => Site.getIn(Site.store.get(), "ui.nowPlaying") || "playing";
    const mark = () => {
      const song = engine.current();
      list.querySelectorAll("[data-song]").forEach((b) => {
        const isCurrent = Boolean(song) && b.dataset.song === song.id && engine.isPlaying();
        b.classList.toggle("is-current", isCurrent);
        b.setAttribute("aria-pressed", String(isCurrent));
        b.querySelector(".row-date").textContent = isCurrent ? playingLabel() : "";
      });
    };
    list.addEventListener("click", (e) => {
      const button = e.target.closest("[data-song]");
      if (!button || document.body.classList.contains("is-editing")) return;
      const song = engine.current();
      if (song && song.id === button.dataset.song) return void (engine.isPlaying() ? engine.stop() : engine.start());
      if (!engine.playSong(button.dataset.song)) engine.start();
    });
    engine.onTrack(mark);
    engine.onChange(mark);
    window.addEventListener("site:lists", mark); // the editor re-rendered the rows
    mark();
  }

  function createEngine(content) {
    const intro = Site.getIn(content, "music.intro") || {};
    const bpm = Number(intro.bpm) || DEFAULT_BPM;
    const songs = Site.parseSongs(Site.getIn(content, "music.songs"));
    const engine = songs.length
      ? Site.createSpotifyEngine({ songs, defaultBpm: bpm, mountEl: Site.byId("spotifyMount") })
      : window.Beat.createEngine(bpm);
    return engine;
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
    const engine = createEngine(content);
    const sections = Array.from(document.querySelectorAll("[data-section]"));
    setupCueNav(sections);
    setupHotkeys();
    setupPlay(engine);
    setupTrackInfo(engine);
    setupSongList(engine);
    Site.createTurntable({ engine });
    Site.createWaveform({ engine });
    Site.createBoard();
    setupAutoplay(engine);
    Site.reader.init();
    if (Site.initEditor) Site.initEditor(Site.store);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
