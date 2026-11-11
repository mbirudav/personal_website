/* util.js — tiny shared helpers. */
(function () {
  "use strict";
  const Site = (window.Site = window.Site || {});

  /** Build a DOM node. Text always goes through textContent, never innerHTML. */
  Site.el = function el(tag, props, children) {
    const node = document.createElement(tag);
    if (props) {
      for (const [key, value] of Object.entries(props)) {
        if (value == null || value === false) continue;
        if (key === "class") node.className = value;
        else if (key === "text") node.textContent = value;
        else if (key === "style") {
          for (const [prop, v] of Object.entries(value)) node.style.setProperty(prop, v);
        } else node.setAttribute(key, value === true ? "" : String(value));
      }
    }
    for (const child of [].concat(children || [])) {
      if (child == null) continue;
      node.append(child instanceof Node ? child : String(child));
    }
    return node;
  };

  Site.byId = (id) => document.getElementById(id);

  Site.reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  /** Deterministic 0..1 pseudo-random number from an integer seed. */
  Site.hash = function hash(n) {
    let x = Math.imul((n | 0) ^ 0x9e3779b9, 0x85ebca6b);
    x ^= x >>> 13;
    x = Math.imul(x, 0xc2b2ae35);
    x ^= x >>> 16;
    return (x >>> 0) / 4294967296;
  };

  /** Only allow http(s), mailto, in-page and relative links from content.js. */
  Site.safeHref = function safeHref(href) {
    const s = String(href || "#").trim();
    return /^(https?:\/\/|mailto:|#|\/|\.\/)/i.test(s) ? s : "#";
  };

  Site.clamp01 = (v) => Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));

  Site.pad2 = (n) => String(n).padStart(2, "0");

  const toKeys = (path) => (Array.isArray(path) ? path : String(path).split(".").filter(Boolean));

  /** Read a dotted path like "projects.0.title". */
  Site.getIn = (obj, path) => toKeys(path).reduce((acc, key) => (acc == null ? undefined : acc[key]), obj);

  /** Return a copy of obj with the value at `path` replaced. Never mutates. */
  Site.setIn = function setIn(obj, path, value) {
    const keys = toKeys(path);
    if (!keys.length) return value;
    const [head, ...rest] = keys;
    const base = obj == null ? (/^\d+$/.test(head) ? [] : {}) : obj;
    const child = setIn(base[head], rest, value);
    if (Array.isArray(base)) {
      const copy = base.slice();
      copy[Number(head)] = child;
      return copy;
    }
    return { ...base, [head]: child };
  };

  /** Minimal state container for the live content (the editor's draft). */
  Site.createStore = function createStore(initial) {
    let state = initial;
    const subs = new Set();
    return {
      get: () => state,
      set(next) {
        state = next;
        subs.forEach((fn) => fn(state));
      },
      subscribe(fn) {
        subs.add(fn);
        return () => subs.delete(fn);
      },
    };
  };

})();
