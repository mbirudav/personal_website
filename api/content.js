/**
 * /api/content — the site's words, links, songs, posts and projects.
 *   GET  -> {version, savedAt, data}; 404 until the first save (the page then uses js/content.js)
 *   PUT  {data, baseVersion, force?} -> saves (owner only)
 */
import { requireOwner } from "./_lib/auth.js";
import { fail, guard, json, readJson, requireSameSiteJson } from "./_lib/http.js";
import { readContent, writeContent } from "./_lib/store.js";
import { validateContent } from "./_lib/validate.js";

const MAX_BODY_BYTES = 4_000_000; // Vercel functions accept 4.5 MB

export function GET() {
  return guard("content", async () => {
    const record = await readContent();
    if (!record) return fail(404, "Nothing saved yet.");
    // Visitors share a 10-second cached copy, so traffic doesn't hit the database on every view.
    return json(200, { ok: true, ...record }, { "Cache-Control": "public, max-age=0, s-maxage=10, stale-while-revalidate=60" });
  });
}

export function PUT(request) {
  return guard("content", async () => {
    requireSameSiteJson(request);
    requireOwner(request);
    const body = await readJson(request, MAX_BODY_BYTES);
    validateContent(body && body.data);
    const record = await writeContent(body.data, {
      baseVersion: Number(body.baseVersion) || 0,
      force: body.force === true,
    });
    return json(200, { ok: true, version: record.version, savedAt: record.savedAt });
  });
}
