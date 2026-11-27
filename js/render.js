/*
 * render.js — turns content into DOM.
 * Every text that comes from content carries data-path="<dotted path>",
 * which is how the in-page editor knows what to update.
 */
(function () {
  "use strict";
  const Site = window.Site;
  const { el, safeHref } = Site; // media.js adds routeKeys

  const NO_LINK = new Set(["", "#"]);
  const hasLink = (href) => !NO_LINK.has(String(href || "").trim());

  /** Fill every static [data-path] element in the HTML from content. */
  function bindPaths(c) {
    document.querySelectorAll("[data-path]:not([data-render])").forEach((node) => {
      const v = Site.getIn(c, node.dataset.path);
      if (typeof v === "string" || typeof v === "number") node.textContent = String(v);
    });
    document.title = c.name;
  }

  Site.renderTitle = function renderTitle(name) {
    Site.byId("heroTitle").textContent = String(name || "");
  };

  /** One line of a list: title, a gray subtitle, and something gray on the right. */
  function row(tag, attrs, { title, sub, side, note }) {
    return el(tag, { class: "row", ...attrs }, [
      el("span", { class: "row-main" }, [
        el("span", { class: "row-title", text: title.text, "data-path": title.path }),
        sub ? el("span", { class: "row-sub", text: sub.text, "data-path": sub.path }) : null,
        note ? el("span", { class: "row-note", text: note.text, "data-path": note.path }) : null,
      ].filter(Boolean)),
      side ? el("span", { class: "row-date", text: side.text, "data-path": side.path }) : null,
    ].filter(Boolean));
  }

  function renderPosts(posts) {
    const root = Site.byId("setlist");
    root.textContent = "";
    const keys = Site.routeKeys(posts, "post");
    posts.forEach((p, i) =>
      root.append(el("li", null, [
        row("a", { href: Site.postHref(keys[i]) }, {
          title: { text: p.title, path: `posts.${i}.title` },
          sub: { text: p.excerpt, path: `posts.${i}.excerpt` },
          side: { text: p.date, path: `posts.${i}.date` },
        }),
      ]))
    );
  }

  function renderProjects(projects) {
    const root = Site.byId("projectList");
    root.textContent = "";
    const keys = Site.routeKeys(projects, "project");
    projects.forEach((p, i) =>
      root.append(el("li", null, [
        row("a", { href: Site.projectHref(keys[i]) }, {
          title: { text: p.title, path: `projects.${i}.title` },
          sub: { text: p.blurb, path: `projects.${i}.blurb` },
          side: { text: p.year, path: `projects.${i}.year` },
        }),
      ]))
    );
  }

  /** Turn a row's title into a link when the item has an address. */
  function linkTitle(line, href, path) {
    if (!hasLink(href)) return line;
    const name = line.querySelector(".row-title");
    name.replaceWith(el("a", { class: "row-title", href: safeHref(href), target: "_blank", rel: "noopener", text: name.textContent, "data-path": path }));
    return line;
  }

  function renderPeople(people) {
    const root = Site.byId("peopleList");
    root.textContent = "";
    people.forEach((p, i) => root.append(linkTitle(row("li", null, {
      title: { text: p.name, path: `people.${i}.name` },
      sub: { text: p.role, path: `people.${i}.role` },
      note: { text: p.note, path: `people.${i}.note` },
    }), p.href, `people.${i}.name`)));
  }

  function renderReading(books) {
    const root = Site.byId("readingList");
    root.textContent = "";
    books.forEach((b, i) => root.append(linkTitle(row("li", null, {
      title: { text: b.title, path: `reading.${i}.title` },
      sub: { text: b.author, path: `reading.${i}.author` },
      note: { text: b.note, path: `reading.${i}.note` },
    }), b.href, `reading.${i}.title`)));
  }

  /**
   * The site's songs. Each row is a button with data-song=<track id>; main.js
   * plays that song on click and marks the one playing. Titles and artists are
   * edited in the Music part of the editor panel, so these rows carry no data-path
 * (el() skips the undefined paths).
   */
  function renderMusic(music) {
    const root = Site.byId("songList");
    root.textContent = "";
    Site.parseSongs(music.songs).forEach((s) => {
      const line = row("button", { type: "button", "data-song": s.id }, {
        title: { text: s.title || "Untitled" },
        sub: { text: s.artist || "" },
        side: { text: "" },
      });
      root.append(el("li", null, [line]));
      if (!s.title) Site.fetchTrackInfo(s.id).then((info) => { if (info.title) line.querySelector(".row-title").textContent = info.title; });
    });
    const link = Site.byId("playlistLink");
    const playlist = String(music.playlist || "").trim();
    link.hidden = !hasLink(playlist);
    if (!link.hidden) link.href = safeHref(playlist);
  }

  function renderOutro(c) {
    const email = Site.byId("contactEmail");
    email.textContent = c.contact.email;
    email.dataset.path = "contact.email";
    email.href = safeHref(`mailto:${c.contact.email}`);
    const links = Site.byId("contactLinks");
    links.textContent = "";
    // Every link gets a spot; one without an address yet shows as plain gray text.
    (c.contact.links || []).forEach((l, i) => {
      const attrs = { text: l.label, "data-path": `contact.links.${i}.label` };
      links.append(hasLink(l.href)
        ? el("a", { ...attrs, href: safeHref(l.href), target: "_blank", rel: "noopener" })
        : el("span", { ...attrs, class: "no-link", title: "Link coming soon" }));
    });
  }

  /** Re-point list links after a title or slug changes (the address comes from them). */
  Site.updateListLinks = function updateListLinks(c) {
    const postKeys = Site.routeKeys(c.posts, "post");
    document.querySelectorAll("#setlist a.row").forEach((a, i) => postKeys[i] && a.setAttribute("href", Site.postHref(postKeys[i])));
    const projectKeys = Site.routeKeys(c.projects, "project");
    document.querySelectorAll("#projectList a.row").forEach((a, i) => projectKeys[i] && a.setAttribute("href", Site.projectHref(projectKeys[i])));
  };

  /** Every list on the home page. Called again when items are added, removed or reordered. */
  Site.renderLists = function renderLists(c) {
    renderPosts(c.posts || []);
    renderProjects(c.projects || []);
    renderPeople(c.people || []);
    renderReading(c.reading || []);
    renderMusic(c.music || {});
    window.dispatchEvent(new Event("site:lists"));
  };

  Site.render = function render(c) {
    Site.renderTitle(c.name);
    Site.renderLists(c);
    renderOutro(c);
    bindPaths(c);
  };
})();
