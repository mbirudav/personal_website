/** Small helpers shared by the /api functions. */

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function json(status, payload, headers = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers },
  });
}

export const fail = (status, error) => json(status, { ok: false, error });

/** Run a handler; turn HttpError into its status and anything else into a logged 500. */
export async function guard(name, fn) {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof HttpError) return fail(err.status, err.message);
    console.error(`[${name}]`, err);
    return fail(500, "Something went wrong on the server. Try again.");
  }
}

/**
 * Writes must come from this site: same Origin (when the browser sends one) and a JSON
 * body (a cross-site form can't send JSON without a preflight we never approve).
 */
export function requireSameSiteJson(request) {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) throw new HttpError(403, "Edits are only accepted from this site.");
  if (!(request.headers.get("content-type") || "").startsWith("application/json")) throw new HttpError(415, "Expected JSON.");
}

export async function readJson(request, maxBytes) {
  const declared = Number(request.headers.get("content-length") || 0);
  if (declared > maxBytes) throw new HttpError(413, "That's too large to save.");
  const text = await request.text();
  if (Buffer.byteLength(text) > maxBytes) throw new HttpError(413, "That's too large to save.");
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, "Body is not valid JSON.");
  }
}

/** The eight groups of an IPv6 address, with "::" expanded ("2001:db8::1" -> 2001,db8,0,0,0,0,0,1). */
function ipv6Groups(ip) {
  const [head, tail] = ip.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const fill = tail === undefined ? [] : Array(Math.max(0, 8 - left.length - right.length)).fill("0");
  return [...left, ...fill, ...right].map((g) => (g || "0").toLowerCase().replace(/^0+(?=.)/, ""));
}

/**
 * Caller's address for rate limiting. Vercel sets x-forwarded-for itself, so the first entry is the
 * real client. IPv6 is grouped by /64, since one user usually owns a whole /64.
 */
export function clientIp(request) {
  const fwd = request.headers.get("x-forwarded-for") || "";
  const ip = fwd.split(",")[0].trim() || request.headers.get("x-real-ip") || "unknown";
  return ip.includes(":") ? `${ipv6Groups(ip).slice(0, 4).join(":")}::/64` : ip;
}
