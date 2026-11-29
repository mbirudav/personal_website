/*
 * board.js — the blackboard on the right. Visitors draw on it in chalk and save;
 * the drawing goes to /api/board and everyone after them sees it. Older drawings
 * fade a little so the newest read on top.
 *
 * The signed-in owner, in Edit mode, clicks a drawing to pick it and can delete
 * it, or wipe the whole board.
 *
 * Drawings are stored in board units, 0..SIZE across and down (the board is
 * square), so they look the same at any screen size. Two canvases: `base` holds
 * the saved drawings, `ink` the one being drawn now and the owner's pick.
 */
(function () {
  "use strict";
  const Site = window.Site;

  const API = "/api/board";
  const SIZE = 1000;
  const MAX_POINTS = 2000;        // per drawing; the server checks the same limit
  const KEEP = 60;                // drawings the server keeps
  const MIN_STEP = 3;             // board units between recorded points
  const LINE_W = 7;               // chalk width, board units
  const OLDEST_ALPHA = 0.35;      // the oldest drawing on the board; the newest is fully bright
  const PICK_RADIUS = 14;         // board units: how near a click must land to pick a drawing
  const WIPE_CONFIRM_MS = 4000;
  const LOAD_TIMEOUT_MS = 6000;
  const MAX_DPR = 2;
  const REMEMBER_OWN_MS = 60_000; // the shared copy can lag ~20 s; until then, add your own saves from this tab
  const OWN_KEY = "board:own";
  const TILE = 48;                // chalk grain texture, pixels
  const CHALK = [
    { name: "White", hex: "#f4f1e8" },
    { name: "Yellow", hex: "#f3dc7b" },
    { name: "Pink", hex: "#f2a7c3" },
    { name: "Blue", hex: "#9ccbf0" },
  ];
  const PICKED = "#ff6b5e";

  /** A small tile of chalk grain in one colour: mostly solid, with flecks where chalk skips. */
  function chalkTile(hex) {
    const tile = document.createElement("canvas");
    tile.width = tile.height = TILE;
    const g = tile.getContext("2d");
    const img = g.createImageData(TILE, TILE);
    const [r, gr, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
    for (let i = 0; i < img.data.length; i += 4) {
      const grain = Math.random();
      img.data[i] = r;
      img.data[i + 1] = gr;
      img.data[i + 2] = b;
      img.data[i + 3] = grain < 0.14 ? 35 : 150 + grain * 105;
    }
    g.putImageData(img, 0, 0);
    return tile;
  }

  /** Distance from point (px, py) to the segment (ax, ay)–(bx, by). */
  function segmentDistance(px, py, ax, ay, bx, by) {
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
    return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
  }

  function touches(doodle, x, y) {
    return doodle.strokes.some(({ p }) => {
      if (p.length === 2) return Math.hypot(x - p[0], y - p[1]) <= PICK_RADIUS;
      for (let i = 2; i < p.length; i += 2) {
        if (segmentDistance(x, y, p[i - 2], p[i - 1], p[i], p[i + 1]) <= PICK_RADIUS) return true;
      }
      return false;
    });
  }

  const pointCount = (strokes) => strokes.reduce((n, s) => n + s.p.length / 2, 0);

  Site.createBoard = function createBoard() {
    const board = Site.byId("board");
    if (!board) return;
    const base = board.querySelector(".board-base");
    const ink = board.querySelector(".board-ink");
    const empty = board.querySelector(".board-empty");
    const tools = Site.byId("boardTools");
    const status = Site.byId("boardStatus");
    const button = (name) => tools.querySelector(`[data-board="${name}"]`);
    const tiles = CHALK.map((c) => chalkTile(c.hex));
    const patterns = new WeakMap(); // canvas context -> chalk patterns, made on first use

    let saved = [];     // drawings on the board, oldest first
    let mine = [];      // strokes drawn here and not saved yet
    let current = null; // the stroke under the pointer
    let color = 0;
    let picked = null;  // id of the drawing the owner picked
    let saving = false, loaded = false, wipeArmed = null, drawQueued = false;

    const isEditing = () => document.body.classList.contains("is-editing");
    const say = (text, isError) => {
      status.textContent = text;
      status.classList.toggle("is-error", Boolean(isError));
    };

    function chalk(ctx, c) {
      if (!patterns.has(ctx)) patterns.set(ctx, tiles.map((t) => ctx.createPattern(t, "repeat")));
      return patterns.get(ctx)[c] || patterns.get(ctx)[0];
    }

    /** One stroke, smoothed through the midpoints of its points. */
    function strokePath(ctx, { p }, style, width) {
      const k = ctx.canvas.width / SIZE;
      ctx.lineWidth = width * k;
      ctx.strokeStyle = style;
      ctx.beginPath();
      ctx.moveTo(p[0] * k, p[1] * k);
      if (p.length === 2) {
        ctx.lineTo(p[0] * k + 0.01, p[1] * k); // a dot
      } else {
        for (let i = 2; i < p.length - 2; i += 2) {
          ctx.quadraticCurveTo(p[i] * k, p[i + 1] * k, ((p[i] + p[i + 2]) / 2) * k, ((p[i + 1] + p[i + 3]) / 2) * k);
        }
        ctx.lineTo(p[p.length - 2] * k, p[p.length - 1] * k);
      }
      ctx.stroke();
    }

    function prepare(ctx) {
      ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.globalAlpha = 1;
    }

    function drawBase() {
      const ctx = base.getContext("2d");
      prepare(ctx);
      const n = saved.length;
      saved.forEach((d, i) => {
        ctx.globalAlpha = n > 1 ? OLDEST_ALPHA + (1 - OLDEST_ALPHA) * (i / (n - 1)) : 1;
        d.strokes.forEach((s) => strokePath(ctx, s, chalk(ctx, s.c), LINE_W));
      });
      ctx.globalAlpha = 1;
      ink.setAttribute("aria-label", `Blackboard with ${n} drawing${n === 1 ? "" : "s"}. Draw on it with a mouse, pen or finger.`);
    }

    function drawInk() {
      drawQueued = false;
      const ctx = ink.getContext("2d");
      prepare(ctx);
      const pick = picked && saved.find((d) => d.id === picked);
      if (pick) pick.strokes.forEach((s) => strokePath(ctx, s, PICKED, LINE_W + 4));
      [...mine, ...(current ? [current] : [])].forEach((s) => strokePath(ctx, s, chalk(ctx, s.c), LINE_W));
      empty.hidden = !loaded || saved.length > 0 || mine.length > 0 || Boolean(current);
    }

    const queueInk = () => {
      if (!drawQueued) {
        drawQueued = true;
        requestAnimationFrame(drawInk);
      }
    };

    function resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
      const px = Math.max(1, Math.round(board.clientWidth * dpr));
      for (const c of [base, ink]) {
        c.width = px;
        c.height = px;
      }
      drawBase();
      drawInk();
    }

    function updateTools() {
      const has = mine.length > 0;
      button("undo").disabled = !has || saving;
      button("clear").disabled = !has || saving;
      button("save").disabled = !has || saving;
      button("delete").disabled = !picked;
      tools.querySelectorAll("[data-chalk]").forEach((b) => b.setAttribute("aria-pressed", String(Number(b.dataset.chalk) === color)));
    }

    /* ---------- drawing ---------- */

    const toBoard = (e) => {
      const r = ink.getBoundingClientRect();
      const clamp = (v) => Math.max(0, Math.min(SIZE, Math.round(v)));
      return { x: clamp(((e.clientX - r.left) / r.width) * SIZE), y: clamp(((e.clientY - r.top) / r.height) * SIZE) };
    };

    function addPoint(e) {
      const { x, y } = toBoard(e);
      const p = current.p;
      if (Math.hypot(x - p[p.length - 2], y - p[p.length - 1]) < MIN_STEP) return;
      if (pointCount(mine) + p.length / 2 >= MAX_POINTS) return void say("That's as much as one drawing can hold. Save it, or undo a line.");
      p.push(x, y);
    }

    ink.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const { x, y } = toBoard(e);
      if (isEditing()) {
        const hit = [...saved].reverse().find((d) => touches(d, x, y));
        picked = hit ? hit.id : null;
        say(hit ? `Picked a drawing from ${new Date(hit.at).toLocaleString()}.` : "No drawing there. Click right on a line.");
        updateTools();
        return queueInk();
      }
      if (saving) return;
      if (pointCount(mine) >= MAX_POINTS) return say("That's as much as one drawing can hold. Save it, or undo a line.");
      try {
        ink.setPointerCapture(e.pointerId); // keep the line going if the pointer leaves the board
      } catch (err) {
        console.warn("Board: no pointer capture;", err.message);
      }
      current = { c: color, p: [x, y] };
      queueInk();
    });

    ink.addEventListener("pointermove", (e) => {
      if (!current) return;
      const events = typeof e.getCoalescedEvents === "function" ? e.getCoalescedEvents() : [];
      (events.length ? events : [e]).forEach(addPoint);
      queueInk();
    });

    function endStroke() {
      if (!current) return;
      mine = [...mine, current];
      current = null;
      if (status.classList.contains("is-error") || /^Saved/.test(status.textContent)) say("");
      updateTools();
      queueInk();
    }
    ink.addEventListener("pointerup", endStroke);
    ink.addEventListener("pointercancel", endStroke);
    ink.addEventListener("lostpointercapture", endStroke);

    /* ---------- tools ---------- */

    const chalks = tools.querySelector(".chalks");
    CHALK.forEach((c, i) => {
      const b = Site.el("button", { type: "button", class: "chalk", "data-chalk": i, "aria-label": `${c.name} chalk`, "aria-pressed": "false", style: { "--chalk": c.hex } });
      chalks.append(b);
    });

    async function send(method, body) {
      const res = await fetch(API, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const reply = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(reply.error || `HTTP ${res.status}`);
      return reply;
    }

    async function save() {
      if (!mine.length || saving) return;
      saving = true;
      updateTools();
      say("Saving…");
      try {
        const { doodle } = await send("POST", { strokes: mine });
        saved = [...saved, doodle].slice(-KEEP);
        mine = [];
        writeOwn([...readOwn(), { t: Date.now(), doodle }]);
        drawBase();
        say("Saved. It's on the board for the next person.");
      } catch (err) {
        console.warn("Board save failed:", err);
        say(`Couldn't save: ${err.message}`, true);
      } finally {
        saving = false;
        updateTools();
        queueInk();
      }
    }

    async function deletePicked() {
      if (!picked) return;
      try {
        await send("DELETE", { id: picked });
        const gone = picked;
        saved = saved.filter((d) => d.id !== gone);
        writeOwn(readOwn().filter((o) => o.doodle.id !== gone));
        picked = null;
        drawBase();
        say("Deleted.");
      } catch (err) {
        say(`Couldn't delete: ${err.message}`, true);
      }
      updateTools();
      queueInk();
    }

    async function wipe() {
      const b = button("wipe");
      if (!wipeArmed) {
        b.textContent = "sure? wipe everything";
        wipeArmed = setTimeout(() => { wipeArmed = null; b.textContent = "wipe board"; }, WIPE_CONFIRM_MS);
        return;
      }
      clearTimeout(wipeArmed);
      wipeArmed = null;
      b.textContent = "wipe board";
      try {
        await send("DELETE", { all: true });
        saved = [];
        writeOwn([]);
        picked = null;
        drawBase();
        say("Board wiped.");
      } catch (err) {
        say(`Couldn't wipe: ${err.message}`, true);
      }
      updateTools();
      queueInk();
    }

    tools.addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b || b.disabled) return;
      if (b.dataset.chalk !== undefined) {
        color = Number(b.dataset.chalk);
        return updateTools();
      }
      const action = b.dataset.board;
      if (action === "undo") mine = mine.slice(0, -1);
      else if (action === "clear") mine = [];
      else if (action === "save") return void save();
      else if (action === "delete") return void deletePicked();
      else if (action === "wipe") return void wipe();
      updateTools();
      queueInk();
    });

    // Leaving Edit mode drops the owner's pick.
    new MutationObserver(() => {
      if (!isEditing() && picked) {
        picked = null;
        updateTools();
        queueInk();
      }
    }).observe(document.body, { attributes: true, attributeFilter: ["class"] });

    /* ---------- loading ---------- */

    /*
     * Drawings this tab saved in the last minute. Everyone gets the board through a
     * shared copy that can lag by ~20 s, so a reload right after saving adds these
     * back in until the shared copy has them.
     */
    function readOwn() {
      try {
        const list = JSON.parse(sessionStorage.getItem(OWN_KEY) || "[]");
        return Array.isArray(list) ? list.filter((o) => o && o.doodle && Date.now() - o.t < REMEMBER_OWN_MS) : [];
      } catch {
        return [];
      }
    }
    function writeOwn(list) {
      try {
        sessionStorage.setItem(OWN_KEY, JSON.stringify(list.slice(-KEEP)));
      } catch {
        /* storage blocked: the shared copy catches up within seconds anyway */
      }
    }
    function withOwn(doodles) {
      const ids = new Set(doodles.map((d) => d.id));
      const missing = readOwn().map((o) => o.doodle).filter((d) => !ids.has(d.id));
      return [...doodles, ...missing].sort((a, b) => String(a.at).localeCompare(String(b.at))).slice(-KEEP);
    }

    async function load() {
      if (location.protocol === "file:") return;
      try {
        const res = await fetch(API, { signal: AbortSignal.timeout(LOAD_TIMEOUT_MS) });
        const reply = await res.json();
        if (!res.ok) throw new Error(reply.error || `HTTP ${res.status}`);
        saved = withOwn(Array.isArray(reply.doodles) ? reply.doodles : []);
        drawBase();
      } catch (err) {
        console.warn("Couldn't load the board:", err);
        say("Couldn't load the drawings. You can still draw and save.", true);
      } finally {
        loaded = true;
        queueInk();
      }
    }

    new ResizeObserver(resize).observe(board);
    resize();
    updateTools();
    load();
  };
})();
