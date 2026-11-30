/* main.js — boot, section nav, number-key shortcuts. */
(function () {
  "use strict";
  const Site = window.Site;
  const ACTIVE_LINE = 0.45;

  /** A nav link points at a home section ("#blog") or at its own page ("#/dj"). */
  const isPageLink = (hash) => hash.startsWith("#/");
  const cueTarget = (cue) => cue.hash.slice(isPageLink(cue.hash) ? 2 : 1);

  function setupCueNav(sections) {
    const cues = Array.from(document.querySelectorAll(".cue"));
    let current = "", queued = false;
    // Active section = the last one whose top has passed 45% of the viewport.
    function update() {
      queued = false;
      const line = window.innerHeight * ACTIVE_LINE;
      let id = sections[0] ? sections[0].id : "";
      const reading = Site.reader.section();
      if (reading) id = reading; // a post/project belongs to its section; the Dj_Mar page is "dj"
      else for (const s of sections) if (s.getBoundingClientRect().top <= line) id = s.id;
      if (id === current) return;
      current = id;
      cues.forEach((c) => c.classList.toggle("is-active", cueTarget(c) === id));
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
      // A page of its own, or leaving a post: change the address and let the router redraw.
      if (isPageLink(cue.hash) || Site.reader.section()) return void (location.hash = cue.hash);
      const target = document.querySelector(cue.hash);
      if (!target) return;
      target.scrollIntoView({ behavior: Site.reducedMotion.matches ? "auto" : "smooth" });
      history.replaceState(null, "", cue.hash);
    });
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
    if (!content) {
      console.error("Site failed to start: content.js did not load.");
      return;
    }
    Site.contentInfo = { version: loaded.version, source: loaded.source };
    Site.store = Site.createStore(content);
    Site.render(content);
    const sections = Array.from(document.querySelectorAll("[data-section]"));
    setupCueNav(sections);
    setupHotkeys();
    Site.createBoard();
    Site.reader.init();
    if (Site.initEditor) Site.initEditor(Site.store);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
