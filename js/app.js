"use strict";

// ---------- M3U / M3U8 parsing ----------

function parseM3U(text) {
  if (typeof text !== "string") return [];
  const entries = [];
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  let meta = null;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith("#EXTINF:")) {
      meta = parseExtinf(line);
    } else if (line.startsWith("#")) {
      // comments and other tags ignored
    } else {
      entries.push({
        name: meta && meta.name ? meta.name : guessName(line),
        url: line,
        group: meta ? meta.group : "",
        logo: meta ? meta.logo : "",
        tvgId: meta ? meta.tvgId : ""
      });
      meta = null;
    }
  }
  return entries;
}

function parseExtinf(line) {
  // #EXTINF:-1 tvg-id="..." tvg-logo="..." group-title="...",Channel Name
  // The name separator is the first comma outside quotes; names may contain commas.
  const rest = line.slice(8);
  let comma = -1, inQ = false;
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === '"') inQ = !inQ;
    else if (rest[i] === "," && !inQ) { comma = i; break; }
  }
  const head = comma >= 0 ? rest.slice(0, comma) : rest;
  const name = comma >= 0 ? rest.slice(comma + 1).trim() : "";
  const attrs = {};
  const attrRe = /([A-Za-z0-9_-]+)="([^"]*)"/g;
  let m;
  while ((m = attrRe.exec(head)) !== null) attrs[m[1].toLowerCase()] = m[2];
  return {
    name: name || attrs["tvg-name"] || "",
    group: attrs["group-title"] || "",
    logo: attrs["tvg-logo"] || "",
    tvgId: attrs["tvg-id"] || ""
  };
}

function guessName(url) {
  try {
    const u = new URL(url);
    const parts = u.pathname.split("/").filter(Boolean);
    if (!parts.length) return u.hostname;
    const last = parts[parts.length - 1];
    return decodeURIComponent(last.replace(/\.[a-z0-9]+$/i, "") || u.hostname);
  } catch (e) {
    return url;
  }
}

function isDashUrl(url) {
  return /\.mpd(\?|$)/i.test(url);
}

function isMixedContent(url) {
  return location.protocol === "https:" && /^http:\/\//i.test(url);
}

// Mixed-content reality (Chrome): http:// video/audio/image subresources
// are auto-upgraded to https:// -- EXCEPT IP-literal hosts, which are
// hard-blocked. fetch()/XHR (playlists, hls.js segment fetches) are
// blockable and never upgraded. So: try the URL as-is first (domain
// http:// streams often just work via auto-upgrade), and only fall
// back to a CORS/mixed-content proxy when direct playback fails.
// Keyless public proxies, method-aware chain (cors.dev anonymous is
// GET/HEAD-only and 403s some tokenized URLs; allorigins.dev/raw
// passes method+body through and serves tokenized DASH manifests).
const PROXIES_GET = [
  (u) => "https://proxy.cors.dev/" + u,
  (u) => "https://allorigins.dev/raw/" + u,
  (u) => "https://api.codetabs.com/v1/proxy?quest=" + encodeURIComponent(u)
];
const PROXIES_POST = [
  (u) => "https://allorigins.dev/raw/" + u,
  (u) => "https://api.codetabs.com/v1/proxy?quest=" + encodeURIComponent(u)
];

function proxyChain(url, method) {
  const list = method === "POST" ? PROXIES_POST : PROXIES_GET;
  return list.map((f) => f(url));
}

function proxify(url) {
  return PROXIES_GET[0](url);
}

function isIpLiteralUrl(url) {
  try {
    const h = new URL(url).hostname;
    return /^\d{1,3}(\.\d{1,3}){3}$/.test(h) || h.startsWith("[");
  } catch (e) { return false; }
}

function exportM3U(entries) {
  const lines = ["#EXTM3U"];
  for (const e of entries) {
    const attrs = [];
    if (e.tvgId) attrs.push(`tvg-id="${e.tvgId}"`);
    if (e.logo) attrs.push(`tvg-logo="${e.logo}"`);
    if (e.group) attrs.push(`group-title="${e.group}"`);
    lines.push(`#EXTINF:-1${attrs.length ? " " + attrs.join(" ") : ""},${e.name}`);
    lines.push(e.url);
  }
  return lines.join("\n") + "\n";
}

