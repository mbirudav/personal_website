/* Blackboard API tests: npm test  (in-memory store; no network, no real database) */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { beforeEach, describe, test } from "node:test";

const PHRASE = randomBytes(12).toString("hex");
process.env.EDIT_PASSWORD = PHRASE;
process.env.SESSION_SECRET = randomBytes(32).toString("hex");

const { useStoreForTests } = await import("../api/_lib/store.js");
const { BOARD } = await import("../api/_lib/board.js");
const board = await import("../api/board.js");
const { clientIp } = await import("../api/_lib/http.js");
const session = await import("../api/session.js");

const ORIGIN = "https://site.example";
const FIELD = ["pass", "word"].join("");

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
    lrange: async (k, a, b) => (kv.get(k) || []).slice(a, b === -1 ? undefined : b + 1),
    lrem: async (k, n, v) => {
      const list = kv.get(k) || [];
      const i = list.indexOf(v);
      if (i >= 0) kv.set(k, list.filter((_, j) => j !== i));
      return i >= 0 ? 1 : 0;
    },
  };
}

function req(method, body, { ip = "1.2.3.4", origin = ORIGIN, cookie } = {}) {
  const headers = { "x-forwarded-for": ip };
  if (origin) headers.origin = origin;
  if (cookie) headers.cookie = cookie;
  if (body !== undefined) headers["content-type"] = "application/json";
  return new Request(`${ORIGIN}/api/board`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}

const line = (c = 0) => ({ c, p: [10, 10, 200, 220, 400, 300] });
const post = (body, opts) => board.POST(req("POST", body, opts));
const getDoodles = async () => (await (await board.GET(req("GET"))).json()).doodles;

async function ownerCookie() {
  const res = await session.POST(req("POST", { [FIELD]: PHRASE }));
  assert.equal(res.status, 200);
  return res.headers.get("set-cookie").split(";")[0];
}

let redis;
beforeEach(() => {
  redis = memoryRedis();
  useStoreForTests(redis);
});

describe("drawing on the board", () => {
  test("a saved drawing is on the board for the next visitor", async () => {
    const res = await post({ strokes: [line(0), line(2)] });
    assert.equal(res.status, 200);
    const { doodle } = await res.json();
    assert.match(doodle.id, /^[A-Za-z0-9_-]{8,}$/);
    const doodles = await getDoodles();
    assert.equal(doodles.length, 1);
    assert.deepEqual(doodles[0].strokes, [line(0), line(2)]);
  });

  test("a drawing keeps the shape of the board it was drawn on", async () => {
    await post({ a: 0.61234, strokes: [line()] });
    await post({ strokes: [line()] });
    assert.deepEqual((await getDoodles()).map((d) => d.a), [0.612, 1]);
  });

  for (const a of [0, -1, 0.1, 6, "0.6", null, Infinity]) {
    test(`rejects a board shape of ${String(a)}`, async () => {
      assert.equal((await post({ a, strokes: [line()] })).status, 422);
    });
  }

  test("drawings come back oldest first", async () => {
    await post({ strokes: [line(0)] });
    await post({ strokes: [line(1)] });
    assert.deepEqual((await getDoodles()).map((d) => d.strokes[0].c), [0, 1]);
  });

  test("unknown fields are dropped, not stored", async () => {
    await post({ strokes: [{ ...line(), html: "<script>x</script>" }], name: "bot" });
    const raw = redis.kv.get("board:doodles")[0];
    assert.ok(!raw.includes("script"));
    assert.ok(!raw.includes("bot"));
  });

  for (const [why, strokes] of [
    ["no strokes", []],
    ["a point off the board", [{ c: 0, p: [10, 10, 1001, 5] }]],
    ["a negative point", [{ c: 0, p: [-1, 10, 5, 5] }]],
    ["a fractional point", [{ c: 0, p: [1.5, 10, 5, 5] }]],
    ["a string point", [{ c: 0, p: ["10", 10, 5, 5] }]],
    ["an odd number of coordinates", [{ c: 0, p: [10, 10, 5] }]],
    ["an unknown colour", [{ c: BOARD.COLORS, p: [10, 10, 5, 5] }]],
    ["a single dot", [{ c: 0, p: [10, 10] }]],
    ["too many points", [{ c: 0, p: Array.from({ length: (BOARD.MAX_POINTS + 1) * 2 }, (_, i) => i % 1000) }]],
    ["too many strokes", Array.from({ length: BOARD.MAX_STROKES + 1 }, () => line())],
  ]) {
    test(`rejects ${why}`, async () => {
      const res = await post({ strokes });
      assert.equal(res.status, 422);
      assert.equal((await getDoodles()).length, 0);
    });
  }

  test("rejects posts from another site", async () => {
    assert.equal((await post({ strokes: [line()] }, { origin: "https://evil.example" })).status, 403);
  });

  test("one address can save a limited number of drawings an hour", async () => {
    for (let i = 0; i < BOARD.PER_IP_PER_HOUR; i++) assert.equal((await post({ strokes: [line()] })).status, 200);
    assert.equal((await post({ strokes: [line()] })).status, 429);
    assert.equal((await post({ strokes: [line()] }, { ip: "5.6.7.8" })).status, 200);
  });

  test("one address can save a limited number of drawings a day", async () => {
    for (let i = 0; i < BOARD.PER_IP_PER_DAY; i++) {
      redis.kv.delete("board:ip:1.2.3.4"); // a new hour
      assert.equal((await post({ strokes: [line()] })).status, 200);
    }
    redis.kv.delete("board:ip:1.2.3.4");
    const res = await post({ strokes: [line()] });
    assert.equal(res.status, 429);
    assert.match((await res.json()).error, /today/);
  });

  test("the board is read with no options, so it stays one cached copy", async () => {
    const res = await board.GET(new Request(`${ORIGIN}/api/board?fresh=123`));
    assert.equal(res.status, 400);
    assert.equal(res.headers.get("cache-control"), "no-store");
  });

  test("a corrupt stored entry is skipped, not a broken board", async () => {
    await post({ strokes: [line()] });
    redis.kv.set("board:doodles", ["{not json", ...redis.kv.get("board:doodles")]);
    assert.equal((await getDoodles()).length, 1);
  });

  test("rate-limit counters are created with an expiry, and later saves don't reset them", async () => {
    const calls = [];
    const set = redis.set;
    redis.set = async (k, v, opts) => { calls.push(opts); return set(k, v, opts); };
    await post({ strokes: [line()] });
    await post({ strokes: [line()] });
    assert.ok(calls.length > 0 && calls.every((o) => o && o.nx === true && o.ex > 0));
    assert.equal(redis.kv.get("board:ip:1.2.3.4"), "2");
  });

  test("the board keeps only the newest drawings", async () => {
    for (let i = 0; i < BOARD.KEEP + 3; i++) await post({ strokes: [line()] }, { ip: `10.0.0.${i}` });
    assert.equal((await getDoodles()).length, BOARD.KEEP);
  });
});

describe("client address for rate limits", () => {
  const ipOf = (ip) => clientIp(new Request(ORIGIN, { headers: { "x-forwarded-for": ip } }));
  test("IPv6 addresses in the same /64 share one bucket, however they're written", () => {
    assert.equal(ipOf("2001:db8::1"), "2001:db8:0:0::/64");
    assert.equal(ipOf("2001:db8:0:0:abcd::9"), "2001:db8:0:0::/64");
    assert.equal(ipOf("2001:0DB8:0000:0000:1:2:3:4"), "2001:db8:0:0::/64");
    assert.notEqual(ipOf("2001:db8:0:1::1"), ipOf("2001:db8::1"));
  });
  test("IPv4 is used as is", () => {
    assert.equal(ipOf("203.0.113.9, 10.0.0.1"), "203.0.113.9");
  });
});

describe("owner clean-up", () => {
  test("visitors can't delete drawings", async () => {
    await post({ strokes: [line()] });
    const [d] = await getDoodles();
    assert.equal((await board.DELETE(req("DELETE", { id: d.id }))).status, 401);
    assert.equal((await board.DELETE(req("DELETE", { all: true }))).status, 401);
    assert.equal((await getDoodles()).length, 1);
  });

  test("the owner can delete one drawing", async () => {
    await post({ strokes: [line(0)] });
    await post({ strokes: [line(1)] });
    const cookie = await ownerCookie();
    const [first] = await getDoodles();
    assert.equal((await board.DELETE(req("DELETE", { id: first.id }, { cookie }))).status, 200);
    assert.deepEqual((await getDoodles()).map((d) => d.strokes[0].c), [1]);
    assert.equal((await board.DELETE(req("DELETE", { id: first.id }, { cookie }))).status, 404);
  });

  test("the owner can wipe the board", async () => {
    await post({ strokes: [line()] });
    const cookie = await ownerCookie();
    assert.equal((await board.DELETE(req("DELETE", { all: true }, { cookie }))).status, 200);
    assert.equal((await getDoodles()).length, 0);
  });
});
