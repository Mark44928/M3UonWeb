"use strict";

// ---------- M3U / M3U8 parsing ----------

function resolveUrl(raw, base) {
  const url = String(raw || "").trim();
  if (!base) return url;
  try { return new URL(url, base).href; } catch (e) { return url; }
}

function parseM3U(text, base) {
  if (typeof text !== "string") return [];
  const entries = [];
  const lines = text.replace(/^\uFEFF+/, "").split(/\r\n|\r|\n/);
  let meta = null;
  let pendingGroup = "";
  let pendingVlc = null;
  let pendingKodi = null;
  for (const raw of lines) {
    const line = raw.replace(/^\uFEFF+/, "").trim();
    if (!line) continue;
    if (/^#EXTINF:/i.test(line)) {
      meta = parseExtinf(line);
      pendingVlc = null;
      pendingKodi = null;
    } else if (/^#EXTGRP:/i.test(line)) {
      pendingGroup = line.slice(line.indexOf(":") + 1).trim();
    } else if (/^#EXTVLCOPT:/i.test(line)) {
      if (!pendingVlc) pendingVlc = {};
      const body = line.slice(line.indexOf(":") + 1);
      const eq = body.indexOf("=");
      if (eq > 0) pendingVlc[body.slice(0, eq).trim().toLowerCase()] = body.slice(eq + 1).trim();
    } else if (/^#KODIPROP:/i.test(line)) {
      if (!pendingKodi) pendingKodi = {};
      const body = line.slice(line.indexOf(":") + 1);
      const eq = body.indexOf("=");
      if (eq > 0) pendingKodi[body.slice(0, eq).trim().toLowerCase()] = body.slice(eq + 1).trim();
    } else if (line.startsWith("#") || line.startsWith(";")) {
      // comments and other tags ignored (KODI/EXTVLCOPT between EXTINF and
      // the URL line must not clear meta, so only #-lines fall here and
      // meta/pending* survive except on the next EXTINF or URL)
    } else {
      const url = resolveUrl(line, base);
      if (!/^https?:\/\//i.test(url)) continue;
      entries.push({
        name: meta && meta.name ? meta.name : guessName(url),
        url,
        group: (meta ? meta.group : "") || pendingGroup || "",
        logo: meta ? meta.logo : "",
        tvgId: meta ? meta.tvgId : "",
        duration: meta ? (meta.duration || "-1") : "-1",
        vlc: pendingVlc || null,
        kodi: pendingKodi || null
      });
      meta = null;
      pendingVlc = null;
      pendingKodi = null;
    }
  }
  return entries;
}

function parseExtinf(line) {
  // #EXTINF:-1 tvg-id="..." tvg-logo="..." group-title="...",Channel Name
  // The name separator is the first comma outside quotes; names may contain commas.
  const rest = line.slice(line.indexOf(":") + 1);
  let comma = -1, inQ = "", escaped = false;
  for (let i = 0; i < rest.length; i++) {
    const c = rest[i];
    if (escaped) { escaped = false; continue; }
    if (c === "\\" && inQ) { escaped = true; continue; }
    if (c === '"' || c === "'") {
      if (!inQ) inQ = c;
      else if (inQ === c) inQ = "";
    } else if (c === "," && !inQ) { comma = i; break; }
  }
  const head = comma >= 0 ? rest.slice(0, comma) : rest;
  const name = comma >= 0 ? rest.slice(comma + 1).trim() : "";
  const attrs = {};
  const attrRe = /([A-Za-z0-9_-]+)\s*=\s*(?:"((?:\\.|[^"\\])*)"|'([^']*)'|([^\s,]+))/g;
  let m;
  while ((m = attrRe.exec(head)) !== null) {
    const v = m[2] !== undefined ? m[2].replace(/\\"/g, '"') : (m[3] !== undefined ? m[3] : (m[4] || ""));
    attrs[m[1].toLowerCase()] = v;
  }
  const durTok = head.trim().split(/\s+/)[0] || "";
  const duration = /^-?\d+$/.test(durTok) ? durTok : "-1";
  return {
    name: name || attrs["tvg-name"] || "",
    group: attrs["group-title"] || "",
    logo: attrs["tvg-logo"] || "",
    tvgId: attrs["tvg-id"] || "",
    duration
  };
}

function guessName(url) {
  try {
    const u = new URL(url);
    const parts = u.pathname.split("/").filter(Boolean);
    if (!parts.length) return u.hostname;
    const last = parts[parts.length - 1];
    let decoded = last;
    try { decoded = decodeURIComponent(last); } catch (e) { /* bad %-escape: keep raw */ }
    return decoded.replace(/\.[a-z0-9]+$/i, "") || u.hostname;
  } catch (e) {
    return url;
  }
}