function groupEntries(entries) {
  const map = new Map();
  for (const e of entries) {
    const g = e.group || "Ungrouped";
    if (!map.has(g)) map.set(g, []);
    map.get(g).push(e);
  }
  return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]));
}

// ---------- safe storage (file:// on Android Chrome has an opaque origin;
// localStorage access throws SecurityError there, which would kill the script) ----------

function storageGet(key, fallback) {
  try { return localStorage.getItem(key) ?? fallback; } catch (e) { return fallback; }
}
function storageSet(key, value) {
  try { localStorage.setItem(key, value); } catch (e) { /* private mode / file:// */ }
}

// ---------- state ----------

function parseJsonSafe(text, fallback) {
  try { return JSON.parse(text); } catch (e) { return fallback; }
}

const state = {
  entries: [],
  current: -1,
  favorites: new Set(parseJsonSafe(storageGet("m3u-favs", "[]"), [])),
  recent: parseJsonSafe(storageGet("m3u-recent", "[]"), []),
  fetchHistory: parseJsonSafe(storageGet("m3u-fetch-history", "[]"), []),
  filterText: "",
  filterGroup: "",
  shuffle: false,
  interacted: false,
  autoSkip: true,
  useProxy: storageGet("m3u-proxy", "1") !== "0",
  _triedProxy: false,
  _favOnly: false,
  _recoverAt: 0,
  _skipChain: 0,
  _lastProgressAt: 0,
  _lastTime: 0
};

const el = (id) => document.getElementById(id);
const els = {
  video: el("player"),
  search: el("search"),
  groupFilter: el("group-filter"),
  list: el("list"),
  nowTitle: el("now-title"),
  nowMeta: el("now-meta"),
  prevBtn: el("prev"),
  nextBtn: el("next"),
  shuffleBtn: el("shuffle"),
  favBtn: el("fav-btn"),
  status: el("status"),
  count: el("count"),
  urlInput: el("url-input"),
  fileInput: el("file-input"),
  emptyState: el("empty-state"),
  stage: el("stage"),
  themeSel: el("theme-sel"),
  autoskipBtn: el("autoskip"),
  pipBtn: el("pip"),
  proxyBtn: el("proxy-btn"),
  exportBtn: el("export-btn"),
  recent: el("recent"),
  fetchHistoryEl: el("fetch-history")
};

function saveFavs() {
  storageSet("m3u-favs", JSON.stringify([...state.favorites]));
}

function saveRecent() {
  storageSet("m3u-recent", JSON.stringify(state.recent.slice(0, 20)));
}

// Fetched-playlist history: [{url, at}] newest first, deduped, capped.
function saveFetchHistory() {
  storageSet("m3u-fetch-history", JSON.stringify(state.fetchHistory.slice(0, 20)));
}

function pushFetchHistory(url) {
  const clean = String(url || "").trim();
  if (!clean) return;
  state.fetchHistory = [
    { url: clean, at: Date.now() },
    ...state.fetchHistory.filter((h) => h.url !== clean)
  ].slice(0, 20);
  saveFetchHistory();
  renderFetchHistory();
}

function removeFetchHistory(url) {
  state.fetchHistory = state.fetchHistory.filter((h) => h.url !== url);
  saveFetchHistory();
  renderFetchHistory();
}

function clearFetchHistory() {
  state.fetchHistory = [];
  saveFetchHistory();
  renderFetchHistory();
}

function shortHost(url) {
  try {
    const u = new URL(url);
    return u.hostname + (u.pathname.length > 1 ? u.pathname : "");
  } catch (e) {
    return url;
  }
}

function renderFetchHistory() {
  const host = els.fetchHistoryEl;
  if (!host) return;
  if (!state.fetchHistory.length) {
    host.innerHTML = "";
    return;
  }
  let html = `<div class="group-head">Playlist history <button type="button" class="hist-clear" id="hist-clear">Clear</button></div>`;
  for (const h of state.fetchHistory) {
    html += `<div class="hist-row"><button type="button" class="chan hist-chan" data-url="${escapeHtml(h.url)}"><span class="logo ph"></span><span class="chan-name">${escapeHtml(shortHost(h.url))}</span></button><button type="button" class="hist-rm" data-url="${escapeHtml(h.url)}" aria-label="Remove from history">×</button></div>`;
  }
  host.innerHTML = html;
}

function keyOf(entry) {
  return entry.url;
}

function setStatus(msg) {
  els.status.textContent = msg;
}

// ---------- rendering ----------

