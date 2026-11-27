/*
 * spotify.js — shuffles your song list through the Spotify Embed iFrame API.
 * No API keys: the embed plays full tracks for listeners logged into Spotify
 * in that browser, and 30-second previews for everyone else.
 * Docs: https://developer.spotify.com/documentation/embeds/references/iframe-api
 */
(function () {
  "use strict";
  const Site = window.Site;

  const API_SRC = "https://open.spotify.com/embed/iframe-api/v1";
  const API_TIMEOUT_MS = 12000;
  const END_MARGIN_MS = 800; // advance this close to the end of a track
  const ENDED_NEAR_MS = 1500;
  const EMBED_HEIGHT = 80;
  const TRACK_RE = /^(?:spotify:track:|https?:\/\/open\.spotify\.com\/(?:intl-[a-z-]+\/)?track\/)([A-Za-z0-9]{22})(?:[?#].*)?$/;

  /** Spotify track id from a share link or URI, or null. */
  Site.parseTrackId = (url) => {
    const m = TRACK_RE.exec(String(url || "").trim());
    return m ? m[1] : null;
  };

  const PLAYLIST_RE = /^(?:spotify:playlist:|https?:\/\/open\.spotify\.com\/(?:intl-[a-z-]+\/)?playlist\/)([A-Za-z0-9]{22})(?:[?#].*)?$/;
  /** Spotify playlist id from a share link or URI, or null. */
  Site.parsePlaylistId = (url) => {
    const m = PLAYLIST_RE.exec(String(url || "").trim());
    return m ? m[1] : null;
  };

  /** Songs with a valid track link, each tagged with its id. */
  Site.parseSongs = (songs) =>
    (Array.isArray(songs) ? songs : [])
      .map((s) => ({ ...s, id: Site.parseTrackId(s && s.url) }))
      .filter((s) => s.id);

  const titles = new Map(); // track id -> Promise<{title, cover}>
  // Album art only from Spotify's image servers.
  const COVER_RE = /^https:\/\/([a-z0-9-]+\.)*(spotifycdn\.com|scdn\.co)\//i;

  /** Title and album cover for a track, from Spotify's public oEmbed (no key, CORS open). Cached. */
  Site.fetchTrackInfo = function fetchTrackInfo(id) {
    if (titles.has(id)) return titles.get(id);
    const url = `https://open.spotify.com/oembed?url=${encodeURIComponent(`https://open.spotify.com/track/${id}`)}`;
    const pending = fetch(url)
      .then((r) => {
        if (!r.ok) throw new Error(`oEmbed returned ${r.status}`);
        return r.json();
      })
      .then((j) => ({
        title: typeof j.title === "string" ? j.title : "",
        cover: typeof j.thumbnail_url === "string" && COVER_RE.test(j.thumbnail_url) ? j.thumbnail_url : "",
      }))
      .catch((err) => {
        console.warn(`Could not fetch details for track ${id}:`, err);
        titles.delete(id);
        return { title: "", cover: "" };
      });
    titles.set(id, pending);
    return pending;
  };

  Site.fetchTrackTitle = (id) => Site.fetchTrackInfo(id).then((info) => info.title);

  let apiPromise = null;
  function loadApi() {
    if (apiPromise) return apiPromise;
    apiPromise = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Spotify player timed out while loading")), API_TIMEOUT_MS);
      window.onSpotifyIframeApiReady = (api) => {
        clearTimeout(timer);
        resolve(api);
      };
      const script = document.createElement("script");
      script.src = API_SRC;
      script.async = true;
      script.onerror = () => {
        clearTimeout(timer);
        reject(new Error("Spotify player failed to load (offline or blocked)"));
      };
      document.head.append(script);
    });
    return apiPromise;
  }

  /** Random order of 0..n-1 that doesn't start with `avoidFirst`. */
  function shuffledOrder(n, avoidFirst) {
    const order = Array.from({ length: n }, (_, i) => i);
    for (let i = n - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    if (n > 1 && order[0] === avoidFirst) [order[0], order[1]] = [order[1], order[0]];
    return order;
  }

  Site.createSpotifyEngine = function createSpotifyEngine({ songs, defaultBpm, mountEl }) {
    const listeners = new Set();
    const trackListeners = new Set();
    const errorListeners = new Set();
    let ctrl = null;
    let order = shuffledOrder(songs.length, -1);
    let cursor = 0;
    let playing = false, wantPlay = false, hasPlayed = false, advancing = false, autoplayAsked = false;
    let pos = 0, dur = 0, stamp = 0;

    const current = () => songs[order[cursor]];
    const notify = () => listeners.forEach((fn) => fn(playing));
    const announce = () => trackListeners.forEach((fn) => fn(current(), cursor, songs.length));
    const fail = (err) => {
      console.error(err);
      errorListeners.forEach((fn) => fn(err));
    };

    function setPlaying(next) {
      if (next === playing) return;
      playing = next;
      notify();
    }

    function loadCurrent() {
      pos = 0;
      dur = 0;
      advancing = false;
      ctrl.loadUri(`spotify:track:${current().id}`);
      if (wantPlay) ctrl.play();
      announce();
    }

    function next() {
      if (!ctrl) return;
      cursor += 1;
      if (cursor >= order.length) {
        order = shuffledOrder(songs.length, order[order.length - 1]);
        cursor = 0;
      }
      loadCurrent();
    }

    function onUpdate(e) {
      const d = (e && e.data) || {};
      // After loadUri, Spotify can still deliver updates for the previous track.
      // Those carry the old position (often near its end) and would trigger a false "ended".
      const uri = String(d.playingURI || "");
      if (uri && !uri.endsWith(current().id)) return;
      const lastPos = pos;
      pos = Number(d.position) || 0;
      dur = Number(d.duration) || 0;
      stamp = performance.now();
      const nearEnd = dur > 0 && pos >= dur - END_MARGIN_MS;
      const justEnded = d.isPaused && playing && dur > 0 && pos === 0 && lastPos >= dur - ENDED_NEAR_MS;
      if ((nearEnd || justEnded) && wantPlay && !advancing) {
        advancing = true;
        next();
        return;
      }
      if (!d.isPaused) {
        hasPlayed = true;
        wantPlay = true; // the listener may have pressed play inside the embed
      } else if (!d.isBuffering && playing && !nearEnd) {
        wantPlay = false; // paused inside the embed
      }
      setPlaying(!d.isPaused);
    }

    loadApi()
      .then((api) => {
        const target = document.createElement("div");
        mountEl.append(target);
        api.createController(target, { uri: `spotify:track:${current().id}`, width: "100%", height: EMBED_HEIGHT }, (c) => {
          ctrl = c;
          c.addListener("ready", () => {
            if ((wantPlay || autoplayAsked) && !playing) c.play();
          });
          c.addListener("playback_update", onUpdate);
          announce();
          if (wantPlay || autoplayAsked) c.play();
        });
      })
      .catch(fail);

    return {
      kind: "spotify",
      start() {
        wantPlay = true;
        if (ctrl) {
          if (hasPlayed && pos > 0) ctrl.resume();
          else ctrl.play();
        }
        setPlaying(true); // optimistic; the next playback_update corrects it if the browser blocks playback
        return true;
      },
      stop() {
        wantPlay = false;
        if (ctrl) ctrl.pause();
        setPlaying(false);
      },
      /** Try to start without a click. Browsers usually block this; if so nothing changes on screen. */
      autoplay() {
        autoplayAsked = true;
        if (ctrl) ctrl.play();
      },
      next,
      /** Jump to one song by track id and play it. The shuffle carries on from there. */
      playSong(id) {
        const index = songs.findIndex((s) => s.id === id);
        if (index < 0 || !ctrl) return false;
        order = [index, ...shuffledOrder(songs.length, index).filter((i) => i !== index)];
        cursor = 0;
        wantPlay = true;
        loadCurrent();
        setPlaying(true);
        return true;
      },
      isPlaying: () => playing,
      trackTime: () => (playing ? Math.min(dur || Infinity, pos + (performance.now() - stamp)) / 1000 : null),
      heldTime: () => (hasPlayed ? pos / 1000 : null),
      getBpm: () => Number(current() && current().bpm) || defaultBpm,
      current,
      onChange: (fn) => listeners.add(fn),
      onTrack: (fn) => trackListeners.add(fn),
      onError: (fn) => errorListeners.add(fn),
    };
  };
})();
