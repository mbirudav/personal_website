/*
 * board.js — the blackboard on the right. Visitors draw on it in chalk and save;
 * the drawing goes to /api/board and everyone after them sees it. Older drawings
 * fade a little so the newest read on top.
 *
 * The signed-in owner, in Edit mode, clicks a drawing to pick it and can delete
 * it, or wipe the whole board.
 *
 * Boards differ in shape from screen to screen (it fills the right side of the
 * page). Points are stored as fractions of the board (0..SIZE across and down)
 * with `a`, the board's width ÷ height where it was drawn. placeDrawing() uses
 * that to redraw each drawing in its own shape, at the same relative spot, and
 * never off the edge. Two canvases: `base` holds the saved drawings, `ink` the
 * one being drawn now and the owner's pick.
 */
(function () {
  "use strict";
  const Site = window.Site;

  const API = "/api/board";
  const SIZE = 1000;
  const MAX_POINTS = 2000;        // per drawing; the server checks the same limit
  const KEEP = 60;                // drawings the server keeps
  const MIN_STEP_PX = 2.5;        // screen pixels between recorded points
  const LINE_W = 7;               // chalk width, in thousandths of the board's size (√(width × height))
  const OLDEST_ALPHA = 0.35;      // the oldest drawing on the board; the newest is fully bright
  const PICK_PX = 10;             // how near a click must land to pick a drawing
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

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  /**
   * Where a saved drawing lands on a board w × h pixels: stroke points in pixels.
   * The drawing keeps its shape and its share of the board's area, and its centre
   * keeps the same relative spot. It's shrunk or nudged if it would cross an edge.
   */
  function placeDrawing(d, w, h) {
    const a = Number(d.a) > 0 ? Number(d.a) : 1; // width ÷ height of the board it was drawn on
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    d.strokes.forEach(({ p }) => {
      for (let i = 0; i < p.length; i += 2) {
        minX = Math.min(minX, p[i]); maxX = Math.max(maxX, p[i]);
        minY = Math.min(minY, p[i + 1]); maxY = Math.max(maxY, p[i + 1]);
      }
    });
    const size = Math.sqrt(w * h);
    // Pixels per stored unit. On the board it was drawn on, these equal w/SIZE and h/SIZE.
    const kx = (Math.sqrt(a) * size) / SIZE;
    const ky = size / Math.sqrt(a) / SIZE;
    const halfW = ((maxX - minX) / 2) * kx, halfH = ((maxY - minY) / 2) * ky;
    const fit = Math.min(1, halfW ? w / 2 / halfW : 1, halfH ? h / 2 / halfH : 1);
    const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
    const x0 = clamp((cx / SIZE) * w, halfW * fit, w - halfW * fit);
    const y0 = clamp((cy / SIZE) * h, halfH * fit, h - halfH * fit);
    return d.strokes.map(({ c, p }) => {
      const px = new Float32Array(p.length);
      for (let i = 0; i < p.length; i += 2) {
        px[i] = x0 + (p[i] - cx) * kx * fit;
        px[i + 1] = y0 + (p[i + 1] - cy) * ky * fit;
      }
      return { c, p: px };
    });
  }

  /** Strokes drawn on this board, from stored units to pixels. */
  const toPixels = (strokes, w, h) =>
    strokes.map(({ c, p }) => ({ c, p: Float32Array.from(p, (v, i) => (v / SIZE) * (i % 2 ? h : w)) }));

  function touches(strokes, x, y) {
    return strokes.some(({ p }) => {
      if (p.length === 2) return Math.hypot(x - p[0], y - p[1]) <= PICK_PX;
      for (let i = 2; i < p.length; i += 2) {
        if (segmentDistance(x, y, p[i - 2], p[i - 1], p[i], p[i + 1]) <= PICK_PX) return true;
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
    let w = 1, h = 1, dpr = 1;   // board size in CSS pixels, and the canvas pixel ratio
    let placed = [];             // saved drawings as placed on this board: {id, at, strokes in pixels}
    let lastPx = null;           // last recorded point of the current stroke, in pixels

    const isEditing = () => document.body.classList.contains("is-editing");
    const say = (text, isError) => {
      status.textContent = text;
      status.classList.toggle("is-error", Boolean(isError));
    };

    function chalk(ctx, c) {
      if (!patterns.has(ctx)) patterns.set(ctx, tiles.map((t) => ctx.createPattern(t, "repeat")));
      return patterns.get(ctx)[c] || patterns.get(ctx)[0];
    }

    /** One stroke (points in CSS pixels), smoothed through the midpoints of its points. */
    function strokePath(ctx, { p }, style, extra = 0) {
      const k = dpr;
      ctx.lineWidth = ((LINE_W * Math.sqrt(w * h)) / SIZE + extra) * k;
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
      placed = saved.map((d) => ({ id: d.id, at: d.at, strokes: placeDrawing(d, w, h) }));
      const n = placed.length;
      placed.forEach((d, i) => {
        ctx.globalAlpha = n > 1 ? OLDEST_ALPHA + (1 - OLDEST_ALPHA) * (i / (n - 1)) : 1;
        d.strokes.forEach((s) => strokePath(ctx, s, chalk(ctx, s.c)));
      });
      ctx.globalAlpha = 1;
      ink.setAttribute("aria-label", `Blackboard with ${n} drawing${n === 1 ? "" : "s"}. Draw on it with a mouse, pen or finger.`);
    }

    function drawInk() {
      drawQueued = false;
      const ctx = ink.getContext("2d");
      prepare(ctx);
      const pick = picked && placed.find((d) => d.id === picked);
      if (pick) pick.strokes.forEach((s) => strokePath(ctx, s, PICKED, 4));
      toPixels([...mine, ...(current ? [current] : [])], w, h).forEach((s) => strokePath(ctx, s, chalk(ctx, s.c)));
      empty.hidden = !loaded || saved.length > 0 || mine.length > 0 || Boolean(current);
    }

    const queueInk = () => {
      if (!drawQueued) {
        drawQueued = true;
        requestAnimationFrame(drawInk);
      }
    };

    function resize() {
      dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
      w = Math.max(1, ink.clientWidth);
      h = Math.max(1, ink.clientHeight);
      for (const c of [base, ink]) {
        c.width = Math.round(w * dpr);
        c.height = Math.round(h * dpr);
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

    /** Pointer position on the board: in pixels, and in stored units (0..SIZE each way). */
    const toBoard = (e) => {
      const r = ink.getBoundingClientRect();
      const px = clamp(e.clientX - r.left, 0, r.width), py = clamp(e.clientY - r.top, 0, r.height);
      return { px, py, x: Math.round((px / r.width) * SIZE), y: Math.round((py / r.height) * SIZE) };
    };

    function addPoint(e) {
      const pt = toBoard(e);
      if (Math.hypot(pt.px - lastPx.x, pt.py - lastPx.y) < MIN_STEP_PX) return;
      if (pointCount(mine) + current.p.length / 2 >= MAX_POINTS) return void say("That's as much as one drawing can hold. Save it, or undo a line.");
      current.p.push(pt.x, pt.y);
      lastPx = { x: pt.px, y: pt.py };
    }

    ink.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const pt = toBoard(e);
      if (isEditing()) {
        const hit = [...placed].reverse().find((d) => touches(d.strokes, pt.px, pt.py));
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
      current = { c: color, p: [pt.x, pt.y] };
      lastPx = { x: pt.px, y: pt.py };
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
        const a = clamp(Math.round((w / h) * 1000) / 1000, 0.2, 5);
        const { doodle } = await send("POST", { a, strokes: mine });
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