function visibleEntries() {
  const q = state.filterText.toLowerCase();
  return state.entries.filter((e) => {
    if (state._favOnly && !state.favorites.has(keyOf(e))) return false;
    if (state.filterGroup && (e.group || "Ungrouped") !== state.filterGroup) return false;
    if (!q) return true;
    return e.name.toLowerCase().includes(q) || e.group.toLowerCase().includes(q) || e.url.toLowerCase().includes(q);
  });
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
}

function renderList() {
  const groups = groupEntries(visibleEntries());
  const total = state.entries.length;
  els.count.textContent = total ? `${state.entries.length} channels` : "";
  if (!total) {
    els.list.innerHTML = "";
    els.emptyState.style.display = "";
    return;
  }
  els.emptyState.style.display = "none";
  let html = "";
  for (const [group, items] of groups) {
    html += `<div class="group-head">${escapeHtml(group)} <span class="group-n">${items.length}</span></div>`;
    for (const e of items) {
      const idx = state.entries.indexOf(e);
      const active = idx === state.current ? " active" : "";
      const fav = state.favorites.has(keyOf(e)) ? " fav" : "";
      const logo = e.logo ? `<img class="logo" src="${escapeHtml(e.logo)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="logo ph"></span>`;
      html += `<button class="chan${active}${fav}" data-idx="${idx}">${logo}<span class="chan-name">${escapeHtml(e.name)}</span><span class="star">${state.favorites.has(keyOf(e)) ? "★" : "☆"}</span></button>`;
    }
  }
  els.list.innerHTML = html;
}

function renderGroups() {
  const groups = [...new Set(state.entries.map((e) => e.group || "Ungrouped"))].sort();
  const cur = state.filterGroup;
  els.groupFilter.innerHTML = `<option value="">All groups</option>` + groups.map((g) => `<option value="${escapeHtml(g)}"${g === cur ? " selected" : ""}>${escapeHtml(g)}</option>`).join("") + `<option value="__fav__"${cur === "__fav__" ? " selected" : ""}>★ Favorites</option>`;
}

function renderRecent() {
  if (!els.recent) return;
  const items = state.recent
    .map((url) => state.entries.find((e) => e.url === url))
    .filter(Boolean)
    .slice(0, 8);
  if (!items.length) { els.recent.innerHTML = ""; return; }
  let html = `<div class="group-head">Recent</div>`;
  for (const e of items) {
    const idx = state.entries.indexOf(e);
    html += `<button class="chan recent-chan" data-idx="${idx}"><span class="logo ph"></span><span class="chan-name">${escapeHtml(e.name)}</span></button>`;
  }
  els.recent.innerHTML = html;
}

function renderNow() {
  const e = state.entries[state.current];
  if (!e) {
    els.nowTitle.textContent = "Nothing playing";
    els.nowMeta.textContent = state.entries.length ? "Pick a channel from the list" : "Load an M3U playlist to begin";
    els.favBtn.disabled = true;
    return;
  }
  els.nowTitle.textContent = e.name;
  els.nowMeta.textContent = e.group ? `${e.group} · ${e.url}` : e.url;
  els.favBtn.disabled = false;
  els.favBtn.textContent = state.favorites.has(keyOf(e)) ? "★ Favorited" : "☆ Favorite";
  els.favBtn.classList.toggle("on", state.favorites.has(keyOf(e)));
  updateMediaSession();
}

// ---------- playback ----------

let hls = null;
let dashPlayer = null;

function attemptPlay() {
  // Android/desktop Chrome reject unmuted play() without a user gesture
  // (NotAllowedError); muted play() is always allowed. Try unmuted first
  // (we usually have a gesture from the click that triggered playback);
  // on rejection, fall back to muted and unmute on the next tap anywhere.
  if (state.interacted) els.video.muted = false;
  const p = els.video.play();
  if (!p || typeof p.catch !== "function") return;
  p.catch((err) => {
    if (err && err.name === "NotAllowedError") {
      els.video.muted = true;
      const retry = els.video.play();
      if (retry && retry.catch) retry.catch(() => setStatus("Tap the video to start playback"));
      setStatus("Tap anywhere to unmute");
    } else if (err && err.name === "NotSupportedError") {
      setStatus("Format not supported by this browser (codec/container) — try another channel");
    } else {
      setStatus("Could not start playback (format/CORS?)");
    }
  });
}

