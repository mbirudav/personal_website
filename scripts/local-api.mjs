/*
 * Test-only local server: the static site plus the /api functions, with an
 * in-memory database (forgotten on exit). Uploads fail (no Blob store).
 *
 *   EDIT_PASSWORD=… node scripts/local-api.mjs   -> http://127.0.0.1:8200
 *
 * For real local work against the live database, use `vercel dev`.
 */
import { randomBytes } from "node:crypto";
import { createReadStream, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const PORT = Number(process.env.PORT || 8200);
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".json": "application/json" };
const API = new Set(["content", "session", "upload", "playlist", "board"]);

if (!process.env.EDIT_PASSWORD) throw new Error("Set EDIT_PASSWORD");
process.env.SESSION_SECRET ||= randomBytes(32).toString("hex");

const { useStoreForTests } = await import("../api/_lib/store.js");
const kv = new Map();
useStoreForTests({
  get: async (k) => (kv.has(k) ? kv.get(k) : null),
  set: async (k, v, opts) => { if (!(opts && opts.nx && kv.has(k))) kv.set(k, v); return "OK"; },
  del: async (k) => kv.delete(k),
  incr: async (k) => { const n = Number(kv.get(k) || 0) + 1; kv.set(k, String(n)); return n; },
  expire: async () => 1,
  lpush: async (k, v) => kv.set(k, [v, ...(kv.get(k) || [])]),
  ltrim: async (k, a, b) => kv.set(k, (kv.get(k) || []).slice(a, b + 1)),
  lrange: async (k, a, b) => (kv.get(k) || []).slice(a, b === -1 ? undefined : b + 1),
  lrem: async (k, n, v) => { const list = kv.get(k) || []; const i = list.indexOf(v); if (i >= 0) kv.set(k, list.filter((_, j) => j !== i)); return i >= 0 ? 1 : 0; },
});

async function api(name, req, res) {
  const mod = await import(`../api/${name}.js`);
  const handler = mod[req.method];
  if (!handler) return void res.writeHead(405).end();
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const request = new Request(`http://${req.headers.host || `127.0.0.1:${PORT}`}${req.url}`, {
    method: req.method,
    headers: req.headers,
    body: ["GET", "HEAD"].includes(req.method) ? undefined : Buffer.concat(chunks),
  });
  const response = await handler(request);
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(Buffer.from(await response.arrayBuffer()));
}

createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
  const name = path.match(/^\/api\/([a-z]+)$/)?.[1];
  if (name && API.has(name)) return void api(name, req, res).catch((e) => { console.error(e); res.writeHead(500).end(); });
  const file = normalize(join(ROOT, path === "/" ? "index.html" : path));
  if (!file.startsWith(ROOT) || path.includes("/.") || path.startsWith("/api/")) return void res.writeHead(404).end();
  try {
    if (!statSync(file).isFile()) throw new Error("not a file");
  } catch {
    return void res.writeHead(404).end();
  }
  res.writeHead(200, { "Content-Type": TYPES[extname(file)] || "application/octet-stream", "Cache-Control": "no-store" });
  createReadStream(file).pipe(res);
}).listen(PORT, "127.0.0.1", () => console.log(`Test server on http://127.0.0.1:${PORT}`));
