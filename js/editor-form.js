/*
 * editor-form.js — the editor panel. Builds a form for every field in content
 * (text, numbers, lists of items) so anything not editable inline can be
 * edited here: links, images, list order.
 */
(function () {
  "use strict";
  const Site = window.Site;
  const { el } = Site;

  const GROUPS = [
    { title: "Basics", keys: ["name", "tagline", "about", "footer"] },
    { title: "Projects", keys: ["projects"] },
    { title: "Blog posts", keys: ["posts"] },
    { title: "People", keys: ["people"] },
    { title: "Reading", keys: ["reading"] },
    { title: "Contact", keys: ["contact"] },
    { title: "Labels and buttons", keys: ["ui"] },
  ];
  // Saved from the old music player and record. Nothing on the page uses them now;
  // they stay in the database untouched, out of the panel.
  const RETIRED_KEYS = new Set(["music", "initials"]);
  const LONG_KEYS = new Set(["tagline", "about", "blurb", "excerpt", "body", "note"]);
  const SINGULAR = { projects: "project", posts: "post", people: "person", reading: "book", links: "link", meta: "detail", media: "image or video" };
  const NUMBER_RULES = {
    level: { min: 0, max: 1, step: "0.01" },
    tier: { min: 1, max: 3, step: "1" },
    minutes: { min: 0, max: 600, step: "1" },
  };
  const HINTS = {
    tier: "Not used by the current design.",
    level: "Not used by the current design.",
    src: "Uploaded file (media/…), an https image or video URL, or a YouTube or Vimeo link. The first image or video is the cover on the home page.",
    media: "Upload here or on the project's page (open it while editing).",
    body: "Markdown. Easier to write on the page itself: open it while editing.",
    about: "The paragraph under your name. Blank lines split paragraphs; on the page, Enter adds a line.",
    slug: "The page address (#/blog/<slug>). Filled in from the title when you first save; change it only if you want a new address.",
    href: "Link: https://… or # for none. A contact link with # still shows its name, without a link.",
    stack: "One item per line.",
    author: "Who wrote it.",
  };
  const TEMPLATES = {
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
    key === "href" ? "Link" : key.replace(/([A-Z])/g, " $1").replace(/^./, (c) => c.toUpperCase());

  function blankLike(sample) {
    if (Array.isArray(sample)) return [];
    if (sample && typeof sample === "object") return Object.fromEntries(Object.entries(sample).map(([k, v]) => [k, blankLike(v)]));
    return typeof sample === "number" ? sample : "";
  }

  Site.createEditorForm = function createEditorForm({ mount, store, onChange }) {
    const inputs = new Map(); // path -> input element, for inline → form sync
    const openGroups = new Set(["Basics"]);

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
      return el("div", { class: "ed-field" }, [el("label", { class: "ed-label", for: id, text: prettify(key) }), input, hint(key, path)]);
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
      const title = item.title || item.name || item.label || item.caption || item.src || `${prettify(SINGULAR[key] || "item")} ${i + 1}`;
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

    function list(path, arr, key) {
      const template = TEMPLATES[listKey(path)] || (() => blankLike(arr[0] || {}));
      const add = el("button", { type: "button", class: "ed-add", text: `Add ${SINGULAR[key] || "item"}` });
      add.addEventListener("click", () => commit(path, [...arr, template()], true));
      return el("div", { class: "ed-list" }, [
        /^projects\.\d+\.media$/.test(path) ? mediaUpload(path, arr) : null,
        ...arr.map((_, i) => itemCard(path, arr, i, key)),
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
      const other = Object.keys(data).filter((k) => !known.has(k) && !RETIRED_KEYS.has(k));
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
