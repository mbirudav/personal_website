/** Reads a public playlist's tracks from Spotify's embed page (no API key needed). */
import { HttpError } from "./http.js";

const TIMEOUT_MS = 15_000;
const MAX_PAGE_BYTES = 5_000_000;
const NEXT_DATA_RE = /<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/;

/** Pull {name, tracks:[{url,title,artist}]} out of the embed page HTML. */
export function parseEmbedPage(html) {
  let entity;
  try {
    entity = JSON.parse(NEXT_DATA_RE.exec(html)[1]).props.pageProps.state.data.entity;
    if (!Array.isArray(entity.trackList)) throw new Error("no trackList");
  } catch {
    throw new HttpError(502, "Spotify's page format changed, so the playlist couldn't be read. Paste track links instead.");
  }
  const tracks = entity.trackList
    .filter((row) => row && String(row.uri || "").startsWith("spotify:track:")) // podcasts and local files can't play
    .map((row) => ({
      url: `https://open.spotify.com/track/${String(row.uri).split(":").pop()}`,
      title: String(row.title || ""),
      artist: String(row.subtitle || "").replace(/ /g, " "),
    }));
  return { name: String(entity.name || ""), tracks };
}

export async function fetchPlaylist(id) {
  let res;
  try {
    res = await fetch(`https://open.spotify.com/embed/playlist/${id}`, {
      headers: { "User-Agent": "Mozilla/5.0 (Macintosh) personal-site-editor" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    console.error("[playlist] fetch failed:", err);
    throw new HttpError(502, "Couldn't reach Spotify. Try again in a minute.");
  }
  if (!res.ok) throw new HttpError(502, `Spotify answered ${res.status}. Is the playlist public?`);
  const html = (await res.text()).slice(0, MAX_PAGE_BYTES);
  return parseEmbedPage(html);
}