function levelSupported(level) {
  // hls.js picks the first/highest rendition by default, which on low-end
  // Android devices is often High@L4.x or AC-3 that MSE rejects outright
  // (NotSupportedError). Probe the declared codecs before starting.
  if (typeof MediaSource === "undefined" || !MediaSource.isTypeSupported) return true;
  const codecs = [level.videoCodec, level.audioCodec].filter(Boolean).join(",");
  if (!codecs) return true;
  const video = level.videoCodec ? `video/mp4;codecs="${level.videoCodec}"` : "";
  const audio = level.audioCodec ? `audio/mp4;codecs="${level.audioCodec}"` : "";
  if (video && !MediaSource.isTypeSupported(video)) return false;
  if (audio && !MediaSource.isTypeSupported(audio)) return false;
  if (codecs.includes("ac-3") || codecs.includes("ec-3")) {
    return MediaSource.isTypeSupported('audio/mp4;codecs="ac-3"') || MediaSource.isTypeSupported('audio/mp4;codecs="ec-3"');
  }
  return true;
}

function playDash(entry, url) {
  if (typeof dashjs === "undefined") {
    setStatus("DASH library failed to load — check connection and reload");
    return;
  }
  dashPlayer = dashjs.MediaPlayer().create();
  dashPlayer.initialize(els.video, url, true);
  dashPlayer.updateSettings({ streaming: { buffer: { fastSwitchEnabled: true } } });
  // Segment healing: when the manifest came through a proxy (or the
  // stream is http/IP-literal on an https page), segment fetches hit
  // the same block. Rewrite segment URLs through the working proxy.
  if (state.useProxy && (url !== entry.url || isMixedContent(entry.url) || isIpLiteralUrl(entry.url))) {
    const segProxy = PROXIES_GET[1];
    dashPlayer.getRequestInterceptor(function (request) {
      try {
        const u = new URL(request.url);
        if (u.protocol === "http:" && (isIpLiteralUrl(request.url) || isMixedContent(request.url))) {
          request.url = segProxy(request.url);
        }
      } catch (e) { /* leave URL untouched */ }
      return request;
    });
  }
  dashPlayer.on(dashjs.MediaPlayer.events.PLAYBACK_METADATA_LOADED, attemptPlay);
  dashPlayer.on(dashjs.MediaPlayer.events.ERROR, (e) => {
    const code = e && e.error ? e.error.code : "";
    const msg = e && e.error ? (e.error.message || "") : "";
    const errors = (typeof dashjs !== "undefined" && dashjs.MediaPlayer && dashjs.MediaPlayer.errors) || {};
    const isLoadFailure = code === errors.MANIFEST_LOADER_LOADING_FAILURE_ERROR_CODE ||
               code === errors.MANIFEST_LOADER_PARSING_FAILURE_ERROR_CODE ||
               code === errors.DOWNLOAD_ERROR_ID_MANIFEST_CODE ||
               /manifest|download|network/i.test(String(msg));
    if (isLoadFailure && retryWithProxy(entry)) return;
    if (code === errors.MEDIASOURCE_TYPE_UNSUPPORTED_CODE ||
        code === errors.CAPABILITY_MEDIASOURCE_ERROR_CODE ||
        /capabilit|codec|notsupported/i.test(String(msg))) {
      failCurrent("This DASH stream uses a codec this browser can't decode");
    } else if (isLoadFailure) {
      failCurrent("DASH manifest failed to load (" + (msg || code) + ")");
    } else {
      failCurrent("DASH playback error" + (msg ? ": " + msg : ""));
    }
  });
}

function retryWithProxy(entry) {
  // Walk the proxy chain when the direct URL is unreachable
  // (mixed-content block, CORS, or IP-literal host). Direct first
  // always: domain http:// streams auto-upgrade in Chrome anyway.
  // Each step advances one proxy; exhausting the chain gives up.
  if (!state.useProxy) return false;
  if (!isMixedContent(entry.url) && !isIpLiteralUrl(entry.url) && !state._proxyIdx) return false;
  const chain = proxyChain(entry.url, "GET");
  const idx = state._proxyIdx || 0;
  if (idx >= chain.length) return false;
  state._proxyIdx = idx + 1;
  state._triedProxy = true;
  setStatus(`Direct playback failed — retrying via proxy ${idx + 1}/${chain.length}…`);
  play(entry, state.current, chain[idx]);
  return true;
}