function isDashUrl(url, entry) {
  if (entry && entry.kodi && /mpd|dash/i.test(entry.kodi["inputstream.adaptive.manifest_type"] || "")) return true;
  return /\.mpd([?#]|$)/i.test(url);
}

function isHlsUrl(url) {
  return /\.m3u8([?#]|$)/i.test(url);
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
// Keyless public proxies, GET-only chain (cors.dev anonymous is
// GET/HEAD-only, 6 MiB cap; allorigins.dev/raw serves tokenized
// DASH manifests cors.dev 403s; api.codetabs.com was shut down in
// 2026 and dropped). Fragments are never sent to an origin, so they
// are stripped before proxying (the proxy would eat them otherwise).
const PROXIES_GET = [
  (u) => "https://proxy.cors.dev/" + u,
  (u) => "https://allorigins.dev/raw/" + u
];

function stripFragment(u) {
  const i = String(u).indexOf("#");
  return i >= 0 ? String(u).slice(0, i) : String(u);
}

function proxyChain(url) {
  const clean = stripFragment(url);
  return PROXIES_GET.map((f) => f(clean));
}

function isIpLiteralUrl(url) {
  try {
    const h = new URL(url).hostname;
    return /^\d{1,3}(\.\d{1,3}){3}$/.test(h) || h.startsWith("[") || /^\d+$/.test(h) || /^0x[0-9a-f]+$/i.test(h);
  } catch (e) { return false; }
}

function sanitizeM3UValue(v) {
  return String(v == null ? "" : v).replace(/["\r\n]/g, "");
}

function exportM3U(entries) {
  const lines = ["#EXTM3U"];
  for (const e of entries) {
    const attrs = [];
    if (e.tvgId) attrs.push(`tvg-id="${sanitizeM3UValue(e.tvgId)}"`);
    if (e.logo) attrs.push(`tvg-logo="${sanitizeM3UValue(e.logo)}"`);
    if (e.group) attrs.push(`group-title="${sanitizeM3UValue(e.group)}"`);
    const dur = /^-?\d+$/.test(String(e.duration || "-1")) ? String(e.duration) : "-1";
    const name = String(e.name || "").replace(/[\r\n]+/g, " ");
    const url = String(e.url || "").replace(/[\r\n]+/g, "");
    lines.push(`#EXTINF:${dur}${attrs.length ? " " + attrs.join(" ") : ""},${name}`);
    if (e.vlc && (e.vlc["http-user-agent"] || e.vlc["http-referrer"])) {
      if (e.vlc["http-user-agent"]) lines.push(`#EXTVLCOPT:http-user-agent=${sanitizeM3UValue(e.vlc["http-user-agent"])}`);
      if (e.vlc["http-referrer"]) lines.push(`#EXTVLCOPT:http-referrer=${sanitizeM3UValue(e.vlc["http-referrer"])}`);
    }
    lines.push(url);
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

function safeLogoSrc(logo) {
  // Logos render as <img src>: inert for javascript:, but keep the
  // network fetches sane (http/https or small data:image only).
  const s = String(logo || "").trim();
  if (/^https?:\/\//i.test(s)) return s;
  if (/^data:image\//i.test(s) && s.length < 200000) return s;
  return "";
}

// ---------- state ----------

function parseJsonSafe(text, fallback) {
  try { return JSON.parse(text); } catch (e) { return fallback; }
}

function asArray(v) { return Array.isArray(v) ? v : []; }

const state = {
  entries: [],
  current: -1,
  favorites: new Set(asArray(parseJsonSafe(storageGet("m3u-favs", "[]"), []))),
  recent: asArray(parseJsonSafe(storageGet("m3u-recent", "[]"), [])),
  fetchHistory: asArray(parseJsonSafe(storageGet("m3u-fetch-history", "[]"), [])).filter((h) => h && typeof h.url === "string"),
  filterText: "",
  filterGroup: "",
  shuffle: false,
  interacted: false,
  autoSkip: true,
  useProxy: storageGet("m3u-proxy", "1") !== "0",
  _triedProxy: false,
  _favOnly: false,
  _recoverAt: 0,
  _netRetryAt: 0,
  _recoverCount: 0,
  _skipChain: 0,
  _skipTimer: null,
  _gen: 0,
  _loadToken: 0,
  _stallRecoveries: 0,
  _lastProgressAt: 0,
  _lastTime: 0,
  _posStateAt: 0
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

function foldText(s) {
  return String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

function visibleEntries() {
  const q = foldText(state.filterText);
  return state.entries.filter((e) => {
    if (state._favOnly && !state.favorites.has(keyOf(e))) return false;
    if (state.filterGroup && (e.group || "Ungrouped") !== state.filterGroup) return false;
    if (!q) return true;
    return foldText(e.name).includes(q) || foldText(e.group).includes(q) || foldText(e.url).includes(q);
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
  const indexOf = new Map(state.entries.map((e, i) => [e, i]));
  let html = "";
  for (const [group, items] of groups) {
    html += `<div class="group-head">${escapeHtml(group)} <span class="group-n">${items.length}</span></div>`;
    for (const e of items) {
      const idx = indexOf.get(e);
      const active = idx === state.current ? " active" : "";
      const fav = state.favorites.has(keyOf(e)) ? " fav" : "";
      const logoSrc = safeLogoSrc(e.logo);
      const logo = logoSrc ? `<img class="logo" src="${escapeHtml(logoSrc)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="logo ph"></span>`;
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
  const gen = state._gen;
  p.catch((err) => {
    // A stale play() rejection from a previous channel must not flip
    // the status (or mute) for the channel now playing.
    if (gen !== state._gen) return;
    if (err && err.name === "NotAllowedError") {
      els.video.muted = true;
      const retry = els.video.play();
      if (retry && retry.catch) retry.catch(() => { if (gen === state._gen) setStatus("Tap the video to start playback"); });
      setStatus("Tap anywhere to unmute");
    } else if (err && err.name === "NotSupportedError") {
      setStatus("Format not supported by this browser (codec/container) — try another channel");
    } else if (err && err.name === "AbortError") {
      // pause()/src change aborted play(): normal during a channel
      // switch, not an error worth a status line.
    } else {
      setStatus("Could not start playback (format/CORS?)");
    }
  });
}

function levelSupported(level) {
  // hls.js picks the first/highest rendition by default, which on low-end
  // Android devices is often High@L4.x or AC-3 that MSE rejects outright
  // (NotSupportedError). Probe the declared codecs before starting.
  if (!level.videoCodec && !level.audioCodec) return true;
  if (typeof MediaSource === "undefined" || !MediaSource.isTypeSupported) return true;
  if (level.videoCodec && level.audioCodec) {
    // Combined probe first: some MSE stacks accept each codec alone but
    // reject the pair hls.js actually requests.
    if (MediaSource.isTypeSupported(`video/mp4;codecs="${level.videoCodec},${level.audioCodec}"`)) return true;
  }
  if (level.videoCodec && !MediaSource.isTypeSupported(`video/mp4;codecs="${level.videoCodec}"`)) return false;
  if (level.audioCodec && !MediaSource.isTypeSupported(`audio/mp4;codecs="${level.audioCodec}"`)) return false;
  return true;
}

function dashNeedsProxy(entry, url) {
  return state.useProxy && (url !== entry.url || isMixedContent(entry.url) || isIpLiteralUrl(entry.url));
}

function playDash(entry, url) {
  if (typeof dashjs === "undefined") {
    setStatus("DASH library failed to load — check connection and reload");
    return;
  }
  requireProxyNotice(entry, url);
  dashPlayer = dashjs.MediaPlayer().create();
  const myDash = dashPlayer;
  // Settings and the request interceptor must be in place BEFORE
  // initialize() starts the manifest load, or the first request races
  // ahead of the rewrite. dash.js 5: addRequestInterceptor(request) ->
  // Promise<request>; older 4.x: getRequestInterceptor(sync). Probe both.
  try {
    dashPlayer.updateSettings({
      streaming: {
        retryPartialSegments: true,
        // Bounded buffers (defaults keep 60s+ back-buffer): on a
        // low-RAM phone that is where MSE QuotaExceeded stalls come
        // from. Smaller back-buffer + modest forward target.
        buffer: {
          fastSwitchEnabled: true,
          bufferToKeep: 20,
          bufferTimeDefault: 18,
          bufferTimeAtTopQuality: 30,
          initialBufferLevel: 2
        },
        // Short manifest budget so a dead/blocked MPD fails fast into
        // proxy retry instead of hanging ~10s+ per attempt.
        manifestRequestTimeout: 8000,
        fragmentRequestTimeout: 20000,
        retryIntervals: { MPD: 1000, IndexSegment: 1000, BaseSegment: 1000, SegmentBase: 1000, VirtualSegment: 1000 },
        retryAttempts: { MPD: 2, IndexSegment: 2, BaseSegment: 2, SegmentBase: 2, VirtualSegment: 2 },
        errors: { recoverAttempts: { mediaErrorDecode: 3 } },
        utcSynchronization: { enableBackgroundSyncAfterSegmentDownloadError: true }
      },
      debug: { logLevel: dashjs.Debug ? dashjs.Debug.LOG_LEVEL_WARNING : undefined }
    });
  } catch (e) { /* older dash.js: settings shape differs, defaults are fine */ }
  if (dashNeedsProxy(entry, url)) {
    const segProxy = PROXIES_GET[1];
    const rewrite = (request) => {
      try {
        const u = new URL(request.url);
        if (u.protocol === "http:" && u.origin.slice(0, 9) !== "https://") {
          if (isIpLiteralUrl(request.url) || isMixedContent(request.url)) {
            request.url = segProxy(stripFragment(request.url));
          }
        }
      } catch (e) { /* leave URL untouched */ }
      return request;
    };
    if (typeof dashPlayer.addRequestInterceptor === "function") {
      dashPlayer.addRequestInterceptor((req) => Promise.resolve(rewrite(req)));
    } else if (typeof dashPlayer.getRequestInterceptor === "function") {
      dashPlayer.getRequestInterceptor(rewrite);
    }
  }
  dashPlayer.initialize(els.video, url, true);
  const myGen = state._gen;
  dashPlayer.on(dashjs.MediaPlayer.events.PLAYBACK_METADATA_LOADED, () => {
    if (myDash !== dashPlayer || myGen !== state._gen) return;
    attemptPlay();
  });
  dashPlayer.on(dashjs.MediaPlayer.events.ERROR, (e) => {
    if (myDash !== dashPlayer || myGen !== state._gen) return;
    const code = e && e.error ? e.error.code : "";
    const msg = e && e.error ? (e.error.message || "") : "";
    const errors = (typeof dashjs !== "undefined" && dashjs.MediaPlayer && dashjs.MediaPlayer.errors) || {};
    const isManifestFailure = code === errors.MANIFEST_LOADER_LOADING_FAILURE_ERROR_CODE ||
               code === errors.MANIFEST_LOADER_PARSING_FAILURE_ERROR_CODE ||
               code === errors.DOWNLOAD_ERROR_ID_MANIFEST_CODE ||
               /manifest/i.test(String(msg));
    const isSegmentFailure = code === errors.DOWNLOAD_ERROR_ID_SEGMENT_CODE ||
               code === errors.FRAGMENT_LOADER_LOADING_FAILURE_ERROR_CODE ||
               /download|segment|network|404|403|timeout/i.test(String(msg));
    const isCodecFailure = code === errors.MEDIASOURCE_TYPE_UNSUPPORTED_CODE ||
        code === errors.CAPABILITY_MEDIASOURCE_ERROR_CODE ||
        /capabilit|codec|notsupported/i.test(String(msg));
    const isDrmFailure = code === errors.PROTECTION_KEY_ERROR_CODE_CODE ||
        code === errors.PROTECTION_LICENSE_REQUEST_ERROR_CODE ||
        /drm|widevine|fairplay|license|key.system/i.test(String(msg));
    if (isDrmFailure) {
      failCurrent("DRM-protected stream — this browser player cannot play it");
      return;
    }
    if (isCodecFailure) {
      failCurrent("This DASH stream uses a codec this browser can't decode");
      return;
    }
    // Manifest or segment load failures: walk the proxy chain first.
    // dash.js keeps its own retryAttempts, so by the time ERROR fires
    // the direct path is exhausted; proxying is the only lever left.
    if ((isManifestFailure || isSegmentFailure) && retryWithProxy(entry)) return;
    if (isManifestFailure) {
      failCurrent("DASH manifest failed to load (" + (msg || code) + ")");
    } else if (isSegmentFailure) {
      failCurrent("DASH segment failed to load (" + (msg || code) + ")");
    } else {
      failCurrent("DASH playback error" + (msg ? ": " + msg : ""));
    }
  });
}

function requireProxyNotice(entry, url) {
  if (state.useProxy && url && entry && url !== entry.url) {
    setStatus("Playing via public proxy — stream URL is visible to the proxy operator");
  }
}

function retryWithProxy(entry) {
  // Walk the proxy chain when the direct URL is unreachable
  // (mixed-content block, CORS, or IP-literal host). Direct first
  // always: domain http:// streams auto-upgrade in Chrome anyway.
  // Each step advances one proxy; exhausting the chain gives up.
  // CORS failures on https:// streams also walk the chain: a missing
  // Access-Control-Allow-Origin header is the common IPTV case.
  if (!state.useProxy) return false;
  if (entry && entry.vlc && (entry.vlc["http-user-agent"] || entry.vlc["http-referrer"])) return false;
  const chain = proxyChain(entry.url);
  const idx = state._proxyIdx || 0;
  if (idx >= chain.length) return false;
  state._proxyIdx = idx + 1;
  state._triedProxy = true;
  setStatus(`Direct playback failed — retrying via proxy ${idx + 1}/${chain.length}… (URL visible to proxy operator)`);
  play(entry, state.current, chain[idx]);
  return true;
}

function play(entry, idx, urlOverride) {
  state.current = idx;
  // Generation token: every play() invalidates callbacks (play()
  // rejections, hls/dash error handlers, failCurrent timers) captured
  // by the previous channel, so a dying stream can't fail the new one.
  state._gen++;
  if (state._skipTimer) { clearTimeout(state._skipTimer); state._skipTimer = null; }
  if (!urlOverride) { state._triedProxy = false; state._proxyIdx = 0; state._recoverCount = 0; state._recoverAt = 0; state._netRetryAt = 0; state._stallRecoveries = 0; }
  const url = urlOverride || entry.url;
  stopPlayback();
  els.video.removeAttribute("src");
  requireProxyNotice(entry, url);
  if (entry.vlc && (entry.vlc["http-user-agent"] || entry.vlc["http-referrer"])) {
    setStatus("This stream needs a custom User-Agent/Referer — a browser player cannot send those, so it will likely fail. Direct playback only.");
  }
  if (isDashUrl(url, entry) || (entry.kodi && /mpd|dash/i.test(entry.kodi["inputstream.adaptive.manifest_type"] || ""))) {
    playDash(entry, url);
    els.stage.classList.add("playing");
    pushRecent(entry);
    renderList();
    renderRecent();
    renderNow();
    return;
    }
  const isHls = isHlsUrl(url);
  const canNative = els.video.canPlayType("application/vnd.apple.mpegurl");
  if (isHls && !canNative && typeof Hls !== "undefined") {
    // When the manifest came through a proxy (or the stream is
    // http/IP-literal on an https page), hls.js fetches child
    // playlists and segments at their absolute URLs directly and
    // re-hits the same block. Rewrite every proxied-mode request
    // through the working proxy via a custom loader (xhrSetup
    // cannot re-open a request; the loader subclasses XHRLoader).
    let hlsLoader = undefined;
    if (dashNeedsProxy(entry, url) || state._triedProxy) {
      const segProxy = PROXIES_GET[1];
      if (Hls.DefaultConfig && Hls.DefaultConfig.loader) {
        const BaseLoader = Hls.DefaultConfig.loader;
        hlsLoader = class extends BaseLoader {
          load(context, config, callbacks) {
            const u = context && context.url ? String(context.url) : "";
            if (u && /^http:\/\//i.test(u) && !/^https:\/\/proxy\.cors\.dev\//i.test(u) && !/^https:\/\/allorigins\.dev\//i.test(u) && (isMixedContent(u) || isIpLiteralUrl(u))) {
              context.url = segProxy(stripFragment(u));
            }
            return super.load(context, config, callbacks);
          }
        };
      }
    }
    const hlsConfig = {
      enableWorker: true,
      capLevelToPlayerSize: true,
      capLevelOnFPSDrop: true,
      ignoreDevicePixelRatio: true,
      maxBufferLength: 30,
      // Bounded MSE buffers: default backBufferLength is Infinity,
      // which on low-RAM Android ends in QuotaExceeded/buffer-full
      // stalls. 90s demo default is the known-safe value; cap bytes
      // too so a high-bitrate ladder can't balloon memory.
      backBufferLength: 90,
      maxMaxBufferLength: 180,
      maxBufferSize: 32 * 1000 * 1000,
      startLevel: 0,
      // Explicit load policies (hls.js 1.6+): short manifest/playlist
      // budgets so a dead stream fails fast into proxy retry instead
      // of burning the default retry ladder. Frag budget stays roomy.
      manifestLoadPolicy: { default: { maxTimeToFirstByteMs: 8000, maxLoadTimeMs: 15000, timeoutRetry: { maxNumRetry: 1, retryDelayMs: 500, maxRetryDelayMs: 2000 }, errorRetry: { maxNumRetry: 1, retryDelayMs: 500, maxRetryDelayMs: 2000 } } },
      playlistLoadPolicy: { default: { maxTimeToFirstByteMs: 8000, maxLoadTimeMs: 15000, timeoutRetry: { maxNumRetry: 1, retryDelayMs: 500, maxRetryDelayMs: 2000 }, errorRetry: { maxNumRetry: 1, retryDelayMs: 500, maxRetryDelayMs: 2000 } } },
      fragLoadPolicy: { default: { maxTimeToFirstByteMs: 10000, maxLoadTimeMs: 120000, timeoutRetry: { maxNumRetry: 2, retryDelayMs: 500, maxRetryDelayMs: 4000 }, errorRetry: { maxNumRetry: 2, retryDelayMs: 1000, maxRetryDelayMs: 8000 } } }
    };
    if (hlsLoader) hlsConfig.loader = hlsLoader;
    hls = new Hls(hlsConfig);
    const myHls = hls;
    hls.loadSource(url);
    hls.attachMedia(els.video);
    const myGen = state._gen;
    hls.on(Hls.Events.MANIFEST_PARSED, (_evt, data) => {
      if (myHls !== hls || myGen !== state._gen) return;
      const levels = (data && data.levels) || [];
      if (levels.length) {
        // Start on the lowest rendition this device's MSE accepts;
        // hls.js would otherwise pick one it may reject. Levels are
        // in manifest order (usually ascending bandwidth).
        let start = levels.findIndex(levelSupported);
        if (start < 0) start = 0;
        myHls.startLevel = start;
        myHls.currentLevel = start;
      }
      attemptPlay();
    });
    hls.on(Hls.Events.ERROR, (_evt, data) => {
      if (myHls !== hls || myGen !== state._gen) return;
      // hls.js self-recovers non-fatal errors (frag retries per the
      // LoadPolicies, buffer-full by shrinking, gap-controller
      // nudges). Acting on non-fatal events fights that machinery
      // and causes the double-recovery loops seen in the wild.
      if (!data || !data.fatal) return;
      const type = data.type || "";
      const details = data.details || "";
      if (details === "MANIFEST_INCOMPATIBLE_CODECS" || details === "MANIFEST_NO_CODECS" || details.includes("MANIFEST_INCOMPATIBLE")) {
        failCurrent("No rendition this browser can decode");
        return;
      }
      if (type === Hls.ErrorTypes.KEY_SYSTEM_ERROR || /KEY_LOAD|EME|LICENSE|KEY_SYSTEM/i.test(details)) {
        failCurrent("DRM-protected stream — this browser player cannot play it");
        return;
      }
      const now = Date.now();
      if (type === Hls.ErrorTypes.MEDIA_ERROR) {
        // Fatal buffer stalls (gap-controller exhausted its nudges)
        // and decode errors share the bounded recovery budget:
        // recover -> swapAudioCodec -> level step-down -> fail.
        const levels = myHls.levels || [];
        const canRecover = now - state._recoverAt > 5000 && state._recoverCount < 3;
        if (canRecover) {
          state._recoverAt = now;
          state._recoverCount++;
          setStatus("Recovering stream…");
          if (state._recoverCount === 2 && typeof myHls.swapAudioCodec === "function") {
            try { myHls.swapAudioCodec(); } catch (e) { /* older hls.js */ }
          }
          try { myHls.recoverMediaError(); } catch (e) { /* give up below */ }
          return;
        }
        if (myHls.currentLevel > 0) {
          let next = myHls.currentLevel - 1;
          while (next > 0 && !levelSupported(levels[next])) next--;
          myHls.currentLevel = next;
          myHls.startLevel = next;
          state._recoverCount = 0;
          setStatus("Switching to a compatible quality level…");
          return;
        }
        failCurrent("Stream error: " + (details || "media error"));
        return;
      }
      if (type === Hls.ErrorTypes.NETWORK_ERROR) {
        // hls.js already exhausts its load retries before going fatal;
        // restart loading once, then try the proxy, then give up.
        // Separate timestamp from media recovery so the paths do not
        // suppress each other.
        if (now - state._netRetryAt > 5000) {
          state._netRetryAt = now;
          setStatus("Retrying stream…");
          try { myHls.startLoad(); } catch (e) { /* destroyed */ }
          return;
        }
        if (retryWithProxy(entry)) return;
        failCurrent("Stream unreachable: " + (details || "network error"));
        return;
      }
      if (type === Hls.ErrorTypes.KEY_SYSTEM_ERROR) {
        failCurrent("DRM-protected stream — this browser player cannot play it");
        return;
      }
      failCurrent("Stream error: " + (details || "fatal"));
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
let wakeLockPending = false;
let watchdogTimer = null;

async function acquireWakeLock() {
  if (!("wakeLock" in navigator) || wakeLock || wakeLockPending) return;
  if (document.visibilityState !== "visible") return;
  wakeLockPending = true;
  try {
    const lock = await navigator.wakeLock.request("screen");
    wakeLock = lock;
    lock.addEventListener("release", () => {
      if (wakeLock === lock) wakeLock = null;
      // The OS can release the lock while the tab stays visible
      // (battery saver, timeout): re-acquire after a beat, unless
      // playback stopped meanwhile (paused/ended check below).
      if (document.visibilityState === "visible" && !els.video.paused && !els.video.ended && !wakeLock) {
        setTimeout(acquireWakeLock, 1000);
      }
    });
  } catch (e) { wakeLock = null; } finally { wakeLockPending = false; }
}

async function releaseWakeLock() {
  if (!wakeLock) return;
  const lock = wakeLock;
  wakeLock = null;
  try { await lock.release(); } catch (e) {}
}

function bufferedAhead() {
  // Seconds buffered from the playhead (0 if none / API unavailable).
  try {
    const b = els.video.buffered;
    const t = els.video.currentTime || 0;
    for (let i = 0; i < b.length; i++) {
      if (t >= b.start(i) && t <= b.end(i)) return b.end(i) - t;
    }
  } catch (e) { /* buffered ranges can throw mid-teardown */ }
  return 0;
}

function recoverFromStall(reason) {
  // Recovery ladder (bounded): 1) nudge over a buffer hole when data
  // is buffered just ahead, 2) restart the loader (hls) / resume
  // play (native/DASH), 3) fail into the proxy/auto-skip chain.
  if (state._stallRecoveries >= 3) {
    failCurrent(reason);
    return;
  }
  state._stallRecoveries++;
  const ahead = bufferedAhead();
  setStatus("Stream stalled — recovering…");
  if (ahead > 0.1) {
    try { els.video.currentTime = (els.video.currentTime || 0) + ahead + 0.1; } catch (e) { /* seek can throw while MSE resets */ }
  }
  if (hls) {
    try { hls.startLoad(); } catch (e) { /* destroyed mid-recovery */ }
  } else if (els.video.paused && !els.video.ended) {
    attemptPlay();
  }
  state._lastProgressAt = Date.now();
}

function startWatchdog() {
  stopWatchdog();
  state._lastTime = els.video.currentTime || 0;
  state._lastProgressAt = Date.now();
  state._stallRecoveries = 0;
  watchdogTimer = setInterval(() => {
    if (els.video.paused || els.video.ended || els.video.seeking) { state._lastTime = els.video.currentTime || 0; state._lastProgressAt = Date.now(); return; }
    const t = els.video.currentTime || 0;
    if (Math.abs(t - state._lastTime) > 0.25) {
      state._lastTime = t;
      state._lastProgressAt = Date.now();
      state._stallRecoveries = 0;
      state._skipChain = 0;
      if (els.status.textContent.startsWith("Skipping dead stream")) setStatus("");
    } else if (Date.now() - state._lastProgressAt > 12000) {
      recoverFromStall("Stream stalled (no progress for 12s)");
    }
  }, 3000);
}

function stopWatchdog() {
  if (watchdogTimer) { clearInterval(watchdogTimer); watchdogTimer = null; }
}

function failCurrent(reason) {
  // Idempotent per generation: repeated fatal signals for one dead
  // stream (hls ERROR + video error + watchdog) must not schedule
  // multiple skip timers or burn the skip budget multiple times.
  if (state._failedGen === state._gen) return;
  state._failedGen = state._gen;
  setStatus(reason);
  stopPlayback();
  releaseWakeLock();
  if (state.autoSkip && state.entries.length > 1) {
    state._skipChain++;
    if (state._skipChain <= state.entries.length) {
      setStatus(reason + " — skipping to next channel…");
      const gen = state._gen;
      if (state._skipTimer) clearTimeout(state._skipTimer);
      state._skipTimer = setTimeout(() => {
        state._skipTimer = null;
        if (gen !== state._gen) return;
        step(1);
      }, 600);
      return;
    }
  }
  state._skipChain = 0;
}

function stopPlayback() {
  if (hls) { try { hls.destroy(); } catch (e) { /* already torn down */ } hls = null; }
  if (dashPlayer) { try { dashPlayer.destroy(); } catch (e) {} dashPlayer = null; }
  stopWatchdog();
  releaseWakeLock();
  try { els.video.pause(); } catch (e) { /* pause during teardown */ }
}

function pushRecent(entry) {
  state.recent = [keyOf(entry), ...state.recent.filter((u) => u !== keyOf(entry))].slice(0, 20);
  saveRecent();
}

function playIndex(idx, userInitiated) {
  const e = state.entries[idx];
  if (!e) return;
  // Auto-skip hops must NOT reset the skip budget, or a playlist of
  // only dead channels loops forever. Only a user pick (or actual
  // playback progress, see the watchdog) resets it.
  if (userInitiated) state._skipChain = 0;
  play(e, idx);
}

function artworkTypeFor(src) {
  const m = /\.(png|jpe?g|webp|svg|gif|bmp|avif)(?:[?#]|$)/i.exec(String(src || ""));
  if (!m) return "";
  const ext = m[1].toLowerCase();
  return ext === "jpg" ? "image/jpeg" : "image/" + ext;
}

function updateMediaSession() {
  if (!("mediaSession" in navigator)) return;
  const e = state.entries[state.current];
  if (!e) { navigator.mediaSession.metadata = null; return; }
  const logoSrc = safeLogoSrc(e.logo);
  const artwork = logoSrc ? [{ src: logoSrc, type: artworkTypeFor(logoSrc) }] : [];
  const meta = { title: e.name, artist: e.group || "M3UonWeb", album: "M3UonWeb", artwork };
  try {
    navigator.mediaSession.metadata = new MediaMetadata(meta);
  } catch (err) {
    // mozilla spec: a bad artwork URL aborts the whole conversion;
    // fall back to metadata without artwork.
    try {
      navigator.mediaSession.metadata = new MediaMetadata({ title: meta.title, artist: meta.artist, album: meta.album });
    } catch (e2) { /* metadata unavailable */ }
  }
}

function updateMediaPositionState() {
  if (!("mediaSession" in navigator) || typeof navigator.mediaSession.setPositionState !== "function") return;
  const v = els.video;
  const d = v.duration;
  // Only finite VOD: live (Infinity/NaN) has no end; setPositionState
  // throws on negative/NaN/zero-rate and position > duration.
  if (!isFinite(d) || !(d > 0)) return;
  const pos = Math.min(Math.max(v.currentTime || 0, 0), d);
  const rate = v.playbackRate || 1;
  if (!isFinite(rate) || rate === 0) return;
  try { navigator.mediaSession.setPositionState({ duration: d, position: pos, playbackRate: rate }); } catch (e) { /* ignore */ }
}

function setupMediaSession() {
  if (!("mediaSession" in navigator)) return;
  const handlers = [
    ["play", () => { state.interacted = true; attemptPlay(); }],
    ["pause", () => els.video.pause()],
    ["previoustrack", () => { state._skipChain = 0; step(-1); }],
    ["nexttrack", () => { state._skipChain = 0; step(1); }]
  ];
  for (const [action, handler] of handlers) {
    try { navigator.mediaSession.setActionHandler(action, handler); } catch (e) {}
  }
  // Seek handlers only make sense for finite VOD; registering them for
  // live streams surfaces broken seek controls on Android. Registered
  // once here but guarded per-call; position state is VOD-only too.
  for (const action of ["seekbackward", "seekforward", "seekto"]) {
    try { navigator.mediaSession.setActionHandler(action, null); } catch (e) {}
  }
  els.video.addEventListener("playing", () => {
    navigator.mediaSession.playbackState = "playing";
    state._recoverCount = 0;
    state._stallRecoveries = 0;
    // Real progress also satisfies the fail-idempotency guard
    // conceptually; a fresh playing event re-arms the watchdog.
    startWatchdog();
    acquireWakeLock();
    updateMediaPositionState();
  });
  els.video.addEventListener("pause", () => {
    navigator.mediaSession.playbackState = "paused";
    releaseWakeLock();
    updateMediaPositionState();
  });
  els.video.addEventListener("loadedmetadata", updateMediaPositionState);
  els.video.addEventListener("timeupdate", () => {
    // Throttle: position-state writes are cheap but timeupdate is ~4Hz.
    const now = Date.now();
    if (!state._posStateAt || now - state._posStateAt >= 1000) {
      state._posStateAt = now;
      updateMediaPositionState();
    }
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
  // New playlist supersedes any in-flight URL fetch and any pending
  // auto-skip from the old list.
  state._loadToken++;
  if (state._loadAbort) { try { state._loadAbort.abort(); } catch (e) {} state._loadAbort = null; }
  if (state._skipTimer) { clearTimeout(state._skipTimer); state._skipTimer = null; }
  state.entries = entries;
  state._skipChain = 0;
  state.current = -1;
  state.filterGroup = "";
  state.filterText = "";
  state._favOnly = false;
  els.search.value = "";
  renderGroups();
  renderList();
  renderRecent();
  renderNow();
  stopPlayback();
  els.video.removeAttribute("src");
  els.stage.classList.remove("playing");
  setStatus(entries.length ? `${label}: ${entries.length} channels loaded` : "No channels found in that playlist");
  if (entries.length) playIndex(0, true);
}

function loadFromText(text, label, base) {
  loadEntries(parseM3U(text, base), label || "Playlist");
}

const MAX_PLAYLIST_BYTES = 20 * 1024 * 1024;

async function fetchPlaylistWithCap(target, outerSignal) {
  // Per-attempt timeout + body cap: a hung proxy or a hostile URL
  // returning gigabytes must not strand the load loop or OOM the tab.
  // The outer signal aborts when a newer load supersedes this one.
  let timeoutSignal = undefined;
  try { timeoutSignal = AbortSignal.timeout(15000); } catch (e) { timeoutSignal = undefined; }
  let signal = outerSignal;
  if (outerSignal && timeoutSignal && typeof AbortSignal.any === "function") {
    try { signal = AbortSignal.any([outerSignal, timeoutSignal]); } catch (e) { signal = outerSignal; }
  } else if (timeoutSignal) {
    signal = timeoutSignal;
  }
  const res = await fetch(target, signal ? { signal } : undefined);
  if (!res.ok) throw new Error("HTTP " + res.status);
  const len = Number(res.headers.get("content-length") || 0);
  if (len > MAX_PLAYLIST_BYTES) throw new Error("playlist too large");
  if (res.body && typeof res.body.getReader === "function") {
    const reader = res.body.getReader();
    const chunks = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > MAX_PLAYLIST_BYTES) { try { reader.cancel(); } catch (e) {} throw new Error("playlist too large"); }
      chunks.push(value);
    }
    const buf = new Uint8Array(total);
    let off = 0;
    for (const c of chunks) { buf.set(c, off); off += c.length; }
    return new TextDecoder().decode(buf);
  }
  return await res.text();
}

async function loadFromUrl(url) {
  // Load token: a slow fetch must not clobber a playlist the user
  // already loaded by hand while it was in flight.
  const token = ++state._loadToken;
  state._loadAbort && state._loadAbort.abort && state._loadAbort.abort();
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  state._loadAbort = controller;
  setStatus("Fetching…");
  // fetch() is blockable mixed content: http:// from an https page always
  // fails. Try direct, then proxied, before giving up.
  const attempts = state.useProxy ? [url, ...proxyChain(url)] : [url];
  let lastErr = null;
  for (const target of attempts) {
    if (token !== state._loadToken) return;
    if (controller && controller.signal.aborted) return;
    try {
      const text = await fetchPlaylistWithCap(target, controller ? controller.signal : undefined);
      if (token !== state._loadToken) return;
      pushFetchHistory(url);
      loadFromText(text, "Playlist", url);
      return;
    } catch (err) {
      if (token !== state._loadToken) return;
      lastErr = err;
    }
  }
  if (token !== state._loadToken) return;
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

function handleChanClick(ev) {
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
  if (idx !== state.current) playIndex(idx, true);
}

els.list.addEventListener("click", handleChanClick);
// Recent strip renders the same .chan buttons; wire it too (it was dead).
if (els.recent) els.recent.addEventListener("click", handleChanClick);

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

els.prevBtn.addEventListener("click", () => { state._skipChain = 0; step(-1); });
els.nextBtn.addEventListener("click", () => { state._skipChain = 0; step(1); });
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
  try {
    if (f.size > MAX_PLAYLIST_BYTES) { setStatus("File too large — pick a playlist under 20 MB"); els.fileInput.value = ""; return; }
    loadFromText(await f.text(), f.name);
  } catch (e) {
    setStatus("Could not read that file");
  }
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

let pasteTimer = null;
el("paste-area").addEventListener("input", (ev) => {
  // Debounce: typing a playlist char-by-char must not reload mid-type.
  const v = ev.target.value;
  if (pasteTimer) clearTimeout(pasteTimer);
  pasteTimer = setTimeout(() => {
    if (v.includes("#EXTM3U") || v.includes("http")) loadFromText(v, "Pasted playlist");
  }, 800);
});

document.addEventListener("dragover", (ev) => ev.preventDefault());
document.addEventListener("drop", async (ev) => {
  ev.preventDefault();
  const f = ev.dataTransfer.files && ev.dataTransfer.files[0];
  if (!f) return;
  try {
    if (f.size > MAX_PLAYLIST_BYTES) { setStatus("File too large — pick a playlist under 20 MB"); return; }
    loadFromText(await f.text(), f.name);
  } catch (e) {
    setStatus("Could not read that file");
  }
});

document.addEventListener("keydown", (ev) => {
  const t = ev.target;
  if (t === els.search || t === els.urlInput || t === el("paste-area")) return;
  if (t && typeof t === "object" && (t.tagName === "SELECT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
  if (ev.key === "ArrowRight") { state._skipChain = 0; step(1); }
  else if (ev.key === "ArrowLeft") { state._skipChain = 0; step(-1); }
  else if (ev.key === " ") {
    ev.preventDefault();
    if (els.video.paused) attemptPlay(); else els.video.pause();
  }
});

els.video.addEventListener("error", () => {
  if (state.current < 0) return;
  // Aborted (code 1) during pause/teardown/channel switch is normal
  // noise, not a stream failure. Failing here would skip healthy
  // channels whenever the user zaps quickly.
  const code = els.video.error ? els.video.error.code : 0;
  if (code === 1) return;
  if (code === 3 && hls) {
    // MEDIA_ERR_DECODE: give hls.js a bounded MediaSource reset before
    // skipping (shared budget with the Hls ERROR handler).
    const now = Date.now();
    if (now - state._recoverAt > 5000 && state._recoverCount < 3) {
      state._recoverAt = now;
      state._recoverCount++;
      setStatus("Recovering stream…");
      if (state._recoverCount === 2 && typeof hls.swapAudioCodec === "function") {
        try { hls.swapAudioCodec(); } catch (e) { /* older hls.js */ }
      }
      try { hls.recoverMediaError(); } catch (e) { /* fall through to fail */ }
      return;
    }
  }
  const entry = state.entries[state.current];
  if (entry && (code === 2 || code === 4) && retryWithProxy(entry)) return;
  const hint = code === 2 ? "network error (offline/dead stream, or CORS blocked)"
    : code === 4 ? "source not supported (codec/container, or CORS blocked)"
    : code === 3 ? "decode error (corrupt stream)"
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

function syncPipButton() {
  if (!els.pipBtn) return;
  const supported = "pictureInPictureEnabled" in document && document.pictureInPictureEnabled && typeof els.video.requestPictureInPicture === "function";
  els.pipBtn.disabled = !supported && !document.pictureInPictureElement;
  els.pipBtn.textContent = document.pictureInPictureElement ? "⧉ Exit PiP" : "⧉ PiP";
}
if (els.pipBtn) els.pipBtn.addEventListener("click", async () => {
  if (document.pictureInPictureElement) { document.exitPictureInPicture().catch(() => {}); return; }
  if (!("pictureInPictureEnabled" in document) || !document.pictureInPictureEnabled || typeof els.video.requestPictureInPicture !== "function") {
    setStatus("Picture-in-picture is not available in this browser");
    return;
  }
  if (els.video.readyState < 1) {
    setStatus("Start playback first, then open Picture-in-picture");
    return;
  }
  try {
    await els.video.requestPictureInPicture();
  } catch (err) {
    if (err && err.name === "NotAllowedError") setStatus("Picture-in-picture was blocked — tap the button again");
    else if (err && err.name === "InvalidStateError") setStatus("Picture-in-picture needs the video to be playing first");
    else setStatus("Picture-in-picture not available for this stream");
  }
});
document.addEventListener("enterpictureinpicture", syncPipButton, true);
document.addEventListener("leavepictureinpicture", syncPipButton, true);
els.video.addEventListener("loadedmetadata", syncPipButton);
els.video.addEventListener("canplay", syncPipButton);
syncPipButton();

let exportUrl = null;
if (els.exportBtn) els.exportBtn.addEventListener("click", () => {
  if (!state.entries.length) { setStatus("No playlist loaded to export"); return; }
  const blob = new Blob([exportM3U(state.entries)], { type: "audio/x-mpegurl" });
  const a = document.createElement("a");
  const url = URL.createObjectURL(blob);
  exportUrl = url;
  a.href = url;
  a.download = "playlist.m3u";
  a.click();
  // Revoke after the click has had time to start the download; a
  // second export revokes the previous URL immediately.
  setTimeout(() => { if (exportUrl === url) { URL.revokeObjectURL(url); exportUrl = null; } }, 2000);
});

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && !els.video.paused && !els.video.ended) acquireWakeLock();
});

window.addEventListener("pagehide", () => { releaseWakeLock(); });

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
  // Self-heal a stuck waiting worker: a new version that installed
  // but can't activate (old tab still open) is asked to activate so
  // the next navigation gets the fresh shell instead of stale cache.
  // One controllerchange reload max, never a loop.
  let swReloaded = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (swReloaded) return;
    swReloaded = true;
    // Only reload into the new shell when it is not the first install
    // (controller was null before). sessionStorage guards refresh loops.
    let seen = "";
    try { seen = sessionStorage.getItem("m3u-sw-reload") || ""; } catch (e) { seen = ""; }
    if (seen === location.pathname) return;
    try { sessionStorage.setItem("m3u-sw-reload", location.pathname); } catch (e) {}
    location.reload();
  });
  navigator.serviceWorker.ready.then((reg) => {
    const askWaiting = () => {
      const waiting = reg.waiting;
      if (waiting) {
        try { waiting.postMessage({ type: "SKIP_WAITING" }); } catch (e) { /* older SW */ }
      }
    };
    if (reg.waiting) askWaiting();
    reg.addEventListener && reg.addEventListener("updatefound", () => {
      const nw = reg.installing;
      if (!nw) return;
      nw.addEventListener("statechange", () => { if (nw.state === "installed") askWaiting(); });
    });
    // Periodic freshness check (mobile tabs can sit for days).
    let lastCheck = Date.now();
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && Date.now() - lastCheck > 30 * 60 * 1000) {
        lastCheck = Date.now();
        reg.update().catch(() => {});
      }
    });
  }).catch(() => {});
}
