/**
 * Owner sign-in. One password (env EDIT_PASSWORD); a signed, HttpOnly cookie proves
 * you typed it. Env SESSION_SECRET signs the cookie. Changing either signs everyone out.
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { HttpError } from "./http.js";

export const COOKIE = "site_owner";
export const SESSION_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const MIN_SECRET_CHARS = 32;

function serverKeys() {
  const pw = process.env.EDIT_PASSWORD || "";
  const signingKey = process.env.SESSION_SECRET || "";
  if (!pw || signingKey.length < MIN_SECRET_CHARS) {
    throw new HttpError(503, "Editing isn't set up: EDIT_PASSWORD and SESSION_SECRET must be set on the server.");
  }
  return { pw, signingKey };
}

const sha256 = (s) => createHash("sha256").update(String(s)).digest();
/** The cookie key mixes in the password, so changing the password signs every browser out. */
const sign = ({ pw, signingKey }, expires) =>
  createHmac("sha256", createHmac("sha256", signingKey).update(pw).digest()).update(`owner.${expires}`).digest("base64url");

/** Constant-time password check. */
export function passwordMatches(candidate) {
  return timingSafeEqual(sha256(candidate), sha256(serverKeys().pw));
}

export function sessionCookie(request, now = Date.now()) {
  const expires = now + SESSION_DAYS * DAY_MS;
  return cookieHeader(request, `${expires}.${sign(serverKeys(), expires)}`, SESSION_DAYS * 24 * 60 * 60);
}

export const clearCookie = (request) => cookieHeader(request, "", 0);

function cookieHeader(request, value, maxAge) {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`;
}

function readCookie(request) {
  const header = request.headers.get("cookie") || "";
  for (const part of header.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === COOKIE) return v.join("=");
  }
  return "";
}

export function isOwner(request, now = Date.now()) {
  const [expires, sig] = readCookie(request).split(".");
  if (!expires || !sig || !(Number(expires) > now)) return false;
  const expected = Buffer.from(sign(serverKeys(), expires));
  const given = Buffer.from(sig);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export function requireOwner(request) {
  if (!isOwner(request)) throw new HttpError(401, "You're signed out. Sign in again to edit.");
}
