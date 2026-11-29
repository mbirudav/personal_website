/**
 * /api/board — the blackboard on the right of the site.
 *   GET    -> {doodles: [...]} oldest first; anyone
 *   POST   {a, strokes: [{c, p: [x, y, x, y, …]}]} -> saves a drawing; anyone, rate limited
 *          (x, y are 0..1000 fractions of the board; a is its width ÷ height)
 *   DELETE {id} | {all: true} -> removes one drawing, or wipes the board; owner only
 */
import { requireOwner } from "./_lib/auth.js";
import { addDrawing, cleanDrawing, countSave, readBoard, removeDrawing, wipeBoard } from "./_lib/board.js";
import { clientIp, guard, HttpError, json, readJson, requireSameSiteJson } from "./_lib/http.js";

const MAX_BODY_BYTES = 48_000; // a full 2,000-point drawing is about 20 KB

export function GET(request) {
  return guard("board", async () => {
    // One cache entry for everyone. A query string would make each request a fresh database read,
    // which anyone could repeat to run up the database for the whole site.
    if (new URL(request.url).search) throw new HttpError(400, "This address takes no options.");
    const doodles = await readBoard();
    // Shared 10-second cache: a new drawing (or a deletion) reaches everyone within about 20 seconds.
    return json(200, { ok: true, doodles }, { "Cache-Control": "public, max-age=0, s-maxage=10, stale-while-revalidate=10" });
  });
}

export function POST(request) {
  return guard("board", async () => {
    requireSameSiteJson(request);
    const drawing = cleanDrawing(await readJson(request, MAX_BODY_BYTES));
    await countSave(clientIp(request));
    const doodle = await addDrawing(drawing);
    return json(200, { ok: true, doodle });
  });
}

export function DELETE(request) {
  return guard("board", async () => {
    requireSameSiteJson(request);
    requireOwner(request);
    const body = (await readJson(request, 1_000)) || {};
    if (body.all === true) {
      await wipeBoard();
      return json(200, { ok: true });
    }
    if (typeof body.id !== "string" || !body.id) throw new HttpError(400, "Say which drawing to remove.");
    if (!(await removeDrawing(body.id))) throw new HttpError(404, "That drawing is already gone.");
    return json(200, { ok: true });
  });
}
