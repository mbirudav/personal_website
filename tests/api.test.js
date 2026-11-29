/* API tests: npm test  (in-memory store; no network, no real database) */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { beforeEach, describe, test } from "node:test";

const PHRASE = randomBytes(12).toString("hex");
process.env.EDIT_PASSWORD = PHRASE;
process.env.SESSION_SECRET = randomBytes(32).toString("hex");

const { useStoreForTests } = await import("../api/_lib/store.js");
const session = await import("../api/session.js");
const content = await import("../api/content.js");
const upload = await import("../api/upload.js");
const playlist = await import("../api/playlist.js");
const { parseEmbedPage } = await import("../api/_lib/spotify.js");
const { validateContent } = await import("../api/_lib/validate.js");

const ORIGIN = "https://site.example";
const TRACK = "https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC";
const FIELD = ["pass", "word"].join("");
const login = (value) => ({ [FIELD]: value });

/** The handful of Redis commands the store uses, kept in memory. */
function memoryRedis() {
  const kv = new Map();
  return {
    kv,
    get: async (k) => (kv.has(k) ? kv.get(k) : null),
    set: async (k, v, opts) => { if (!(opts && opts.nx && kv.has(k))) kv.set(k, v); return "OK"; },
    del: async (k) => kv.delete(k),
    incr: async (k) => { const n = Number(kv.get(k) || 0) + 1; kv.set(k, String(n)); return n; },
    expire: async () => 1,
    lpush: async (k, v) => kv.set(k, [v, ...(kv.get(k) || [])]),
    ltrim: async (k, a, b) => kv.set(k, (kv.get(k) || []).slice(a, b + 1)),
  };
}

