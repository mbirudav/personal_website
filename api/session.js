/**
 * /api/session — who is looking at the site.
 *   GET     -> {owner: true|false}
 *   POST    {password} -> signs you in (sets the cookie)
 *   DELETE  -> signs you out
 */
import { clearCookie, isOwner, passwordMatches, sessionCookie } from "./_lib/auth.js";
import { clientIp, guard, HttpError, json, readJson, requireSameSiteJson } from "./_lib/http.js";
import { clearFailedLogins, countFailedLogin } from "./_lib/store.js";

const MAX_FAILED_LOGINS = 10;
const MAX_BODY_BYTES = 4_000;

export function GET(request) {
  return guard("session", () => {
    try {
      return json(200, { ok: true, owner: isOwner(request) });
    } catch (err) {
      if (err instanceof HttpError) return json(200, { ok: true, owner: false, setup: false });
      throw err;
    }
  });
}

export function POST(request) {
  return guard("session", async () => {
    requireSameSiteJson(request);
    const ip = clientIp(request);
    const { password } = await readJson(request, MAX_BODY_BYTES);
    // Count every attempt before checking it, so parallel guesses can't slip past the limit.
    const attempts = await countFailedLogin(ip);
    if (attempts > MAX_FAILED_LOGINS) {
      throw new HttpError(429, "Too many wrong passwords. Wait 15 minutes and try again.");
    }
    if (typeof password !== "string" || !passwordMatches(password)) {
      console.warn(`[session] failed sign-in from ${ip} (${attempts} in window)`);
      throw new HttpError(401, "Wrong password.");
    }
    await clearFailedLogins(ip);
    return json(200, { ok: true, owner: true }, { "Set-Cookie": sessionCookie(request) });
  });
}

export function DELETE(request) {
  return guard("session", () => json(200, { ok: true, owner: false }, { "Set-Cookie": clearCookie(request) }));
}
