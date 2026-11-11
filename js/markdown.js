/*
 * markdown.js — turns the Markdown you write in a post into page elements.
 * Builds DOM nodes directly (never innerHTML), so text can't inject markup.
 *
 * Supported:
 *   ## Heading   ### Smaller heading
 *   **bold**  *italic*  `code`  [link](https://…)
 *   - list item    1. numbered item    > quote    --- (rule)
 *   ``` code block ```
 *   ![caption](media/photo.png)   image, or video for .mp4/.webm/.mov
 *   A YouTube or Vimeo link on its own line becomes an embedded player.
 */
(function () {
  "use strict";
  const Site = window.Site;
  const { el } = Site;

  const INLINE_RE = /(`[^`]+`)|(\*\*[^*]+\*\*)|(\*[^*\s][^*]*\*|(?<!\w)_[^_\s][^_]*_(?!\w))|(!?\[[^\]]*\]\([^)\s]+\))/;
  const LINK_RE = /^(!?)\[([^\]]*)\]\(([^)\s]+)\)$/;
  const MEDIA_LINE_RE = /^!\[([^\]]*)\]\(([^)\s]+)\)$/;
  const BARE_URL_RE = /^https?:\/\/\S+$/;
  const LIST_RE = /^(\s*)([-*]|\d+\.)\s+(.*)$/;
  const HEADING_RE = /^(#{1,3})\s+(.*)$/;

  /** Inline formatting → array of nodes/strings. */
  function inline(text) {
    const out = [];
    let rest = text;
    while (rest) {
      const m = INLINE_RE.exec(rest);
      if (!m) {
        out.push(rest);
        break;
      }
      if (m.index) out.push(rest.slice(0, m.index));
      const tok = m[0];
      if (m[1]) out.push(el("code", { text: tok.slice(1, -1) }));
      else if (m[2]) out.push(el("strong", null, inline(tok.slice(2, -2))));
      else if (m[3]) out.push(el("em", null, inline(tok.slice(1, -1))));
      else out.push(linkOrImage(tok));
      rest = rest.slice(m.index + tok.length);
    }
    return out;
  }

  function linkOrImage(tok) {
    const [, bang, label, url] = LINK_RE.exec(tok);
    if (bang) return Site.mediaNode(url, label) || label;
    const href = Site.safeHref(url);
    const external = /^https?:/i.test(href);
    return el("a", { href, target: external ? "_blank" : null, rel: external ? "noopener" : null }, inline(label));
  }

  /** A line that is only an image/video/embed becomes a captioned figure. */
  function figure(line) {
    const m = MEDIA_LINE_RE.exec(line);
    const src = m ? m[2] : BARE_URL_RE.test(line) ? line : "";
    const caption = m ? m[1] : "";
    const node = src && Site.mediaNode(src, caption);
    if (!node) return null;
    return el("figure", { class: "media" }, [node, caption ? el("figcaption", { text: caption }) : null]);
  }

  function list(lines, start) {
    const ordered = /\d/.test(LIST_RE.exec(lines[start])[2]);
    const root = el(ordered ? "ol" : "ul");
    let i = start;
    while (i < lines.length) {
      const m = LIST_RE.exec(lines[i]);
      if (!m || /\d/.test(m[2]) !== ordered) break;
      root.append(el("li", null, inline(m[3])));
      i += 1;
    }
    return { node: root, next: i };
  }

  /** Markdown string → DocumentFragment. */
  Site.renderMarkdown = function renderMarkdown(source) {
    const lines = String(source || "").replace(/\r\n?/g, "\n").split("\n");
    const frag = document.createDocumentFragment();
    let para = [];
    const flush = () => {
      if (!para.length) return;
      const p = el("p");
      para.forEach((line, k) => {
        if (k) p.append(el("br"));
        p.append(...inline(line));
      });
      frag.append(p);
      para = [];
    };

    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i];
      const line = raw.trim();
      if (!line) { flush(); continue; }
      if (line.startsWith("```")) {
        flush();
        const code = [];
        for (i += 1; i < lines.length && !lines[i].trim().startsWith("```"); i++) code.push(lines[i]);
        frag.append(el("pre", null, [el("code", { text: code.join("\n") })]));
        continue;
      }
      const heading = HEADING_RE.exec(line);
      if (heading) {
        flush();
        frag.append(el(heading[1].length === 3 ? "h3" : "h2", null, inline(heading[2])));
        continue;
      }
      if (/^(-{3,}|\*{3,})$/.test(line)) { flush(); frag.append(el("hr")); continue; }
      if (line.startsWith(">")) {
        flush();
        const quote = [];
        for (; i < lines.length && lines[i].trim().startsWith(">"); i++) quote.push(lines[i].trim().replace(/^>\s?/, ""));
        i -= 1;
        frag.append(el("blockquote", null, quote.map((q) => el("p", null, inline(q)))));
        continue;
      }
      if (LIST_RE.test(raw)) {
        flush();
        const { node, next } = list(lines, i);
        frag.append(node);
        i = next - 1;
        continue;
      }
      const fig = figure(line);
      if (fig) { flush(); frag.append(fig); continue; }
      para.push(line);
    }
    flush();
    return frag;
  };
})();