function play(entry, idx, urlOverride) {
  state.current = idx;
  state._recoverAt = 0;
  if (!urlOverride) { state._triedProxy = false; state._proxyIdx = 0; }
  const url = urlOverride || entry.url;
  stopPlayback();
  els.video.removeAttribute("src");
  if (isDashUrl(url)) {
    playDash(entry, url);
    els.stage.classList.add("playing");
    pushRecent(entry);
    renderList();
    renderRecent();
    renderNow();
    return;
    }
  const isHls = /\.m3u8(\?|$)/i.test(url);
  const canNative = els.video.canPlayType("application/vnd.apple.mpegurl");
  if (isHls && !canNative && typeof Hls !== "undefined") {
    hls = new Hls({
      enableWorker: true,
      capLevelToPlayerSize: true,
      ignoreDevicePixelRatio: true,
      maxBufferLength: 30,
      startLevel: -1
    });
    hls.loadSource(url);
    hls.attachMedia(els.video);
    hls.on(Hls.Events.MANIFEST_PARSED, (_evt, data) => {
      const levels = (data && data.levels) || [];
      if (levels.length) {
        // Start on the lowest rendition this device's MSE accepts;
        // hls.js would otherwise pick one it may reject.
        let start = levels.findIndex(levelSupported);
        if (start < 0) start = 0;
        hls.startLevel = start;
        hls.currentLevel = start;
      }
      attemptPlay();
    });
    hls.on(Hls.Events.ERROR, (_evt, data) => {
      if (!data || !data.fatal) return;
      const type = data.type || "";
      const details = data.details || "";
      const now = Date.now();
      if (type === Hls.ErrorTypes.MEDIA_ERROR) {
        const levels = hls.levels || [];
        // Codec rejected by this device: recover the MediaSource first
        // (throttled, per hls.js docs), else step down a rendition.
        if (now - state._recoverAt > 5000) {
          state._recoverAt = now;
          setStatus("Recovering stream…");
          hls.recoverMediaError();
          return;
        }
        if (hls.currentLevel > 0) {
          let next = hls.currentLevel - 1;
          while (next > 0 && !levelSupported(levels[next])) next--;
          hls.currentLevel = next;
          hls.startLevel = next;
          setStatus("Switching to a compatible quality level…");
          return;
        }
        failCurrent("Stream error: " + (details || "media error"));
        return;
      }
      if (type === Hls.ErrorTypes.NETWORK_ERROR) {
        if (details.includes("MANIFEST_INCOMPATIBLE")) {
          failCurrent("No rendition this browser can decode");
          return;
        }
        // hls.js already exhausts its load retries before going fatal;
        // restart loading once, then try the proxy, then give up.
        if (now - state._recoverAt > 5000) {
          state._recoverAt = now;
          setStatus("Retrying stream…");
          hls.startLoad();
          return;
        }
        if (retryWithProxy(entry)) return;
        failCurrent("Stream unreachable: " + (details || "network error"));
        return;
      }
      setStatus("Stream error: " + (details || "fatal"));
    });
  } else if (isHls && !canNative) {
    setStatus("HLS library failed to load — check connection and reload");
  } else {
    els.video.src = url;
    attemptPlay();
  }
  els.stage.classList.add("playing");
  pushRecent(entry);
  renderList();
  renderRecent();
  renderNow();
}

let wakeLock = null;
let watchdogTimer = null;

async function acquireWakeLock() {
  if (!("wakeLock" in navigator) || wakeLock) return;
  try {
    wakeLock = await navigator.wakeLock.request("screen");
    wakeLock.addEventListener("release", () => { wakeLock = null; });
  } catch (e) { wakeLock = null; }
}

async function releaseWakeLock() {
  if (!wakeLock) return;
  const lock = wakeLock;
  wakeLock = null;
  try { await lock.release(); } catch (e) {}
}

function startWatchdog() {
  stopWatchdog();
  state._lastTime = els.video.currentTime || 0;
  state._lastProgressAt = Date.now();
  watchdogTimer = setInterval(() => {
    if (els.video.paused || els.video.ended) { state._lastTime = els.video.currentTime || 0; state._lastProgressAt = Date.now(); return; }
    const t = els.video.currentTime || 0;
    if (Math.abs(t - state._lastTime) > 0.25) {
      state._lastTime = t;
      state._lastProgressAt = Date.now();
      state._skipChain = 0;
      if (els.status.textContent.startsWith("Skipping dead stream")) setStatus("");
    } else if (Date.now() - state._lastProgressAt > 12000) {
      failCurrent("Stream stalled (no progress for 12s)");
    }
  }, 3000);
}

