/*
 * render.js — turns content into DOM.
 * Every text that comes from content.js carries data-path="<dotted path>",
 * which is how the in-page editor knows what to update.
 */
(function () {
  "use strict";
  const Site = window.Site;
  const { el, pad2, safeHref } = Site; // media.js adds coverMedia, mediaNode, routeKeys

  /** Fill every static [data-path] element in the HTML from content. */
  function bindPaths(c) {
    document.querySelectorAll("[data-path]:not([data-render])").forEach((node) => {
      const v = Site.getIn(c, node.dataset.path);
      if (typeof v === "string" || typeof v === "number") node.textContent = String(v);
    });
    document.title = c.name;
  }

  /** Hero title: last word in italic. */
  Site.renderTitle = function renderTitle(name) {
    const h1 = Site.byId("heroTitle");
    const words = String(name || "").split(/\s+/).filter(Boolean);
    h1.textContent = "";
    if (words.length < 2) return void (h1.textContent = name);
    h1.append(`${words.slice(0, -1).join(" ")} `, el("em", { text: words[words.length - 1] }));
  };

  function renderMeta(meta) {
    const root = Site.byId("heroMeta");
    (meta || []).forEach((m, i) =>
      root.append(
        el("div", null, [
          el("dt", { text: m.label, "data-path": `meta.${i}.label` }),
          el("dd", { text: m.value, "data-path": `meta.${i}.value` }),
        ])
      )
    );
  }

  const stackLine = (stack) => (stack || []).join(" / ");

  function sleeveContent(p) {
    const cover = Site.coverMedia(p.media);
    const node = cover && Site.mediaNode(cover.src, cover.caption || `Screenshot of ${p.title}`, { cover: true });
    if (node) return node;
    return el("div", { class: "ph" }, [el("span", { text: "Screenshot or video" }), el("span", { text: "open the project and add media" })]);
  }

  function renderFeature(p, href, revealed) {
    const root = Site.byId("feature");
    root.textContent = "";
    root.append(
      el("article", { class: `feature reveal${revealed ? " in" : ""}` }, [
        el("a", { class: "feature-fig", href, "aria-label": p.title }, [
          el("div", { class: "disc", "aria-hidden": "true" }, [el("div", { class: "disc-spin" }, [el("span", { class: "disc-label" })])]),
          el("div", { class: "sleeve" }, [sleeveContent(p)]),
        ]),
        el("div", { class: "feature-text" }, [
          el("p", { class: "kicker" }, [
            el("span", { text: p.cat, "data-path": "projects.0.cat" }),
            " · ",
            el("span", { text: p.year, "data-path": "projects.0.year" }),
            " · Featured",
          ]),
          el("h3", { class: "feature-title", text: p.title, "data-path": "projects.0.title" }),
          el("p", { class: "feature-blurb", text: p.blurb, "data-path": "projects.0.blurb" }),
          el("p", { class: "stack", text: stackLine(p.stack) }),
          el("a", { class: "text-link", href, text: "View project" }),
        ]),
      ])
    );
  }

  function renderProjects(list, revealed) {
    const root = Site.byId("discoList");
    root.textContent = "";
    Site.byId("feature").textContent = "";
    if (!list.length) return;
    const keys = Site.routeKeys(list, "project");
    renderFeature(list[0], Site.projectHref(keys[0]), revealed);
    list.slice(1).forEach((p, k) => {
      const i = k + 1;
      root.append(
        el("li", null, [
          el("a", { class: `disco-row reveal${revealed ? " in" : ""}`, href: Site.projectHref(keys[i]), style: { "--i": String(k) } }, [
            el("span", { class: "dr-cat", text: p.cat, "data-path": `projects.${i}.cat` }),
            el("span", { class: "dr-main" }, [
              el("strong", { text: p.title, "data-path": `projects.${i}.title` }),
              el("span", { text: p.blurb, "data-path": `projects.${i}.blurb` }),
            ]),
            el("span", { class: "dr-stack", text: stackLine(p.stack) }),
            el("span", { class: "dr-year", text: p.year, "data-path": `projects.${i}.year` }),
          ]),
        ])
      );
    });
  }

  function renderPosts(posts, revealed) {
    const root = Site.byId("setlist");
    root.textContent = "";
    const keys = Site.routeKeys(posts, "post");
    posts.forEach((post, i) => {
      const minutes = Site.readingMinutes(post.body);
      root.append(
        el("li", null, [
          el("a", { class: `post reveal${revealed ? " in" : ""}`, href: Site.postHref(keys[i]), style: { "--i": String(i) } }, [
            el("span", { class: "post-num" }, [
              el("span", { class: "n", text: pad2(i + 1) }),
              el("span", { class: "eq", "aria-hidden": "true" }, [el("i"), el("i"), el("i")]),
            ]),
            el("span", { class: "post-main" }, [
              el("span", { class: "post-meta" }, [
                el("span", { text: post.format, "data-path": `posts.${i}.format` }),
                minutes ? ` · ${minutes} min · ` : " · ",
                el("time", { datetime: post.date, text: post.date, "data-path": `posts.${i}.date` }),
              ]),
              el("strong", { class: "post-title", text: post.title, "data-path": `posts.${i}.title` }),
              el("span", { class: "post-ex", text: post.excerpt, "data-path": `posts.${i}.excerpt` }),
            ]),
            el("span", { class: "post-arrow", "aria-hidden": "true", text: "→" }),
          ]),
        ])
      );
    });
  }

  function renderPeople(people) {
    const root = Site.byId("lineupActs");
    const stage = { name: Site.byId("stageName"), role: Site.byId("stageRole"), note: Site.byId("stageNote") };
    // Reads the live content so edits made in the editor show up on hover.
    const show = (i) => {
      const p = (Site.store ? Site.store.get() : {}).people?.[i] || people[i];
      stage.name.textContent = p.name;
      stage.role.textContent = p.role || "";
      stage.note.textContent = p.note || "";
      stage.name.dataset.path = `people.${i}.name`;
      stage.role.dataset.path = `people.${i}.role`;
      stage.note.dataset.path = `people.${i}.note`;
    };
    [1, 2, 3].forEach((tier) => {
      const row = people.map((p, i) => ({ p, i })).filter(({ p }) => (Number(p.tier) || 3) === tier);
      if (!row.length) return;
      const line = el("p", { class: `tier tier-${tier}` });
      row.forEach(({ p, i }, j) => {
        if (j > 0) line.append(el("span", { class: "sep", "aria-hidden": "true", text: "/" }));
        const act = el("a", { class: "act", href: safeHref(p.href), style: { "--i": String(i) }, text: p.name, "data-path": `people.${i}.name` });
        act.addEventListener("mouseenter", () => show(i));
        act.addEventListener("focus", () => show(i));
        line.append(act);
      });
      root.append(line);
    });
  }

  function renderOutro(c) {
    const email = Site.byId("contactEmail");
    email.textContent = c.contact.email;
    email.dataset.path = "contact.email";
    email.href = safeHref(`mailto:${c.contact.email}`);
    const links = Site.byId("contactLinks");
    (c.contact.links || []).forEach((l, i) =>
      links.append(
        el("a", { href: safeHref(l.href) }, [
          el("span", { text: l.label, "data-path": `contact.links.${i}.label` }),
          el("span", { "aria-hidden": "true", text: "↗" }),
        ])
      )
    );
  }

  /** Re-point list links after a title or slug changes (the address comes from them). */
  Site.updateListLinks = function updateListLinks(c) {
    const postKeys = Site.routeKeys(c.posts, "post");
    document.querySelectorAll("#setlist a.post").forEach((a, i) => postKeys[i] && a.setAttribute("href", Site.postHref(postKeys[i])));
    const projectKeys = Site.routeKeys(c.projects, "project");
    document.querySelectorAll("#feature a.feature-fig, #feature a.text-link").forEach((a) => projectKeys[0] && a.setAttribute("href", Site.projectHref(projectKeys[0])));
    document.querySelectorAll("#discoList a.disco-row").forEach((a, k) => projectKeys[k + 1] && a.setAttribute("href", Site.projectHref(projectKeys[k + 1])));
  };

  /** Projects and posts lists. Called again when items are added, removed or reordered. */
  Site.renderLists = function renderLists(c, revealed) {
    renderProjects(c.projects || [], revealed);
    renderPosts(c.posts || [], revealed);
  };

  Site.render = function render(c) {
    Site.renderTitle(c.name);
    renderMeta(c.meta);
    Site.renderLists(c, false);
    renderPeople(c.people || []);
    renderOutro(c);
    bindPaths(c);
  };
})();
