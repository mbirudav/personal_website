/**
 * The blackboard: drawings visitors leave on the site. Each save is one drawing;
 * the newest KEEP stay on the board and older ones drop off.
 *
 *   board:doodles             -> JSON drawings, newest first
 *   board:ip:<address>        -> saves from one address this hour (rate limit)
 *   board:ipday:<date>:<addr> -> saves from one address today (rate limit)
 *   board:day:<date>          -> saves from everyone today (rate limit)
 *
 * Points are stored as fractions of the board, 0..SIZE across and 0..SIZE down,
 * with `a`, the board's width ÷ height where it was drawn. Boards differ in shape
 * from screen to screen; with `a` the page can redraw each drawing in the same
 * shape, at the same relative spot (see placeDrawing in js/board.js).
 */
import { randomBytes } from "node:crypto";
import { HttpError } from "./http.js";
import { database } from "./store.js";

export const BOARD = Object.freeze({
  SIZE: 1000,
  COLORS: 4,          // chalk colours the page offers, by index
  MAX_STROKES: 200,
  MAX_POINTS: 2000,   // per drawing, all strokes together (about 15 KB)
  MIN_POINTS: 2,
  MIN_ASPECT: 0.2,    // board width ÷ height: a tall phone strip …
  MAX_ASPECT: 5,      // … to a very wide board
  KEEP: 60,           // drawings on the board; keeps the whole board under about 1 MB
  PER_IP_PER_HOUR: 8,
  PER_IP_PER_DAY: 12,
  PER_DAY: 500,       // all visitors together
});

const LIST_KEY = "board:doodles";
const HOUR_S = 60 * 60;
const TWO_DAYS_S = 2 * 24 * HOUR_S;

const bad = (message) => new HttpError(422, message);
const isCoord = (n) => Number.isInteger(n) && n >= 0 && n <= BOARD.SIZE;

/** The board's shape (width ÷ height) a drawing was made on; 1 (square) when not given. */
function cleanAspect(a) {
  if (a === undefined) return 1;
  if (typeof a !== "number" || !Number.isFinite(a) || a < BOARD.MIN_ASPECT || a > BOARD.MAX_ASPECT) {
    throw bad("The board size didn't come through. Reload the page and try again.");
  }
  return Math.round(a * 1000) / 1000;
}

/** A clean copy of the drawing in `body` ({a, strokes}), or a 422 saying what's wrong. Unknown fields are dropped. */
export function cleanDrawing(body) {
  return { a: cleanAspect(body && body.a), strokes: cleanStrokes(body) };
}

function cleanStrokes(body) {
  const strokes = body && body.strokes;
  if (!Array.isArray(strokes) || strokes.length === 0) throw bad("Draw something first.");
  if (strokes.length > BOARD.MAX_STROKES) throw bad(`That's more than ${BOARD.MAX_STROKES} lines. Undo a few.`);
  let points = 0;
  const clean = strokes.map((s, i) => {
    const c = s && s.c;
    const p = s && s.p;
    if (!Number.isInteger(c) || c < 0 || c >= BOARD.COLORS) throw bad(`Line ${i + 1} has an unknown colour.`);
    if (!Array.isArray(p) || p.length < 2 || p.length % 2 !== 0) throw bad(`Line ${i + 1} has no points.`);
    if (!p.every(isCoord)) throw bad(`Line ${i + 1} goes off the board.`);
    points += p.length / 2;
    return { c, p: p.slice() };
  });
  if (points > BOARD.MAX_POINTS) throw bad("That drawing is too detailed to save. Undo a few lines.");
  if (points < BOARD.MIN_POINTS) throw bad("Draw something first.");
  return clean;
}

/** A stored drawing, or null if the entry can't be read (one bad entry mustn't break the board). */
function parse(raw) {
  try {
    const d = typeof raw === "string" ? JSON.parse(raw) : raw;
    return d && typeof d.id === "string" && Array.isArray(d.strokes) ? d : null;
  } catch {
    return null;
  }
}

/** Drawings on the board, oldest first (the order they're drawn in). */
export async function readBoard() {
  const raw = await database().lrange(LIST_KEY, 0, BOARD.KEEP - 1);
  return (raw || []).map(parse).filter(Boolean).reverse();
}

/**
 * Add one to a counter that expires `ttl` seconds after it was created.
 * The key is created with its expiry in one step, so a crash can't leave a counter that never resets.
 */
async function countInWindow(key, ttl) {
  const db = database();
  await db.set(key, 0, { nx: true, ex: ttl });
  return db.incr(key);
}

/** Throws 429 when this address, or everyone together, has saved too often. */
export async function countSave(ip, now = new Date()) {
  const day = now.toISOString().slice(0, 10);
  if ((await countInWindow(`board:ip:${ip}`, HOUR_S)) > BOARD.PER_IP_PER_HOUR) {
    throw new HttpError(429, "You've drawn a lot this hour. Come back later to add more.");
  }
  if ((await countInWindow(`board:ipday:${day}:${ip}`, TWO_DAYS_S)) > BOARD.PER_IP_PER_DAY) {
    throw new HttpError(429, "You've drawn a lot today. Come back tomorrow to add more.");
  }
  if ((await countInWindow(`board:day:${day}`, TWO_DAYS_S)) > BOARD.PER_DAY) {
    throw new HttpError(429, "The board is full for today. Try again tomorrow.");
  }
}

export async function addDrawing({ a, strokes }, now = new Date()) {
  const drawing = { id: randomBytes(8).toString("base64url"), at: now.toISOString(), a, strokes };
  const db = database();
  await db.lpush(LIST_KEY, JSON.stringify(drawing));
  await db.ltrim(LIST_KEY, 0, BOARD.KEEP - 1);
  return drawing;
}

/** Remove one drawing by id. Returns false when it wasn't on the board. */
export async function removeDrawing(id) {
  const db = database();
  const raw = (await db.lrange(LIST_KEY, 0, -1)) || [];
  const hit = raw.find((r) => parse(r)?.id === id);
  if (hit === undefined) return false;
  await db.lrem(LIST_KEY, 1, typeof hit === "string" ? hit : JSON.stringify(hit));
  return true;
}

export async function wipeBoard() {
  await database().del(LIST_KEY);
}