function stopWatchdog() {
  if (watchdogTimer) { clearInterval(watchdogTimer); watchdogTimer = null; }
}

function failCurrent(reason) {
  setStatus(reason);
  stopPlayback();
  releaseWakeLock();
  if (state.autoSkip && state.entries.length > 1) {
    state._skipChain++;
    if (state._skipChain <= state.entries.length) {
      setStatus(reason + " — skipping to next channel…");
      setTimeout(() => step(1), 600);
      return;
    }
  }
  state._skipChain = 0;
}

function stopPlayback() {
  if (hls) { hls.destroy(); hls = null; }
  if (dashPlayer) { try { dashPlayer.destroy(); } catch (e) {} dashPlayer = null; }
  stopWatchdog();
  els.video.pause();
}

function pushRecent(entry) {
  state.recent = [keyOf(entry), ...state.recent.filter((u) => u !== keyOf(entry))].slice(0, 20);
  saveRecent();
}

function playIndex(idx) {
  const e = state.entries[idx];
  if (e) { state._skipChain = 0; play(e, idx); }
}

function updateMediaSession() {
  if (!("mediaSession" in navigator)) return;
  const e = state.entries[state.current];
  if (!e) { navigator.mediaSession.metadata = null; return; }
  const artwork = e.logo ? [{ src: e.logo, sizes: "512x512", type: "image/png" }] : [];
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: e.name,
      artist: e.group || "M3UonWeb",
      album: "M3UonWeb",
      artwork
    });
  } catch (err) { /* artwork URL rejected; metadata without artwork still set below */ }
}

function setupMediaSession() {
  if (!("mediaSession" in navigator)) return;
  const handlers = [
    ["play", () => { state.interacted = true; attemptPlay(); }],
    ["pause", () => els.video.pause()],
    ["previoustrack", () => step(-1)],
    ["nexttrack", () => step(1)]
  ];
  for (const [action, handler] of handlers) {
    try { navigator.mediaSession.setActionHandler(action, handler); } catch (e) {}
  }
  els.video.addEventListener("playing", () => {
    navigator.mediaSession.playbackState = "playing";
    startWatchdog();
    acquireWakeLock();
  });
  els.video.addEventListener("pause", () => {
    navigator.mediaSession.playbackState = "paused";
    releaseWakeLock();
  });
}

function step(dir) {
  if (!state.entries.length) return;
  let idx;
  if (state.shuffle) {
    do { idx = Math.floor(Math.random() * state.entries.length); } while (state.entries.length > 1 && idx === state.current);
  } else {
    idx = state.current < 0 ? 0 : (state.current + dir + state.entries.length) % state.entries.length;
  }
  playIndex(idx);
}

// ---------- loading ----------

function loadEntries(entries, label) {
  state.entries = entries;
  state._skipChain = 0;
  state.current = -1;
  state.filterGroup = "";
  state.filterText = "";
  els.search.value = "";
  renderGroups();
  renderList();
  renderRecent();
  renderNow();
  stopPlayback();
  els.video.removeAttribute("src");
  els.stage.classList.remove("playing");
  setStatus(entries.length ? `${label}: ${entries.length} channels loaded` : "No channels found in that playlist");
  if (entries.length) playIndex(0);
}

function loadFromText(text, label) {
  loadEntries(parseM3U(text), label || "Playlist");
}

async function loadFromUrl(url) {
  setStatus("Fetching…");
  // fetch() is blockable mixed content: http:// from an https page always
  // fails. Try direct, then proxied, before giving up.
  const attempts = state.useProxy ? [url, ...proxyChain(url, "GET")] : [url];
  let lastErr = null;
  for (const target of attempts) {
    try {
      const res = await fetch(target);
      if (!res.ok) throw new Error("HTTP " + res.status);
      const text = await res.text();
      pushFetchHistory(url);
      loadFromText(text, "Playlist");
      return;
    } catch (err) {
      lastErr = err;
    }
  }
  setStatus("Fetch failed: " + (lastErr ? lastErr.message : "unknown") + " (CORS/mixed-content may block remote playlists — download and open as file instead)");
}

// ---------- events ----------

