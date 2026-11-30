/*
 * reader.js — the page for one blog post (#/blog/<slug>), one project
 * (#/projects/<slug>), or the Dj_Mar page (#/dj). It replaces the home
 * sections in place; the blackboard stays.
 *
 * In edit mode the post body becomes a writer and project media gets upload,
 * caption and remove controls. All reads go through Site.store, so unsaved
 * edits show immediately.
 */
(function () {
  "use strict";
  const Site = window.Site;
  const { el } = Site;

  const ROUTE_RE = /^#\/(blog|projects)\/([^/?#]+)$/;
  const KINDS = {
    blog: { list: "posts", prefix: "post", href: (k) => Site.postHref(k), back: "ui.allPosts", backHash: "#blog", noun: "post" },
    projects: { list: "projects", prefix: "project", href: (k) => Site.projectHref(k), back: "ui.allProjects", backHash: "#projects", noun: "project" },
  };
  const CONFIRM_MS = 3000;
  const DJ_HASH = "#/dj";
  const DJ_TITLE = "Dj_Mar";

  let view = null; // { section: "blog" | "projects", index }
  let homeScroll = 0;

  const content = () => Site.store.get();
  const isEditing = () => Boolean(Site.editor && Site.editor.isEditing());
  const ui = (path, fallback) => Site.getIn(content(), path) || fallback;

  function parseRoute(hash) {
    if (hash === DJ_HASH) return { section: "dj" };
    const m = ROUTE_RE.exec(hash || "");
    if (!m) return null;
    const kind = KINDS[m[1]];
    const keys = Site.routeKeys(content()[kind.list], kind.prefix);
    let key = m[2];
    try { key = decodeURIComponent(key); } catch (_) { /* keep it as typed */ }
    return { section: m[1], index: keys.indexOf(key) };
  }

  // ------------------------------------------------------------ pieces

  /** Gray line under a title: one editable value, then plain extras ("· 4 min read"). */
  function metaLine(value, path, extras) {
    const rest = extras.filter(Boolean).map((x) => ` · ${x}`).join("");
    return el("p", { class: "rd-meta" }, [el("span", { text: value || "", "data-path": path }), rest]);
  }

  function backLink(kind) {
    return el("a", { class: "rd-back", href: kind.backHash }, [el("span", { "aria-hidden": "true", text: "← " }), el("span", { text: ui(kind.back, "Back"), "data-path": kind.back })]);
  }

  function deleteButton(kind, index) {
    const btn = el("button", { type: "button", class: "ed-btn ed-only rd-delete", text: `Delete this ${kind.noun}` });
    let armed = null;
    btn.addEventListener("click", () => {
      if (!armed) {
        btn.textContent = "Click again to delete";
        armed = setTimeout(() => { armed = null; btn.textContent = `Delete this ${kind.noun}`; }, CONFIRM_MS);
        return;
      }
      clearTimeout(armed);
      Site.editor.removeItem(kind.list, index);
      location.hash = kind.backHash;
    });
    return btn;
  }

  function body(path, text) {
    if (isEditing()) return Site.createWriter({ path, value: text || "" });
    const prose = el("div", { class: "prose" });
    prose.append(Site.renderMarkdown(text));
    if (!String(text || "").trim()) prose.append(el("p", { class: "rd-empty", text: "Nothing written yet." }));
    return prose;
  }

  function neighbours(kind, items, index) {
    const keys = Site.routeKeys(items, kind.prefix);
    const link = (i, label) =>
      items[i]
        ? el("a", { class: `rd-nav-${label === "Previous" ? "prev" : "next"}`, href: kind.href(keys[i]) }, [
            el("span", { class: "rd-nav-lbl", text: label }),
            el("span", { class: "rd-nav-title", text: items[i].title || "Untitled", "data-path": `${kind.list}.${i}.title` }),
          ])
        : el("span");
    return el("nav", { class: "rd-nav", "aria-label": `More ${kind.list}` }, [link(index - 1, "Previous"), link(index + 1, "Next")]);
  }

  // ------------------------------------------------------------ views

  function postView(post, i, items) {
    const kind = KINDS.blog;
    const minutes = Site.readingMinutes(post.body);
    return [
      el("aside", { class: "rd-rail" }, [
        backLink(kind),
        deleteButton(kind, i),
      ]),
      el("div", { class: "rd-main" }, [
        el("h1", { class: "rd-title", text: post.title, "data-path": `posts.${i}.title`, "data-placeholder": "Title" }),
        metaLine(post.date, `posts.${i}.date`, [minutes ? `${minutes} min read` : ""]),
        el("p", { class: "rd-dek", text: post.excerpt, "data-path": `posts.${i}.excerpt`, "data-placeholder": "One sentence: what the reader gets from this post" }),
        body(`posts.${i}.body`, post.body),
        neighbours(kind, items, i),
      ]),
    ];
  }

  function mediaFigure(m, i, j, media) {
    const node = Site.mediaNode(m.src, m.caption);
    const editing = isEditing();
    if (!node && !editing) return null;
    const caption = m.caption || editing
      ? el("figcaption", { text: m.caption || "", "data-path": `projects.${i}.media.${j}.caption`, "data-placeholder": "Add a caption" })
      : null;
    const remove = editing ? el("button", { type: "button", class: "ed-btn ed-only", text: "Remove" }) : null;
    if (remove) remove.addEventListener("click", () => Site.editor.commit(`projects.${i}.media`, media.filter((_, k) => k !== j), { structural: true }));
    return el("figure", { class: "media" }, [
      node || el("div", { class: "ph" }, [el("span", { text: `Can't show “${m.src || "empty"}”. Fix the link in the panel.` })]),
      caption,
      remove,
    ]);
  }

  function uploadControl(i, media) {
    const input = el("input", { type: "file", accept: "image/*,video/*", multiple: true, class: "visually-hidden", id: `upload-${i}` });
    const status = el("span", { class: "ed-hint", role: "status" });
    input.addEventListener("change", async () => {
      const files = Array.from(input.files || []);
      input.value = "";
      if (!files.length) return;
      const added = [];
      try {
        for (const [n, file] of files.entries()) {
          status.textContent = `Uploading ${n + 1} of ${files.length}: ${file.name}…`;
          added.push({ src: await Site.editor.upload(file), caption: "" });
        }
        status.textContent = "";
      } catch (err) {
        status.textContent = err.message;
      }
      if (added.length) Site.editor.commit(`projects.${i}.media`, [...media, ...added], { structural: true });
    });
    return el("div", { class: "ed-only rd-upload" }, [
      el("label", { class: "ed-btn primary", for: input.id, text: "Add images or videos" }),
      input,
      el("span", { class: "ed-hint", text: "PNG, JPG, GIF, WebP, MP4, WebM or MOV, up to 100 MB. For YouTube or Vimeo, add the link in the panel." }),
      status,
    ]);
  }

  function projectView(p, i, items) {
    const kind = KINDS.projects;
    const media = p.media || [];
    const hasLink = Site.safeHref(p.href) !== "#";
    return [
      el("aside", { class: "rd-rail" }, [
        backLink(kind),
        hasLink
          ? el("a", { class: "text-link", href: Site.safeHref(p.href), target: "_blank", rel: "noopener", text: ui("ui.visit", "Visit the project"), "data-path": "ui.visit" })
          : null,
        deleteButton(kind, i),
      ]),
      el("div", { class: "rd-main" }, [
        el("h1", { class: "rd-title", text: p.title, "data-path": `projects.${i}.title`, "data-placeholder": "Title" }),
        metaLine(p.year, `projects.${i}.year`, [(p.stack || []).join(", ")]),
        el("p", { class: "rd-dek", text: p.blurb, "data-path": `projects.${i}.blurb`, "data-placeholder": "What it does and who uses it" }),
        isEditing() ? uploadControl(i, media) : null,
        el("div", { class: "rd-gallery" }, media.map((m, j) => mediaFigure(m, i, j, media))),
        body(`projects.${i}.body`, p.body),
        neighbours(kind, items, i),
      ]),
    ];
  }

  function notFound(kind) {
    return [
      el("aside", { class: "rd-rail" }, [backLink(kind)]),
      el("div", { class: "rd-main" }, [
        el("h1", { class: "rd-title", text: `No such ${kind.noun}` }),
        el("p", { class: "rd-dek", text: `It may have been renamed or removed. Go back to all ${kind.list}.` }),
      ]),
    ];
  }

  /** The Dj_Mar page. A placeholder for now. */
  function djView() {
    return [
      el("aside", { class: "rd-rail" }, [
        el("a", { class: "rd-back", href: "#intro" }, [el("span", { "aria-hidden": "true", text: "← " }), el("span", { text: "home" })]),
      ]),
      el("div", { class: "rd-main" }, [
        el("h1", { class: "rd-title", text: DJ_TITLE }),
        el("p", { class: "rd-dek", text: "Coming soon." }),
      ]),
    ];
  }

  function itemParts(c) {
    const kind = KINDS[view.section];
    const items = c[kind.list] || [];
    const item = items[view.index];
    if (!item) return notFound(kind);
    // Keep the address in step when a title (and so its slug) changes.
    const href = kind.href(Site.routeKeys(items, kind.prefix)[view.index]);
    if (location.hash !== href) history.replaceState(null, "", href);
    document.title = `${item.title || "Untitled"} · ${c.name}`;
    return (view.section === "blog" ? postView : projectView)(item, view.index, items);
  }

  // ------------------------------------------------------------ render + routing

  function render() {
    const root = Site.byId("reader");
    root.textContent = "";
    document.body.classList.toggle("is-reading", Boolean(view));
    root.hidden = !view;
    const c = content();
    if (!view) {
      document.title = c.name;
      return;
    }
    let parts;
    if (view.section === "dj") {
      document.title = `${DJ_TITLE} · ${c.name}`;
      parts = djView();
    } else {
      parts = itemParts(c);
    }
    root.append(el("div", { class: "wrap rd-grid" }, parts));
    if (Site.onViewRendered) Site.onViewRendered(root);
  }

  function onHashChange() {
    const next = parseRoute(location.hash);
    const wasReading = Boolean(view);
    if (next && !wasReading) homeScroll = window.scrollY;
    if (!next && !wasReading) return; // ordinary in-page anchor; the browser handles it
    view = next;
    render();
    if (next) window.scrollTo({ top: 0, behavior: "instant" });
    else {
      const target = location.hash.length > 1 && document.getElementById(location.hash.slice(1));
      if (target) target.scrollIntoView({ behavior: "instant" });
      else window.scrollTo({ top: homeScroll, behavior: "instant" });
    }
    window.dispatchEvent(new CustomEvent("site:view"));
  }

  Site.reader = {
    init() {
      window.addEventListener("hashchange", onHashChange);
      onHashChange();
    },
    /** Re-draw the open post/project (after edits that add, remove or reorder things). */
    refresh() {
      if (view) render();
    },
    /** Address of the open post/project as it will be in `data` (used before reloading after a save). */
    hrefIn(data) {
      if (!view) return null;
      if (view.section === "dj") return DJ_HASH;
      const kind = KINDS[view.section];
      const key = Site.routeKeys(data[kind.list], kind.prefix)[view.index];
      return key ? kind.href(key) : kind.backHash;
    },
    /** "blog" | "projects" while a post/project is open, "dj" on the Dj_Mar page, else null. */
    section: () => (view ? view.section : null),
    /** Open an item by index (used right after creating a new post). */
    open(section, index) {
      const kind = KINDS[section];
      const key = Site.routeKeys(content()[kind.list], kind.prefix)[index];
      location.hash = kind.href(key);
    },
  };
})();
