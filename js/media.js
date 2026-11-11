/*
 * media.js — images, videos and embeds, plus page addresses (slugs).
 * Used by project galleries, blog posts and the home page lists.
 */
(function () {
  "use strict";
  const Site = window.Site;
  const { el } = Site;

  const IMAGE_RE = /\.(png|jpe?g|gif|webp|avif)(?:[?#].*)?$/i;
  const VIDEO_RE = /\.(mp4|webm|mov|m4v)(?:[?#].*)?$/i;
  const YOUTUBE_RE = /^https?:\/\/(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/)|youtu\.be\/)([\w-]{11})/i;
  const VIMEO_RE = /^https?:\/\/(?:www\.)?vimeo\.com\/(?:video\/)?(\d+)/i;
  const WORDS_PER_MINUTE = 230;

  /** Media may be relative paths (media/x.png) or https URLs only. */
  Site.safeSrc = function safeSrc(src) {
    const s = String(src || "").trim();
    return /^(https:\/\/|\.?\/(?!\/)|[\w-]+\/)/i.test(s) && !/^javascript:/i.test(s) ? s : "";
  };

  /** "image" | "video" | "youtube" | "vimeo" | null */
  Site.mediaKind = function mediaKind(src) {
    const s = String(src || "").trim();
    if (YOUTUBE_RE.test(s)) return "youtube";
    if (VIMEO_RE.test(s)) return "vimeo";
    if (!Site.safeSrc(s)) return null;
    if (VIDEO_RE.test(s)) return "video";
    if (IMAGE_RE.test(s)) return "image";
    return null;
  };

  /** One image, video or embed element, or null if the source isn't usable. */
  Site.mediaNode = function mediaNode(src, label, opts) {
    const s = String(src || "").trim();
    const kind = Site.mediaKind(s);
    const alt = label || "";
    if (kind === "image") return el("img", { src: s, alt, loading: "lazy" });
    if (kind === "video") {
      const cover = Boolean(opts && opts.cover);
      const video = el("video", { src: s, preload: "metadata", playsinline: true, "aria-label": alt || null, controls: !cover, loop: cover });
      if (cover) {
        video.muted = true; // the property, not the attribute, is what allows autoplay
        video.autoplay = true;
      }
      return video;
    }
    if (kind === "youtube" || kind === "vimeo") {
      const id = (kind === "youtube" ? YOUTUBE_RE : VIMEO_RE).exec(s)[1];
      const url = kind === "youtube" ? `https://www.youtube-nocookie.com/embed/${id}` : `https://player.vimeo.com/video/${id}`;
      return el("div", { class: "embed" }, [
        el("iframe", { src: url, title: alt || `${kind === "youtube" ? "YouTube" : "Vimeo"} video`, loading: "lazy", allow: "fullscreen; picture-in-picture; encrypted-media", allowfullscreen: true }),
      ]);
    }
    return null;
  };

  /** "My First Post!" → "my-first-post" */
  Site.slugify = (text) =>
    String(text || "")
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80);

  /** Unique page address for each item: its slug, else its title, else "<prefix>-<n>". */
  Site.routeKeys = function routeKeys(items, prefix) {
    const seen = new Map();
    return (items || []).map((item, i) => {
      const base = Site.slugify(item && (item.slug || item.title)) || `${prefix}-${i + 1}`;
      const n = (seen.get(base) || 0) + 1;
      seen.set(base, n);
      return n === 1 ? base : `${base}-${n}`;
    });
  };

  Site.postHref = (key) => `#/blog/${key}`;
  Site.projectHref = (key) => `#/projects/${key}`;

  /** Minutes to read a Markdown body, or 0 if there's nothing to read. */
  Site.readingMinutes = function readingMinutes(body) {
    const words = String(body || "").replace(/!\[[^\]]*\]\([^)]*\)/g, " ").split(/\s+/).filter(Boolean).length;
    return words ? Math.max(1, Math.round(words / WORDS_PER_MINUTE)) : 0;
  };

  /** First media item that can fill a square cover (images and video files, not embeds). */
  Site.coverMedia = (media) =>
    (media || []).find((m) => m && ["image", "video"].includes(Site.mediaKind(m.src))) || null;
})();