// First real tap/click anywhere: unmute a video that fell back to muted
// playback (autoplay policy). Explicitly toggling the video's own mute
// control afterwards is left to the native controls.
document.addEventListener("pointerdown", () => {
  state.interacted = true;
  if (els.video.muted && !els.video.paused) {
    els.video.muted = false;
    if (els.status.textContent === "Tap anywhere to unmute") setStatus("");
  }
}, { passive: true });

els.list.addEventListener("click", (ev) => {
  const star = ev.target.closest(".star");
  const btn = ev.target.closest(".chan");
  if (!btn) return;
  const idx = Number(btn.dataset.idx);
  const entry = state.entries[idx];
  if (!entry) return;
  if (star) {
    const k = keyOf(entry);
    if (state.favorites.has(k)) state.favorites.delete(k); else state.favorites.add(k);
    saveFavs();
    renderList();
    renderNow();
    return;
  }
  if (idx !== state.current) playIndex(idx);
});

els.search.addEventListener("input", () => {
  state.filterText = els.search.value;
  renderList();
});

els.groupFilter.addEventListener("change", () => {
  const v = els.groupFilter.value;
  if (v === "__fav__") {
    state.filterGroup = "";
    state._favOnly = true;
  } else {
    state._favOnly = false;
    state.filterGroup = v;
  }
  renderList();
});

els.prevBtn.addEventListener("click", () => step(-1));
els.nextBtn.addEventListener("click", () => step(1));
els.shuffleBtn.addEventListener("click", () => {
  state.shuffle = !state.shuffle;
  els.shuffleBtn.classList.toggle("on", state.shuffle);
  els.shuffleBtn.textContent = state.shuffle ? "🔀 Shuffle on" : "🔀 Shuffle";
});
els.favBtn.addEventListener("click", () => {
  const e = state.entries[state.current];
  if (!e) return;
  const k = keyOf(e);
  if (state.favorites.has(k)) state.favorites.delete(k); else state.favorites.add(k);
  saveFavs();
  renderList();
  renderNow();
});

el("open-file").addEventListener("click", () => els.fileInput.click());
els.fileInput.addEventListener("change", async () => {
  const f = els.fileInput.files[0];
  if (!f) return;
  loadFromText(await f.text(), f.name);
  els.fileInput.value = "";
});

el("load-url").addEventListener("click", () => {
  const u = els.urlInput.value.trim();
  if (u) loadFromUrl(u);
});
els.urlInput.addEventListener("keydown", (ev) => {
  if (ev.key === "Enter") el("load-url").click();
});

el("paste-btn").addEventListener("click", async () => {
  try {
    const text = await navigator.clipboard.readText();
    if (text) loadFromText(text, "Pasted playlist");
    else setStatus("Clipboard is empty");
  } catch (e) {
    setStatus("Clipboard read blocked — paste into the box below instead");
    el("paste-area").style.display = "";
    el("paste-area").focus();
  }
});

el("paste-area").addEventListener("input", (ev) => {
  const v = ev.target.value;
  if (v.includes("#EXTM3U") || v.includes("http")) loadFromText(v, "Pasted playlist");
});

document.addEventListener("dragover", (ev) => ev.preventDefault());
document.addEventListener("drop", async (ev) => {
  ev.preventDefault();
  const f = ev.dataTransfer.files && ev.dataTransfer.files[0];
  if (f) loadFromText(await f.text(), f.name);
});

document.addEventListener("keydown", (ev) => {
  if (ev.target === els.search || ev.target === els.urlInput || ev.target === el("paste-area")) return;
  if (ev.key === "ArrowRight") step(1);
  else if (ev.key === "ArrowLeft") step(-1);
  else if (ev.key === " ") { ev.preventDefault(); els.video.paused ? els.video.play() : els.video.pause(); }
});

els.video.addEventListener("error", () => {
  if (state.current < 0) return;
  const code = els.video.error ? els.video.error.code : 0;
  if (code === 3 && hls) {
    // MEDIA_ERR_DECODE: give hls.js one MediaSource reset before skipping.
    const now = Date.now();
    if (now - state._recoverAt > 5000) {
      state._recoverAt = now;
      setStatus("Recovering stream…");
      hls.recoverMediaError();
      return;
    }
  }
  const entry = state.entries[state.current];
  if (entry && (code === 2 || code === 4) && retryWithProxy(entry)) return;
  const hint = code === 2 ? "network error (offline/dead stream, or CORS blocked)"
    : code === 4 ? "source not supported (codec/container, or CORS blocked)"
    : code === 3 ? "decode error (corrupt stream)"
    : code === 1 ? "playback aborted"
    : "unknown error";
  failCurrent("Playback error: " + hint);
});

