/** /api/playlist?url=<Spotify playlist link> — its tracks, for the editor's import button (owner only). */
import { requireOwner } from "./_lib/auth.js";
import { guard, HttpError, json } from "./_lib/http.js";
import { fetchPlaylist } from "./_lib/spotify.js";
import { PLAYLIST_RE } from "./_lib/validate.js";

export function GET(request) {
  return guard("playlist", async () => {
    requireOwner(request);
    const link = new URL(request.url).searchParams.get("url") || "";
    const match = PLAYLIST_RE.exec(link.trim());
    if (!match) throw new HttpError(422, "That isn't a Spotify playlist link.");
    return json(200, { ok: true, ...(await fetchPlaylist(match[1])) });
  });
}
