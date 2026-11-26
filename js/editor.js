/*
 * editor.js — edit the live site from the site.
 * Only the owner sees it: sign in at <site>/#/admin with the password set on the
 * server (EDIT_PASSWORD). Visitors never get the Edit button, and the server
 * refuses their writes anyway.
 *
 * Edit mode: every [data-path] text becomes editable in place; posts and
 * projects get a writer and media upload; the panel on the right edits
 * everything else. Save stores the draft in the database and reloads.
 *
 * Other scripts talk to it through Site.editor (commit, upload, removeItem…).
 */
(function () {
  "use strict";
  const Site = window.Site;
  const { el } = Site;

  const SESSION_URL = "/api/session";
  const CONTENT_URL = "/api/content";
  const UPLOAD_URL = "/api/upload";
  const BLOB_SCRIPT = "js/vendor/blob-upload.js";
  const SIGN_IN_HASH = "#/admin";
  const SESSION_TIMEOUT_MS = 4000;
  const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;
  const MULTIPART_ABOVE_BYTES = 8 * 1024 * 1024;
  const UPLOAD_TYPES = ["png", "jpg", "jpeg", "gif", "webp", "avif", "mp4", "webm", "mov", "m4v"];

  /** Is this browser signed in as the owner? */
  function checkSession() {
    if (location.protocol === "file:") return Promise.resolve(false);
    return fetch(SESSION_URL, { cache: "no-store", signal: AbortSignal.timeout(SESSION_TIMEOUT_MS) })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => Boolean(j && j.owner))
      .catch((err) => {
        console.warn("Couldn't check sign-in:", err);
        return false;
      });
  }

  async function sendJson(method, url, payload) {
    const res = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: payload === undefined ? undefined : JSON.stringify(payload),
    });
    const reply = await res.json().catch(() => ({}));
    return { status: res.status, ok: res.ok && reply.ok !== false, reply };
  }

  /** Problems that would make the server reject the save, phrased for the editor. */
  function validate(draft) {
    const errors = [];
    if (!String(draft.name || "").trim()) errors.push("Name can't be empty.");
    (Site.getIn(draft, "music.songs") || []).forEach((s, i) => {
      if (!Site.parseTrackId(s && s.url)) errors.push(`Song ${i + 1} needs a Spotify track link.`);
    });
    const playlist = String(Site.getIn(draft, "music.playlist") || "").trim();
    if (playlist && !Site.parsePlaylistId(playlist)) errors.push("The playlist link isn't a Spotify playlist link.");
    return errors;
  }

  /** Give every post/project without a slug its current address, so links keep working after a rename. */
  function freezeSlugs(draft) {
    return ["posts", "projects"].reduce((acc, list) => {
      const items = acc[list] || [];
      const keys = Site.routeKeys(items, list === "posts" ? "post" : "project");
      // A "[TODO…]" title is a stand-in, so its address waits for the real title.
      const keep = (item) => item.slug || /^\s*\[TODO/i.test(item.title || "");
      return Site.setIn(acc, list, items.map((item, i) => (keep(item) ? item : { ...item, slug: keys[i] })));
    }, draft);
  }

  const today = () => new Date().toISOString().slice(0, 10);

  /** The upload library is only fetched the first time you upload something. */
  let blobLib = null;
  function loadBlobLib() {
    blobLib = blobLib || new Promise((resolve, reject) => {
      const s = el("script", { src: BLOB_SCRIPT });
      s.onload = () => (window.BlobUpload ? resolve(window.BlobUpload) : reject(new Error("upload library didn't start")));
      s.onerror = () => {
        blobLib = null;
        reject(new Error("couldn't load the upload library"));
      };
      document.head.append(s);
    });
    return blobLib;
  }

  /** media/<safe-name>.<ext> for a file, or an Error explaining why it can't go up. */
  function uploadPath(file) {
    const dot = file.name.lastIndexOf(".");
    const ext = (dot > 0 ? file.name.slice(dot + 1) : "").toLowerCase();
    if (!UPLOAD_TYPES.includes(ext)) throw new Error(`${file.name} isn't an image or video this site can show (${UPLOAD_TYPES.join(", ")})`);
    if (file.size > MAX_UPLOAD_BYTES) throw new Error(`${file.name} is over 100 MB; use a YouTube or Vimeo link instead`);
    const stem = file.name.slice(0, dot).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "file";
    return `media/${stem}.${ext === "jpeg" ? "jpg" : ext}`;
  }

  /** Upload an image or video to Vercel Blob; resolves to its public URL. */
  async function upload(file) {
    const pathname = uploadPath(file);
    const { upload: put } = await loadBlobLib();
    try {
      const blob = await put(pathname, file, {
        access: "public",
        handleUploadUrl: UPLOAD_URL,
        multipart: file.size > MULTIPART_ABOVE_BYTES,
        contentType: file.type || undefined,
      });
      return blob.url;
    } catch (err) {
      console.error("Upload failed:", err);
      throw new Error(`Upload failed: ${err.message.replace(/^Vercel Blob: /, "")}`);
    }
  }

  // ------------------------------------------------------------ sign-in

  /** The password box. `onSignedIn` runs once the server accepts it. */
  function signInDialog(onSignedIn) {
    const input = el("input", { type: "password", id: "signinPassword", autocomplete: "current-password", required: true });
    const status = el("p", { class: "signin-status", role: "status" });
    const submit = el("button", { type: "submit", class: "ed-btn primary", text: "Sign in" });
    const cancel = el("button", { type: "button", class: "ed-btn", text: "Cancel" });
    const form = el("form", { class: "signin-form" }, [
      el("h2", { class: "signin-title", text: "Sign in to edit" }),
      el("label", { for: input.id, text: "Password" }),
      input,
      status,
      el("div", { class: "signin-actions" }, [cancel, submit]),
    ]);
    const dialog = el("dialog", { class: "signin", "aria-labelledby": "signinTitle" }, [form]);
    form.querySelector(".signin-title").id = "signinTitle";
    document.body.append(dialog);

    const close = () => {
      dialog.close();
      dialog.remove();
      if (location.hash === SIGN_IN_HASH) history.replaceState(null, "", location.pathname + location.search);
    };
    cancel.addEventListener("click", close);
    dialog.addEventListener("cancel", close);
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      submit.disabled = true;
      status.textContent = "Checking…";
      try {
        const typed = input.value;
        const { ok, reply, status: code } = await sendJson("POST", SESSION_URL, { password: typed });
        if (!ok) throw new Error(reply.error || `Sign-in failed (HTTP ${code})`);
        close();
        onSignedIn();
      } catch (err) {
        status.textContent = err.message;
        input.select();
      } finally {
        submit.disabled = false;
      }
    });
    dialog.showModal();
    input.focus();
  }

  /** Visitors: nothing, unless they open #/admin, which asks for the password. */
  function waitForSignIn(store) {
    let mounted = false;
    const maybeAsk = () => {
      if (mounted || location.hash !== SIGN_IN_HASH || document.querySelector("dialog.signin")) return;
      signInDialog(() => {
        mounted = true;
        window.removeEventListener("hashchange", maybeAsk);
        mountEditor(store).setEditing(true);
      });
    };
    window.addEventListener("hashchange", maybeAsk);
    maybeAsk();
  }

  /** Page elements (not panel fields, not the writer box) that are edited in place. */
  function editableNodes(scope) {
    return Array.from((scope || document).querySelectorAll("[data-path]")).filter((n) => !n.closest(".editor") && !/^(TEXTAREA|INPUT)$/.test(n.tagName));
  }

  Site.initEditor = function initEditor(store) {
    checkSession().then((owner) => {
      if (!owner) return waitForSignIn(store);
      if (location.hash === SIGN_IN_HASH) history.replaceState(null, "", location.pathname + location.search);
      mountEditor(store);
    });
  };

  function mountEditor(store) {
    let editing = false, dirty = false, leaving = false, forceNext = false;

    const toggle = el("button", { type: "button", class: "edit-toggle", "aria-pressed": "false", text: "Edit" });
    document.querySelector(".topbar").insertBefore(toggle, document.querySelector(".play-mini"));

    const status = el("p", { class: "editor-status", role: "status", text: "Edits stay in this tab until you save." });
    const saveBtn = el("button", { type: "button", class: "ed-btn primary", text: "Save", disabled: true });
    const discardBtn = el("button", { type: "button", class: "ed-btn", text: "Discard", disabled: true });
    const hideBtn = el("button", { type: "button", class: "ed-btn", text: "Hide panel" });
    const signOutBtn = el("button", { type: "button", class: "ed-link", text: "Sign out" });
    const body = el("div", { class: "editor-body" });
    const panel = el("aside", { class: "editor", "aria-label": "Site editor" }, [
      el("div", { class: "editor-bar" }, [el("h2", { class: "editor-title", text: "Editor" }), discardBtn, saveBtn, hideBtn]),
      status,
      body,
      el("div", { class: "editor-foot" }, [signOutBtn]),
    ]);
    document.body.append(panel);

    const setStatus = (text, isError) => {
      status.textContent = text;
      status.classList.toggle("is-error", Boolean(isError));
    };

    function markDirty() {
      dirty = true;
      toggle.classList.add("is-dirty");
      saveBtn.disabled = false;
      discardBtn.disabled = false;
      setStatus("Unsaved changes. Save (⌘S) puts them on the live site.");
    }

    /** Copy a value to every element showing the same path, except the one being typed in. */
    function syncPath(path, value, except) {
      if (typeof value !== "string" && typeof value !== "number") return;
      if (/^(posts|projects)\.\d+\.(title|slug)$/.test(path)) Site.updateListLinks(store.get());
      document.querySelectorAll(`[data-path="${CSS.escape(path)}"]`).forEach((n) => {
        if (n === except || n.closest(".editor")) return;
        if (n.tagName === "TEXTAREA") n.value = String(value);
        else n.textContent = String(value);
      });
    }

    function setInline(on, scope) {
      if (!scope) {
        if (on) Site.byId("heroTitle").textContent = store.get().name; // flatten the italic split while typing
        else Site.renderTitle(store.get().name);
      }
      editableNodes(scope).forEach((n) => {
        if (!on) return n.removeAttribute("contenteditable");
        n.setAttribute("contenteditable", "plaintext-only");
        if (n.contentEditable !== "plaintext-only") n.setAttribute("contenteditable", "true"); // older Firefox
        n.spellcheck = true;
      });
    }

    /** Re-draw what depends on list structure: home lists, the open post/project. */
    function refreshViews() {
      Site.renderLists(store.get(), true);
      Site.reader.refresh();
      if (editing) setInline(true, document.querySelector("main"));
    }

    const form = Site.createEditorForm({
      mount: body,
      store,
      onChange(path, value, structural) {
        if (structural) refreshViews();
        else syncPath(path, value, null);
        markDirty();
      },
    });

    /** The one way page code changes the draft. */
    function commit(path, value, opts) {
      const { structural = false, source = null } = opts || {};
      store.set(Site.setIn(store.get(), path, value));
      if (structural) {
        form.render();
        refreshViews();
      } else {
        syncPath(path, value, source);
        form.syncField(path, value);
      }
      markDirty();
    }

    function newPost() {
      const post = { slug: "", title: "Untitled post", excerpt: "", format: "Essay", date: today(), body: "" };
      commit("posts", [post, ...(store.get().posts || [])], { structural: true });
      Site.reader.open("blog", 0);
    }

    function removeItem(list, index) {
      commit(list, (store.get()[list] || []).filter((_, i) => i !== index), { structural: true });
    }

    Site.editor = { isEditing: () => editing, commit, upload, newPost, removeItem };
    Site.onViewRendered = (root) => editing && setInline(true, root);

    function setEditing(on) {
      editing = on;
      document.body.classList.toggle("is-editing", on);
      toggle.setAttribute("aria-pressed", String(on));
      toggle.textContent = on ? "Done" : "Edit";
      setPanel(on);
      Site.reader.refresh(); // writer ↔ rendered post
      setInline(on);
    }

    function setPanel(open) {
      panel.classList.toggle("is-open", open);
      document.body.classList.toggle("has-panel", open);
      hideBtn.textContent = open ? "Hide panel" : "Show panel";
    }

    async function save() {
      const draft = freezeSlugs(store.get());
      const errors = validate(draft);
      if (errors.length) return setStatus(errors.join(" "), true);
      setStatus("Saving…");
      saveBtn.disabled = true;
      try {
        const { ok, status: code, reply } = await sendJson("PUT", CONTENT_URL, {
          data: draft,
          baseVersion: Site.contentInfo.version,
          force: forceNext,
        });
        if (code === 409) {
          forceNext = true;
          saveBtn.disabled = false;
          return setStatus(`${reply.error} Save again to replace it with what's here, or Discard to load the newer version.`, true);
        }
        if (code === 401) {
          saveBtn.disabled = false;
          setStatus("You were signed out. Sign in again; your edits are still here.", true);
          return signInDialog(() => setStatus("Signed in. Press Save again."));
        }
        if (!ok) throw new Error(reply.error || `Save failed (HTTP ${code})`);
        leaving = true;
        const href = Site.reader.hrefIn(draft);
        if (href) history.replaceState(null, "", href); // reload onto the saved address
        sessionStorage.setItem("editor:reopen", "1");
        location.reload();
      } catch (err) {
        console.error("Save failed:", err);
        saveBtn.disabled = false;
        setStatus(`${err.message}. Check your connection and try again; your edits are still here.`, true);
      }
    }

    toggle.addEventListener("click", () => setEditing(!editing));
    hideBtn.addEventListener("click", () => setPanel(!panel.classList.contains("is-open")));
    saveBtn.addEventListener("click", save);
    signOutBtn.addEventListener("click", async () => {
      await sendJson("DELETE", SESSION_URL).catch((err) => console.warn("Sign-out request failed:", err));
      location.reload(); // warns first if there are unsaved edits
    });
    discardBtn.addEventListener("click", () => {
      leaving = true;
      location.reload();
    });
    document.querySelectorAll("[data-new-post]").forEach((b) => b.addEventListener("click", newPost));

    // Inline typing → draft.
    document.addEventListener("input", (e) => {
      const n = e.target.closest && e.target.closest("[data-path][contenteditable]");
      if (!n || !editing) return;
      const value = n.textContent;
      store.set(Site.setIn(store.get(), n.dataset.path, value));
      syncPath(n.dataset.path, value, n);
      form.syncField(n.dataset.path, value);
      markDirty();
    });

    document.addEventListener("keydown", (e) => {
      const inField = e.target.closest && e.target.closest("[contenteditable]");
      // Enter finishes a one-line field; multi-line fields (the intro) take a new line.
      if (editing && e.key === "Enter" && inField && !inField.closest("[data-multiline]")) {
        e.preventDefault();
        e.target.blur();
      }
      if (editing && e.key === "s" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        save();
      }
    });

    // While editing, clicks on editable text don't follow links or press buttons,
    // and links that leave the site are off. Links between pages of the site still work.
    document.addEventListener(
      "click",
      (e) => {
        if (!editing || !e.target.closest) return;
        if (e.target.closest(".editor, .edit-toggle, .ed-only")) return;
        const control = e.target.closest("a, button");
        if (!control) return;
        const inText = Boolean(e.target.closest("[contenteditable]"));
        const internal = control.tagName === "A" && (control.getAttribute("href") || "").startsWith("#");
        if (inText || (control.tagName === "A" && !internal)) {
          e.preventDefault();
          e.stopPropagation();
        }
      },
      true
    );

    window.addEventListener("beforeunload", (e) => {
      if (dirty && !leaving) e.preventDefault();
    });

    if (Site.contentInfo.source === "fallback") {
      setStatus("Couldn't load the saved site, so this shows the starter text. Reload before editing.", true);
    }
    if (sessionStorage.getItem("editor:reopen")) {
      sessionStorage.removeItem("editor:reopen");
      setEditing(true);
      setStatus("Saved. The live site shows this now.");
    }
    return { setEditing };
  }
})();