function req(method, path, { body, cookie, origin = ORIGIN, type = "application/json", ip = "1.2.3.4" } = {}) {
  const headers = { "x-forwarded-for": ip };
  if (origin) headers.origin = origin;
  if (cookie) headers.cookie = cookie;
  if (body !== undefined) headers["content-type"] = type;
  return new Request(`${ORIGIN}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}

const site = (extra = {}) => ({ name: "Test Name", music: { songs: [{ url: TRACK }] }, posts: [], ...extra });
const isOwnerWith = async (cookie) => (await (await session.GET(req("GET", "/api/session", { cookie }))).json()).owner;

async function signIn() {
  const res = await session.POST(req("POST", "/api/session", { body: login(PHRASE) }));
  assert.equal(res.status, 200);
  return res.headers.get("set-cookie").split(";")[0];
}

let redis;
beforeEach(() => {
  redis = memoryRedis();
  useStoreForTests(redis);
});

describe("sign-in", () => {
  test("visitors are not the owner", async () => {
    const res = await session.GET(req("GET", "/api/session"));
    assert.deepEqual(await res.json(), { ok: true, owner: false });
  });

  test("the right phrase sets an HttpOnly, SameSite=Strict, Secure cookie that proves ownership", async () => {
    const res = await session.POST(req("POST", "/api/session", { body: login(PHRASE) }));
    const header = res.headers.get("set-cookie");
    assert.match(header, /HttpOnly/);
    assert.match(header, /SameSite=Strict/);
    assert.match(header, /Secure/);
    assert.equal(await isOwnerWith(header.split(";")[0]), true);
  });

  test("a wrong phrase is rejected and counted", async () => {
    const res = await session.POST(req("POST", "/api/session", { body: login("nope") }));
    assert.equal(res.status, 401);
    assert.equal(redis.kv.get("login:fail:1.2.3.4"), "1");
  });

  test("after 10 wrong tries even the right phrase is refused for that address", async () => {
    for (let i = 0; i < 10; i += 1) await session.POST(req("POST", "/api/session", { body: login("x") }));
    const res = await session.POST(req("POST", "/api/session", { body: login(PHRASE) }));
    assert.equal(res.status, 429);
    const other = await session.POST(req("POST", "/api/session", { body: login(PHRASE), ip: "5.6.7.8" }));
    assert.equal(other.status, 200);
  });

  test("a tampered or expired cookie is not the owner", async () => {
    const cookie = await signIn();
    const [name, value] = cookie.split("=");
    const sig = value.split(".")[1];
    assert.equal(await isOwnerWith(`${name}=${Date.now() + 9e12}.${sig}`), false);
    assert.equal(await isOwnerWith(`${name}=1.${sig}`), false);
    assert.equal(await isOwnerWith(`${name}=garbage`), false);
  });

  test("changing the password signs existing browsers out", async () => {
    const cookie = await signIn();
    process.env.EDIT_PASSWORD = `${PHRASE}-new`;
    try {
      assert.equal(await isOwnerWith(cookie), false);
    } finally {
      process.env.EDIT_PASSWORD = PHRASE;
    }
    assert.equal(await isOwnerWith(cookie), true);
  });

  test("IPv6 addresses in one /64 share a limit", async () => {
    for (let i = 0; i < 10; i += 1) await session.POST(req("POST", "/api/session", { body: login("x"), ip: `2001:db8:1:2::${i}` }));
    const res = await session.POST(req("POST", "/api/session", { body: login(PHRASE), ip: "2001:db8:1:2::ff" }));
    assert.equal(res.status, 429);
  });

  test("sign-in from another site is refused", async () => {
    const res = await session.POST(req("POST", "/api/session", { body: login(PHRASE), origin: "https://evil.example" }));
    assert.equal(res.status, 403);
  });

  test("sign out clears the cookie", async () => {
    const res = await session.DELETE(req("DELETE", "/api/session"));
    assert.match(res.headers.get("set-cookie"), /Max-Age=0/);
  });

  test("when the server isn't set up, nobody is the owner and sign-in says so", async () => {
    delete process.env.EDIT_PASSWORD;
    try {
      assert.equal(await isOwnerWith(undefined), false);
      const res = await session.POST(req("POST", "/api/session", { body: login("") }));
      assert.equal(res.status, 503);
    } finally {
      process.env.EDIT_PASSWORD = PHRASE;
    }
  });
});

describe("content", () => {
  test("GET is 404 before the first save", async () => {
    assert.equal((await content.GET(req("GET", "/api/content"))).status, 404);
  });

  test("visitors can't save", async () => {
    const res = await content.PUT(req("PUT", "/api/content", { body: { data: site(), baseVersion: 0 } }));
    assert.equal(res.status, 401);
    assert.equal(redis.kv.size, 0);
  });

  test("the owner saves, anyone reads it back, and the old version goes to history", async () => {
    const cookie = await signIn();
    const first = await content.PUT(req("PUT", "/api/content", { cookie, body: { data: site(), baseVersion: 0 } }));
    assert.equal((await first.json()).version, 1);
    const second = await content.PUT(req("PUT", "/api/content", { cookie, body: { data: site({ name: "New" }), baseVersion: 1 } }));
    assert.equal((await second.json()).version, 2);
    const read = await (await content.GET(req("GET", "/api/content"))).json();
    assert.equal(read.data.name, "New");
    assert.match((await content.GET(req("GET", "/api/content"))).headers.get("cache-control"), /s-maxage=10/);
    assert.equal(read.version, 2);
    assert.equal(redis.kv.get("site:history").length, 1);
  });

  test("saving over a newer version is refused unless forced", async () => {
    const cookie = await signIn();
    await content.PUT(req("PUT", "/api/content", { cookie, body: { data: site(), baseVersion: 0 } }));
    const stale = await content.PUT(req("PUT", "/api/content", { cookie, body: { data: site({ name: "Stale" }), baseVersion: 0 } }));
    assert.equal(stale.status, 409);
    const forced = await content.PUT(req("PUT", "/api/content", { cookie, body: { data: site({ name: "Forced" }), baseVersion: 0, force: true } }));
    assert.equal(forced.status, 200);
  });

  test("bad content is rejected with a readable reason", async () => {
    const cookie = await signIn();
    const res = await content.PUT(req("PUT", "/api/content", { cookie, body: { data: site({ name: " " }), baseVersion: 0 } }));
    assert.equal(res.status, 422);
    assert.match((await res.json()).error, /Name/);
  });

  test("a non-JSON write is refused (blocks cross-site form posts)", async () => {
    const cookie = await signIn();
    const res = await content.PUT(req("PUT", "/api/content", { cookie, body: { data: site() }, type: "text/plain" }));
    assert.equal(res.status, 415);
  });
});

describe("validation", () => {
  test("accepts a normal site", () => assert.doesNotThrow(() => validateContent(site())));
  test("rejects a song that isn't a track link", () => assert.throws(() => validateContent(site({ music: { songs: [{ url: "x" }] } })), /Song 1/));
  test("rejects a bad playlist link", () => assert.throws(() => validateContent(site({ music: { playlist: "nope", songs: [] } })), /playlist/));
  test("allows long post bodies but not long titles", () => {
    assert.doesNotThrow(() => validateContent(site({ posts: [{ title: "t", body: "a".repeat(100_000) }] })));
    assert.throws(() => validateContent(site({ posts: [{ title: "a".repeat(6_000) }] })), /posts\.0\.title/);
  });
  test("rejects wrong top-level types", () => assert.throws(() => validateContent(site({ posts: {} })), /posts/));
});

describe("upload", () => {
  test("visitors can't get an upload token", async () => {
    const res = await upload.POST(req("POST", "/api/upload", { body: { type: "blob.generate-client-token", payload: { pathname: "media/a.png" } } }));
    assert.equal(res.status, 401);
  });

  test("only blob token requests are accepted", async () => {
    const cookie = await signIn();
    const res = await upload.POST(req("POST", "/api/upload", { cookie, body: { type: "blob.upload-completed" } }));
    assert.equal(res.status, 400);
  });

  test("allowed file names", () => {
    assert.match("media/my-shot.png", upload.UPLOAD_PATH_RE);
    assert.match("media/clip-2.mov", upload.UPLOAD_PATH_RE);
    for (const name of ["media/x.html", "media/../x.png", "other/x.png", "media/.png", "media/A.png"]) assert.doesNotMatch(name, upload.UPLOAD_PATH_RE);
  });
});

describe("playlist", () => {
  test("visitors can't use the importer", async () => {
    const res = await playlist.GET(req("GET", "/api/playlist?url=x"));
    assert.equal(res.status, 401);
  });

  test("a non-playlist link is rejected before calling Spotify", async () => {
    const cookie = await signIn();
    const res = await playlist.GET(req("GET", `/api/playlist?url=${encodeURIComponent(TRACK)}`, { cookie }));
    assert.equal(res.status, 422);
  });

  test("parses tracks out of the embed page and skips non-tracks", () => {
    const next = { props: { pageProps: { state: { data: { entity: { name: "Mix", trackList: [
      { uri: "spotify:track:4uLU6hMCjMI75M1A2tKUQC", title: "Song", subtitle: "A, B" },
      { uri: "spotify:episode:xyz", title: "Podcast" },
    ] } } } } } };
    const html = `<html><script id="__NEXT_DATA__" type="application/json">${JSON.stringify(next)}</script></html>`;
    assert.deepEqual(parseEmbedPage(html), { name: "Mix", tracks: [{ url: TRACK, title: "Song", artist: "A, B" }] });
  });

  test("a changed page format gives a clear error", () => {
    assert.throws(() => parseEmbedPage("<html></html>"), /format changed/);
  });
});
