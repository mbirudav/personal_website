/*
 * editor-form.js — the editor panel. Builds a form for every field in content
 * (text, numbers, lists of items) so anything not editable inline can be
 * edited here: links, images, BPMs, tiers, the song list.
 */
(function () {
  "use strict";
  const Site = window.Site;
  const { el } = Site;

  const GROUPS = [
    { title: "Music", keys: ["music"] },
    { title: "Basics", keys: ["name", "tagline", "about", "initials", "footer"] },
    { title: "Projects", keys: ["projects"] },
    { title: "Blog posts", keys: ["posts"] },
    { title: "People", keys: ["people"] },
    { title: "Reading", keys: ["reading"] },
    { title: "Contact", keys: ["contact"] },
    { title: "Labels and buttons", keys: ["ui"] },
  ];
  const LONG_KEYS = new Set(["tagline", "about", "blurb", "excerpt", "body", "note"]);
  const SINGULAR = { projects: "project", posts: "post", people: "person", reading: "book", songs: "song", links: "link", meta: "detail", media: "image or video" };
  const NUMBER_RULES = {
    bpm: { min: 40, max: 220, step: "0.01" },
    level: { min: 0, max: 1, step: "0.01" },
    tier: { min: 1, max: 3, step: "1" },
    minutes: { min: 0, max: 600, step: "1" },
  };
  const HINTS = {
    playlist: "Spotify playlist link (Share → Copy link to playlist). Import copies its songs into the list below; the site shuffles them. Import again after you change the playlist.",
    autoplay: "Start the music when a visitor first clicks or presses a key. Browsers block sound before that.",
    url: "Spotify track link. In Spotify: Share → Copy Song Link.",
    bpm: "Beats per minute. Optional; the page doesn't show it right now.",
    key: "Camelot key, e.g. 8A. Optional.",
    tier: "Not used by the current design.",
    level: "Not used by the current design.",
    src: "Uploaded file (media/…), an https image or video URL, or a YouTube or Vimeo link. The first image or video is the cover on the home page.",
    media: "Upload here or on the project's page (open it while editing).",
    body: "Markdown. Easier to write on the page itself: open it while editing.",
    about: "The paragraph under your name. Blank lines split paragraphs; on the page, Enter adds a line.",
    initials: "The letters on the record's label.",
    slug: "The page address (#/blog/<slug>). Filled in from the title when you first save; change it only if you want a new address.",
    href: "Link: https://… or # for none. A contact link with # still shows its name, without a link.",
    stack: "One item per line.",
    author: "Who wrote it.",
    intro: "Plays the built-in beat when the song list is empty.",
  };
  const TEMPLATES = {
    "music.songs": () => ({ url: "", title: "", artist: "", bpm: 124, key: "" }),
    "contact.links": () => ({ label: "", href: "#" }),
    "projects.media": () => ({ src: "", caption: "" }),
    meta: () => ({ label: "", value: "" }),
    projects: () => ({ slug: "", cat: "CAT-00X", title: "New project", year: "", blurb: "", stack: [], href: "#", media: [], body: "" }),
    posts: () => ({ slug: "", title: "Untitled post", excerpt: "", format: "Essay", date: new Date().toISOString().slice(0, 10), body: "" }),
    people: () => ({ name: "", role: "", note: "", href: "#", tier: 3 }),
    reading: () => ({ title: "", author: "", note: "", href: "#" }),
  };

  const lastKey = (path) => path.split(".").pop();
  const listKey = (path) => path.replace(/\.\d+(?=\.|$)/g, "");
  const prettify = (key) =>
    key === "bpm" ? "BPM" : key === "href" ? "Link" : key.replace(/([A-Z])/g, " $1").replace(/^./, (c) => c.toUpperCase());

  function blankLike(sample) {
    if (Array.isArray(sample)) return [];
    if (sample && typeof sample === "object") return Object.fromEntries(Object.entries(sample).map(([k, v]) => [k, blankLike(v)]));
    return typeof sample === "number" ? sample : "";
  }

  Site.createEditorForm = function createEditorForm({ mount, store, onChange }) {
    const inputs = new Map(); // path -> input element, for inline → form sync
    let bulkReport = ""; // survives the re-render that adding songs triggers
    let importReport = "";
    const openGroups = new Set(["Music", "Basics"]);

    function commit(path, value, structural) {
      store.set(Site.setIn(store.get(), path, value));
      onChange(path, value, Boolean(structural));
      if (structural) render();
    }

    function hint(key, path) {
      const text = HINTS[path] || HINTS[key];
      return text ? el("p", { class: "ed-hint", text }) : null;
    }

    function numberField(path, value, key, id) {
      const rule = NUMBER_RULES[key] || { step: "any" };
      const input = el("input", { id, type: "number", step: rule.step, min: rule.min, max: rule.max, value: String(value) });
      input.addEventListener("input", () => {
        const n = Number(input.value);
        const ok = input.value !== "" && Number.isFinite(n) && (rule.min == null || n >= rule.min) && (rule.max == null || n <= rule.max);
        input.classList.toggle("is-invalid", !ok);
        if (ok) commit(path, n);
      });
      return input;
    }

    function textField(path, value, key, id) {
      const long = LONG_KEYS.has(key) || path.startsWith("notes.");
      const input = long ? el("textarea", { id, rows: key === "body" ? "8" : key === "about" ? "6" : "3" }) : el("input", { id, type: "text" });
      input.value = value;
      input.addEventListener("input", () => commit(path, input.value));
      return input;
    }

    function primitiveListField(path, value, id) {
      const input = el("textarea", { id, rows: String(Math.max(2, value.length)) });
      input.value = value.join("\n");
      input.addEventListener("input", () =>
        commit(path, input.value.split("\n").map((s) => s.trim()).filter(Boolean))
      );
      return input;
    }

    function booleanField(path, value, key, id) {
      const input = el("input", { id, type: "checkbox", checked: value });
      input.addEventListener("change", () => commit(path, input.checked));
      return el("div", { class: "ed-field ed-check" }, [input, el("label", { class: "ed-label", for: id, text: prettify(key) }), hint(key, path)]);
    }

    function field(path, value, key) {
      const id = `ed-${path.replace(/[^\w]/g, "-")}`;
      if (typeof value === "boolean") return booleanField(path, value, key, id);
      let input;
      if (typeof value === "number") input = numberField(path, value, key, id);
      else if (Array.isArray(value)) input = primitiveListField(path, value, id);
      else input = textField(path, value == null ? "" : String(value), key, id);
      if (!Array.isArray(value)) inputs.set(path, input);
      const extra = /^music\.songs\.\d+\.url$/.test(path)
        ? songStatus(input, path)
        : path === "music.playlist" ? playlistImport(input) : null;
      return el("div", { class: "ed-field" }, [el("label", { class: "ed-label", for: id, text: prettify(key) }), input, extra, hint(key, path)]);
    }

    /** Live check of a Spotify link, plus the track title once fetched. */
    function songStatus(input, path) {
      const status = el("p", { class: "ed-song-status" });
      const known = Site.getIn(store.get(), path.replace(/\.url$/, ".title"));
      let token = 0;
      const check = () => {
        const id = Site.parseTrackId(input.value);
        const mine = ++token;
        status.classList.toggle("is-bad", !id);
        status.textContent = id ? "Valid track link · looking up title…" : "Not a Spotify track link yet";
        if (!id) return;
        if (known && mine === 1) return void (status.textContent = "✓ Valid track link");
        Site.fetchTrackTitle(id).then((title) => {
          if (mine === token) status.textContent = title ? `✓ ${title}` : "Valid track link (title lookup failed)";
        });
      };
      input.addEventListener("input", check);
      check();
      return status;
    }

    /** "Import songs" button: replaces the song list with the playlist's tracks, keeping BPM/key you set. */
    function playlistImport(input) {
      const btn = el("button", { type: "button", class: "ed-btn", text: "Import songs from playlist" });
      const report = el("p", { class: "ed-hint", role: "status", text: importReport });
      btn.addEventListener("click", async () => {
        if (!Site.parsePlaylistId(input.value)) return void (report.textContent = importReport = "Paste a Spotify playlist link first.");
        btn.disabled = true;
        report.textContent = "Reading the playlist from Spotify…";
        try {
          const res = await fetch(`/api/playlist?url=${encodeURIComponent(input.value.trim())}`, { cache: "no-store" });
          const reply = await res.json().catch(() => ({}));
          if (!res.ok || !reply.ok) throw new Error(reply.error || `Import failed (HTTP ${res.status})`);
          importReport = mergePlaylist(reply);
          report.textContent = importReport;
        } catch (err) {
          console.error("Playlist import failed:", err);
          report.textContent = importReport = err.message;
        } finally {
          btn.disabled = false;
        }
      });
      return el("div", { class: "ed-import" }, [btn, report]);
    }

    function mergePlaylist({ name, tracks }) {
      const data = store.get();
      const before = Site.getIn(data, "music.songs") || [];
      const old = new Map(before.map((s) => [Site.parseTrackId(s.url), s]));
      const bpm = Number(Site.getIn(data, "music.intro.bpm")) || 124;
      const seen = new Set();
      const songs = tracks
        .filter((t) => {
          const id = Site.parseTrackId(t.url);
          return id && !seen.has(id) && seen.add(id);
        })
        .map((t) => {
          const prev = old.get(Site.parseTrackId(t.url));
          return { url: t.url, title: t.title, artist: t.artist, bpm: prev ? prev.bpm : bpm, key: prev ? prev.key : "" };
        });
      if (!songs.length) return `“${name}” has no playable songs, so nothing changed.`;
      const kept = songs.filter((s) => old.has(Site.parseTrackId(s.url))).length;
      const removed = before.length - kept;
      commit("music.songs", songs, true);
      return [
        `Imported ${songs.length} songs from “${name}”.`,
        kept ? `Kept BPM and key for ${kept} you already had.` : "",
        removed ? `Removed ${removed} that aren't in the playlist.` : "",
        "Save to keep them.",
      ].filter(Boolean).join(" ");
    }

    function move(path, arr, i, dir) {
      const j = i + dir;
      if (j < 0 || j >= arr.length) return;
      const copy = arr.slice();
      [copy[i], copy[j]] = [copy[j], copy[i]];
      commit(path, copy, true);
    }

    function itemCard(path, arr, i, key) {
      const item = arr[i];
      const title = [item.title || item.name || item.label || item.caption || item.url || item.src, item.artist].filter(Boolean).join(" — ") || `${prettify(SINGULAR[key] || "item")} ${i + 1}`;
      const iconBtn = (label, text, fn, disabled) => {
        const b = el("button", { type: "button", class: "ed-icon", "aria-label": label, title: label, text, disabled });
        b.addEventListener("click", fn);
        return b;
      };
      return el("div", { class: "ed-item" }, [
        el("div", { class: "ed-item-head" }, [
          el("span", { class: "ed-item-num", text: Site.pad2(i + 1) }),
          el("span", { class: "ed-item-title", text: title }),
          iconBtn("Move up", "↑", () => move(path, arr, i, -1), i === 0),
          iconBtn("Move down", "↓", () => move(path, arr, i, 1), i === arr.length - 1),
          iconBtn("Remove", "✕", () => commit(path, arr.filter((_, k) => k !== i), true)),
        ]),
        ...Object.entries(item).map(([k, v]) => node(`${path}.${i}.${k}`, v, k)),
      ]);
    }

    function songBulkAdd(path, arr) {
      const box = el("textarea", { id: "ed-song-bulk", rows: "3", placeholder: "https://open.spotify.com/track/…\nhttps://open.spotify.com/track/…" });
      const report = el("p", { class: "ed-hint", role: "status", text: bulkReport });
      const btn = el("button", { type: "button", class: "ed-btn", text: "Add songs" });
      btn.addEventListener("click", () => {
        const lines = box.value.split(/\s+/).map((s) => s.trim()).filter(Boolean);
        const have = new Set(arr.map((s) => Site.parseTrackId(s.url)));
        const ids = lines.map(Site.parseTrackId);
        const fresh = [...new Set(ids.filter((id) => id && !have.has(id)))];
        const bad = ids.filter((id) => !id).length;
        const bpm = Number(Site.getIn(store.get(), "music.intro.bpm")) || 124;
        bulkReport = `Added ${fresh.length}. ${bad ? `${bad} line(s) were not track links. ` : ""}${ids.length - bad - fresh.length ? "Skipped duplicates." : ""}`;
        report.textContent = bulkReport;
        if (!fresh.length) return;
        commit(path, [...arr, ...fresh.map((id) => ({ url: `https://open.spotify.com/track/${id}`, bpm, key: "" }))], true);
      });
      return el("div", { class: "ed-field ed-bulk" }, [
        el("label", { class: "ed-label", for: "ed-song-bulk", text: "Paste Spotify track links" }),
        box,
        el("p", { class: "ed-hint", text: "One or many, separated by spaces or new lines. The site shuffles through all of them." }),
        btn,
        report,
      ]);
    }

    function mediaUpload(path, arr) {
      const id = `ed-upload-${path.replace(/[^\w]/g, "-")}`;
      const input = el("input", { id, type: "file", accept: "image/*,video/*", multiple: true, class: "visually-hidden" });
      const status = el("p", { class: "ed-hint", role: "status" });
      input.addEventListener("change", async () => {
        const files = Array.from(input.files || []);
        input.value = "";
        const added = [];
        try {
          for (const [n, file] of files.entries()) {
            status.textContent = `Uploading ${n + 1} of ${files.length}: ${file.name}…`;
            added.push({ src: await Site.editor.upload(file), caption: "" });
          }
          status.textContent = "";
        } catch (err) {
          console.error("Upload failed:", err);
          status.textContent = err.message;
        }
        if (added.length) commit(path, [...arr, ...added], true);
      });
      return el("div", { class: "ed-field" }, [el("label", { class: "ed-btn", for: id, text: "Upload images or videos" }), input, status]);
    }

    /** A long list that starts closed and remembers whether you opened it. */
    function collapsible(summary, memoKey, children) {
      const details = el("details", { class: "ed-songs", open: openGroups.has(memoKey) }, [el("summary", { text: summary }), ...children]);
      details.addEventListener("toggle", () => (details.open ? openGroups.add(memoKey) : openGroups.delete(memoKey)));
      return details;
    }

    function list(path, arr, key) {
      const template = TEMPLATES[listKey(path)] || (() => blankLike(arr[0] || {}));
      const add = el("button", { type: "button", class: "ed-add", text: `Add ${SINGULAR[key] || "item"}` });
      add.addEventListener("click", () => commit(path, [...arr, template()], true));
      const cards = arr.map((_, i) => itemCard(path, arr, i, key));
      const isSongs = path === "music.songs";
      return el("div", { class: "ed-list" }, [
        isSongs ? songBulkAdd(path, arr) : null,
        isSongs && !arr.length ? el("p", { class: "ed-hint", text: "No songs yet: the site plays its built-in beat." }) : null,
        /^projects\.\d+\.media$/.test(path) ? mediaUpload(path, arr) : null,
        ...(isSongs && arr.length ? [collapsible(`${arr.length} songs · show and edit`, "songs", cards)] : cards),
        add,
      ]);
    }

    function node(path, value, key) {
      const isObjList = Array.isArray(value) && (value.length ? typeof value[0] === "object" : Boolean(TEMPLATES[listKey(path)]));
      if (isObjList) return el("fieldset", { class: "ed-nested" }, [el("legend", { class: "ed-label", text: prettify(key) }), list(path, value, key)]);
      if (value && typeof value === "object" && !Array.isArray(value)) {
        return el("fieldset", { class: "ed-nested" }, [
          el("legend", { class: "ed-label", text: prettify(key) }),
          hint(key, path),
          ...Object.entries(value).map(([k, v]) => node(`${path}.${k}`, v, k)),
        ]);
      }
      return field(path, value, key);
    }

    function group(title, keys, data) {
      const details = el("details", { class: "ed-group", open: openGroups.has(title) }, [
        el("summary", { text: title }),
        ...keys.filter((k) => k in data).map((k) => {
          const v = data[k];
          const isObj = v && typeof v === "object";
          // A group holding one object/list shows its contents directly.
          if (isObj && keys.length === 1) {
            return Array.isArray(v) ? list(k, v, k) : el("div", null, Object.entries(v).map(([kk, vv]) => node(`${k}.${kk}`, vv, kk)));
          }
          return node(k, v, k);
        }),
      ]);
      details.addEventListener("toggle", () => (details.open ? openGroups.add(title) : openGroups.delete(title)));
      return details;
    }

    function render() {
      const scroll = mount.scrollTop;
      inputs.clear();
      mount.textContent = "";
      const data = store.get();
      const known = new Set(GROUPS.flatMap((g) => g.keys));
      const other = Object.keys(data).filter((k) => !known.has(k));
      GROUPS.forEach((g) => mount.append(group(g.title, g.keys, data)));
      if (other.length) mount.append(group("Other", other, data));
      mount.scrollTop = scroll;
    }

    /** Called when text is edited inline on the page, to keep the panel in step. */
    function syncField(path, value) {
      const input = inputs.get(path);
      if (input && input !== document.activeElement) input.value = value;
    }

    render();
    return { render, syncField, lastKey };
  };
})();
