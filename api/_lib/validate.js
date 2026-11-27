/** Checks a draft before it's saved. Messages are shown to the editor. */
import { HttpError } from "./http.js";

export const TRACK_RE = /^(?:spotify:track:|https?:\/\/open\.spotify\.com\/(?:intl-[a-z-]+\/)?track\/)[A-Za-z0-9]{22}(?:[?#].*)?$/;
export const PLAYLIST_RE = /^(?:spotify:playlist:|https?:\/\/open\.spotify\.com\/(?:intl-[a-z-]+\/)?playlist\/)([A-Za-z0-9]{22})(?:[?#].*)?$/;

const MAX_STRING_CHARS = 5_000;
const MAX_LONG_STRING_CHARS = 200_000; // blog post and project write-ups ("body")
const TOP_LEVEL = {
  name: "string", initials: "string", tagline: "string", footer: "string",
  music: "object", meta: "array", notes: "object", projects: "array", posts: "array",
  people: "array", reading: "array", contact: "object", ui: "object",
};

const bad = (message) => new HttpError(422, message);
const kindOf = (v) => (Array.isArray(v) ? "array" : v === null ? "null" : typeof v);

function checkValues(value, path) {
  const kind = kindOf(value);
  if (kind === "string") {
    const limit = path.endsWith(".body") ? MAX_LONG_STRING_CHARS : MAX_STRING_CHARS;
    if (value.length > limit) throw bad(`${path} is longer than ${limit} characters.`);
  } else if (kind === "object") {
    for (const [k, v] of Object.entries(value)) checkValues(v, `${path}.${k}`);
  } else if (kind === "array") {
    value.forEach((v, i) => checkValues(v, `${path}.${i}`));
  } else if (!["number", "boolean", "null"].includes(kind)) {
    throw bad(`${path} has an unsupported type.`);
  }
}

export function validateContent(data) {
  if (kindOf(data) !== "object") throw bad("Content must be an object.");
  for (const [key, kind] of Object.entries(TOP_LEVEL)) {
    if (key in data && kindOf(data[key]) !== kind) throw bad(`'${key}' must be a ${kind}.`);
  }
  if (!String(data.name || "").trim()) throw bad("Name can't be empty.");
  const music = data.music || {};
  const playlist = String(music.playlist || "").trim();
  if (playlist && !PLAYLIST_RE.test(playlist)) throw bad(`The playlist isn't a Spotify playlist link: ${playlist}`);
  const songs = music.songs || [];
  if (!Array.isArray(songs)) throw bad("music.songs must be a list.");
  songs.forEach((song, i) => {
    const url = String((song && song.url) || "").trim();
    if (!TRACK_RE.test(url)) throw bad(`Song ${i + 1} isn't a Spotify track link: ${url || "(empty)"}`);
  });
  checkValues(data, "content");
}