// Sample playlist button. Single-rendition TS/working streams only:
// multi-rendition ladders (Apple/Mux masters) and fMP4/HEVC/AC-3 variants
// are rejected by low-end Android Chrome MSE (NotSupportedError).
el("sample-btn").addEventListener("click", () => {
  const sample = `#EXTM3U
#EXTINF:-1 group-title="Test",BipBop single rendition (JW)
https://playertest.longtailvideo.com/adaptive/bipbop/gear4/prog_index.m3u8
#EXTINF:-1 group-title="Test",Big Buck Bunny 240p (Mux)
https://test-streams.mux.dev/x36xhzz/url_2/193039199_mp4_h264_aac_ld_7.m3u8`;
  loadFromText(sample, "Sample playlist");
});

const THEMES = ["default", "greenit", "bluney", "yellen", "mono"];
function applyTheme(name) {
  const theme = THEMES.includes(name) ? name : "default";
  if (theme === "default") document.documentElement.removeAttribute("data-theme");
  else document.documentElement.setAttribute("data-theme", theme);
  if (els.themeSel) els.themeSel.value = theme;
  storageSet("m3u-theme", theme);
}
if (els.themeSel) els.themeSel.addEventListener("change", () => applyTheme(els.themeSel.value));
applyTheme(storageGet("m3u-theme", "default"));

if (els.autoskipBtn) els.autoskipBtn.addEventListener("click", () => {
  state.autoSkip = !state.autoSkip;
  els.autoskipBtn.classList.toggle("on", state.autoSkip);
  els.autoskipBtn.textContent = state.autoSkip ? "⏭ Auto-skip on" : "⏭ Auto-skip";
});
if (els.autoskipBtn) els.autoskipBtn.classList.toggle("on", state.autoSkip);

if (els.proxyBtn) els.proxyBtn.addEventListener("click", () => {
  state.useProxy = !state.useProxy;
  storageSet("m3u-proxy", state.useProxy ? "1" : "0");
  els.proxyBtn.classList.toggle("on", state.useProxy);
  els.proxyBtn.textContent = state.useProxy ? "🔀 Proxy on" : "🔀 Proxy";
  setStatus(state.useProxy ? "Proxy fallback on for blocked/CORS streams" : "Proxy fallback off — direct playback only");
});
if (els.proxyBtn) {
  els.proxyBtn.classList.toggle("on", state.useProxy);
  els.proxyBtn.textContent = state.useProxy ? "🔀 Proxy on" : "🔀 Proxy";
}

if (els.pipBtn) els.pipBtn.addEventListener("click", async () => {
  if (document.pictureInPictureElement) { document.exitPictureInPicture().catch(() => {}); return; }
  if (document.pictureInPictureEnabled && els.video.requestPictureInPicture) {
    els.video.requestPictureInPicture().catch(() => setStatus("Picture-in-picture not available for this stream"));
  }
});
if (els.pipBtn && !document.pictureInPictureEnabled) els.pipBtn.disabled = true;

if (els.exportBtn) els.exportBtn.addEventListener("click", () => {
  if (!state.entries.length) { setStatus("No playlist loaded to export"); return; }
  const blob = new Blob([exportM3U(state.entries)], { type: "audio/x-mpegurl" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "playlist.m3u";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
});

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && !els.video.paused && !els.video.ended) acquireWakeLock();
});

if (els.fetchHistoryEl) {
  els.fetchHistoryEl.addEventListener("click", (ev) => {
    if (ev.target.id === "hist-clear") { clearFetchHistory(); return; }
    const rm = ev.target.closest(".hist-rm");
    if (rm) { removeFetchHistory(rm.dataset.url); return; }
    const pick = ev.target.closest(".hist-chan");
    if (pick) {
      els.urlInput.value = pick.dataset.url;
      loadFromUrl(pick.dataset.url);
    }
  });
}

setupMediaSession();
renderGroups();
renderList();
renderFetchHistory();
renderNow();

// Service worker: only over http(s)/localhost in a secure context.
// On file:// the origin is opaque and registration throws — guard it.
if ("serviceWorker" in navigator && window.isSecureContext && location.protocol.startsWith("http")) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}
