/**
 * Where the site's content lives: one JSON document in Redis (Upstash, connected
 * to the Vercel project), plus the last 30 saved versions.
 *
 *   site:content  -> {"version": n, "savedAt": iso, "data": {...}}
 *   site:history  -> earlier copies of site:content, newest first
 */
import { Redis } from "@upstash/redis";
import { HttpError } from "./http.js";

const CONTENT_KEY = "site:content";
const HISTORY_KEY = "site:history";
const KEEP_HISTORY = 30;
const LOGIN_WINDOW_S = 15 * 60;

let override = null;
let client = null;

/** Tests swap in a fake with the same few Redis methods. */
export function useStoreForTests(fake) {
  override = fake;
}

function db() {
  if (override) return override;
  if (client) return client;
  const env = process.env;
  const url = env.KV_REST_API_URL || env.UPSTASH_REDIS_REST_URL;
  const auth = env.KV_REST_API_TOKEN || env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !auth) throw new HttpError(503, "The database isn't connected to this deployment.");
  client = new Redis({ url, token: auth, automaticDeserialization: false });
  return client;
}

/** The Redis client, for other stores that share the database (the blackboard). */
export const database = () => db();

const parse = (raw) => (raw == null ? null : typeof raw === "string" ? JSON.parse(raw) : raw);

/** {version, savedAt, data}, or null when nothing has been saved yet. */
export async function readContent() {
  return parse(await db().get(CONTENT_KEY));
}

/**
 * Save `data` if the stored version is still `baseVersion` (or `force`).
 * Returns the new record; throws 409 when it changed elsewhere.
 */
export async function writeContent(data, { baseVersion, force = false, now = new Date() } = {}) {
  const store = db();
  const currentRaw = await store.get(CONTENT_KEY);
  const current = parse(currentRaw);
  const currentVersion = current ? current.version : 0;
  if (!force && baseVersion !== currentVersion) {
    throw new HttpError(409, "The site was changed somewhere else (another tab or device) since you opened it.");
  }
  const record = { version: currentVersion + 1, savedAt: now.toISOString(), data };
  if (current) {
    await store.lpush(HISTORY_KEY, typeof currentRaw === "string" ? currentRaw : JSON.stringify(current));
    await store.ltrim(HISTORY_KEY, 0, KEEP_HISTORY - 1);
  }
  await store.set(CONTENT_KEY, JSON.stringify(record));
  return record;
}

/** Count a sign-in attempt for this address; returns the count in the current 15-minute window. */
export async function countFailedLogin(ip) {
  const key = `login:fail:${ip}`;
  const n = await db().incr(key);
  await db().expire(key, LOGIN_WINDOW_S, "NX"); // only starts the window; never left without one
  return n;
}

export async function clearFailedLogins(ip) {
  await db().del(`login:fail:${ip}`);
}
