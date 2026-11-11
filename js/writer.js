/*
 * writer.js — the writing box for a blog post or project write-up (edit mode only).
 * Markdown text, a small toolbar, a Write/Preview switch, and image/video upload
 * by button, drag-and-drop or paste.
 */
(function () {
  "use strict";
  const Site = window.Site;
  const { el } = Site;

  const HELP =
    "Markdown: ## heading, **bold**, *italic*, [link](https://…), - list, > quote. " +
    "Drop or paste images and videos to upload them. A YouTube or Vimeo link on its own line becomes a player.";

  Site.createWriter = function createWriter({ path, value }) {
    const area = el("textarea", { class: "wr-area", "data-path": path, spellcheck: "true", "aria-label": "Write here", placeholder: "Start writing…" });
    area.value = value;
    const preview = el("div", { class: "prose wr-preview", hidden: true });
    const status = el("p", { class: "wr-status", role: "status", text: HELP });
    const fileInput = el("input", { type: "file", accept: "image/*,video/*", multiple: true, class: "visually-hidden" });

    const commit = () => Site.editor.commit(path, area.value, { source: area });
    const fit = () => {
      area.style.height = "auto";
      area.style.height = `${area.scrollHeight + 2}px`;
    };

    /** Replace the selection with `text`, then select [selFrom, selTo) inside it. Keeps undo where supported. */
    function insert(text, selFrom, selTo) {
      area.focus();
      const start = area.selectionStart;
      const native = document.execCommand && document.execCommand("insertText", false, text);
      if (!native) {
        area.setRangeText(text, start, area.selectionEnd, "end");
        commit();
      }
      if (selFrom != null) area.setSelectionRange(start + selFrom, start + (selTo == null ? selFrom : selTo));
      fit();
    }

    const selected = () => area.value.slice(area.selectionStart, area.selectionEnd);

    function wrap(mark, fallback) {
      const text = selected() || fallback;
      insert(`${mark}${text}${mark}`, mark.length, mark.length + text.length);
    }

    /** Add `prefix` to the start of every selected line. */
    function prefixLines(prefix) {
      const v = area.value;
      const from = v.lastIndexOf("\n", area.selectionStart - 1) + 1;
      const endNl = v.indexOf("\n", area.selectionEnd);
      const to = endNl === -1 ? v.length : endNl;
      area.setSelectionRange(from, to);
      insert(v.slice(from, to).split("\n").map((l) => prefix + l).join("\n"));
    }

    function link() {
      const text = selected() || "link text";
      const out = `[${text}](https://)`;
      insert(out, text.length + 3, out.length - 1);
    }

    async function uploadFiles(files) {
      const list = Array.from(files || []).filter((f) => /^(image|video)\//.test(f.type) || /\.(mov|m4v)$/i.test(f.name));
      if (!list.length) return;
      for (const [n, file] of list.entries()) {
        status.textContent = `Uploading ${n + 1} of ${list.length}: ${file.name}…`;
        try {
          const src = await Site.editor.upload(file);
          const before = area.selectionStart > 0 && area.value[area.selectionStart - 1] !== "\n" ? "\n\n" : "";
          insert(`${before}![](${src})\n\n`, before.length + 2);
        } catch (err) {
          console.error("Upload failed:", err);
          status.textContent = `${file.name}: ${err.message}`;
          return;
        }
      }
      status.textContent = "Uploaded. Type a caption between the [ ] brackets.";
    }

    const tools = [
      ["Heading", () => prefixLines("## ")],
      ["Bold", () => wrap("**", "bold text")],
      ["Italic", () => wrap("*", "italic text")],
      ["Link", link],
      ["List", () => prefixLines("- ")],
      ["Quote", () => prefixLines("> ")],
      ["Image or video", () => fileInput.click()],
    ].map(([label, fn]) => {
      const b = el("button", { type: "button", class: "wr-tool", text: label });
      b.addEventListener("mousedown", (e) => e.preventDefault()); // keep the text selection
      b.addEventListener("click", fn);
      return b;
    });

    const writeTab = el("button", { type: "button", class: "wr-tab", "aria-pressed": "true", text: "Write" });
    const previewTab = el("button", { type: "button", class: "wr-tab", "aria-pressed": "false", text: "Preview" });
    function showPreview(on) {
      writeTab.setAttribute("aria-pressed", String(!on));
      previewTab.setAttribute("aria-pressed", String(on));
      area.hidden = on;
      tools.forEach((t) => (t.disabled = on));
      preview.hidden = !on;
      preview.textContent = "";
      if (on) preview.append(Site.renderMarkdown(area.value));
      else fit();
    }
    writeTab.addEventListener("click", () => showPreview(false));
    previewTab.addEventListener("click", () => showPreview(true));

    area.addEventListener("input", () => {
      commit();
      fit();
    });
    area.addEventListener("keydown", (e) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      if (e.key === "b") { e.preventDefault(); wrap("**", "bold text"); }
      if (e.key === "i") { e.preventDefault(); wrap("*", "italic text"); }
      if (e.key === "k") { e.preventDefault(); link(); }
    });
    area.addEventListener("dragover", (e) => {
      if (e.dataTransfer && Array.from(e.dataTransfer.types).includes("Files")) e.preventDefault();
    });
    area.addEventListener("drop", (e) => {
      if (!e.dataTransfer || !e.dataTransfer.files.length) return;
      e.preventDefault();
      uploadFiles(e.dataTransfer.files);
    });
    area.addEventListener("paste", (e) => {
      if (!e.clipboardData || !e.clipboardData.files.length) return;
      e.preventDefault();
      uploadFiles(e.clipboardData.files);
    });
    fileInput.addEventListener("change", () => {
      uploadFiles(fileInput.files);
      fileInput.value = "";
    });

    const node = el("div", { class: "writer" }, [
      el("div", { class: "wr-bar" }, [writeTab, previewTab, el("span", { class: "wr-sep", "aria-hidden": "true" }), ...tools]),
      area,
      preview,
      status,
      fileInput,
    ]);
    requestAnimationFrame(fit);
    return node;
  };
})();
