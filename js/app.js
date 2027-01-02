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
      // pendingVlc/pendingKodi deliberately survive the tag: some
      // generators emit #EXTVLCOPT/#KODIPROP above the EXTINF, and
      // they belong to the entry the URL line is about to push. They
      // are cleared after each URL, so they still can't leak across
      // entries.
      meta = parseExtinf(line);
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
      // the URL line must not clear meta, so only #-lines fall here;
      // meta/pending* are cleared once the URL line pushes an entry)
    } else {
      const url = resolveUrl(line, base);
      if (!/^https?:\/\//i.test(url)) continue;
      entries.push({
        name: meta && meta.name ? meta.name : guessName(url),
        url,
        group: (meta ? meta.group : "") || pendingGroup || "",
        logo: meta ? meta.logo : "",
        tvgId: meta ? meta.tvgId : "",
        chno: meta ? meta.chno : "",
        duration: meta ? (meta.duration || "-1") : "-1",
        vlc: pendingVlc || null,
        kodi: pendingKodi || null
      });
      meta = null;
      // #EXTGRP belongs to one entry only (the spec's "next URL");
      // clearing it here stops it leaking into later group-less rows.
      pendingGroup = "";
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
    chno: attrs["tvg-chno"] || attrs["ch-number"] || "",
    duration
  };
}

function channelNo(entry, index) {
  const raw = entry && entry.chno != null ? String(entry.chno).trim() : "";
  return raw || String((Number(index) || 0) + 1);
}

function streamFormat(url, entry) {
  const kind = streamKind(url, entry);
  if (kind === "dash") return "DASH";
  if (kind === "hls") return "HLS";
  if (kind === "mpegts") return "MPEG-TS";
  if (kind === "flv") return "FLV";
  if (kind === "media") return "MEDIA";
  return "STREAM";
}

function streamVodLabel(entry) {
  const d = Number(entry && entry.duration);
  return Number.isFinite(d) && d > 0 ? "VOD" : "LIVE";
}

function sleepRemainingMs(until, now) {
  const u = Number(until) || 0;
  const n = now == null ? Date.now() : Number(now);
  return u > n ? u - n : 0;
}

function formatSleepLeft(ms) {
  const mins = Math.ceil(Math.max(0, Number(ms) || 0) / 60000);
  if (!mins) return "";
  const h = Math.floor(mins / 60), m = mins % 60;
  return h ? h + "h" + (m ? " " + m + "m" : "") : m + "m";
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

function unwrapProxiedUrl(url) {
  const s = String(url || "");
  if (/^https:\/\/proxy\.cors\.dev\//i.test(s)) return s.slice("https://proxy.cors.dev/".length);
  try {
    const u = new URL(s);
    if ((u.hostname === "api.allorigins.win" || u.hostname === "allorigins.win") && u.pathname.startsWith("/raw")) {
      const raw = u.searchParams.get("url");
      if (raw) return raw;
    }
  } catch (e) { /* not a URL */ }
  return s;
}

const MEDIA_EXT_KIND = {
  m3u8: "hls", mpd: "dash", ts: "mpegts", m2ts: "mpegts", mts: "mpegts",
  flv: "flv", mp4: "media", m4v: "media", webm: "media", ogg: "media",
  ogv: "media", mov: "media", m4a: "media", mp3: "media", aac: "media",
  oga: "media", flac: "media", wav: "media", opus: "media"
};

function urlPathExtension(url) {
  const clean = unwrapProxiedUrl(url);
  let path = clean;
  try { path = new URL(clean).pathname; } catch (e) { path = clean.split(/[?#]/)[0]; }
  const m = /\.([a-z0-9]+)$/i.exec(path);
  return m ? m[1].toLowerCase() : "";
}

function mediaKindFromExt(ext) {
  return MEDIA_EXT_KIND[String(ext || "").toLowerCase()] || "";
}

function hasTrustedMediaPath(url) {
  return !!mediaKindFromExt(urlPathExtension(url));
}

function queryStreamHint(url) {
  // Query declarations only break ties when the path has no media extension
  // (extensionless / .php / .ashx provider URLs); real path extensions win.
  const clean = unwrapProxiedUrl(url);
  let q = "";
  try { q = new URL(clean).search || ""; } catch (e) {
    const i = clean.indexOf("?");
    q = i >= 0 ? clean.slice(i) : "";
  }
  if (!q) return "";
  let text = q.toLowerCase();
  try { text = decodeURIComponent(q).toLowerCase(); } catch (e) { /* keep raw query */ }
  if (/(?:\.mpd|(?:^|[?&_\-=])(?:mpd|dash)(?:$|[&_\-]))/i.test(text)) return "dash";
  if (/(?:\.m3u8|(?:^|[?&_\-=])(?:hls|mpegurl)(?:$|[&_\-]))/i.test(text)) return "hls";
  if (/(?:\.flv|(?:^|[?&_\-=])flv(?:$|[&_\-]))/i.test(text)) return "flv";
  if (/(?:\.(?:ts|m2ts|mts)|(?:^|[?&_\-=])(?:ts|mpegts|m2ts|mts)(?:$|[&_\-]))/i.test(text)) return "mpegts";
  if (/(?:\.(?:mp4|m4v|webm|mov|m4a|mp3|aac|ogg|oga|flac|wav|opus)|(?:^|[?&_\-=])(?:mp4|m4v|webm|mov|m4a|mp3|aac|ogg|oga|flac|wav|opus)(?:$|[&_\-]))/i.test(text)) return "media";
  return "";
}

function kodiManifestKind(entry) {
  const t = String((entry && entry.kodi && entry.kodi["inputstream.adaptive.manifest_type"]) || "").trim().toLowerCase();
  if (!t) return "";
  if (/mpd|dash/.test(t)) return "dash";
  if (/m3u8|hls/.test(t)) return "hls";
  if (/flv/.test(t)) return "flv";
  if (/mpegts|(^|-)ts($|-)/.test(t)) return "mpegts";
  return "";
}

function streamKind(url, entry) {
  const k = kodiManifestKind(entry);
  if (k) return k;
  const extKind = mediaKindFromExt(urlPathExtension(url));
  if (extKind) return extKind;
  return queryStreamHint(url);
}

function isDashUrl(url, entry) { return streamKind(url, entry) === "dash"; }
function isHlsUrl(url, entry) { return streamKind(url, entry) === "hls"; }
function isMpegtsUrl(url) { return streamKind(url) === "mpegts"; }
function isFlvUrl(url) { return streamKind(url) === "flv"; }
function isDirectMediaUrl(url) { return streamKind(url) === "media"; }

function isLikelyRawTsUrl(url) {
  const s = unwrapProxiedUrl(url).toLowerCase();
  return /\/live\/[^/?#]+\/[^/?#]+\/[^/?#]+/i.test(s) || /\/proxy\/ts\//i.test(s) || /\/ts\/stream\//i.test(s) || /[?&](?:output|output_format|format|type)=(?:ts|mpegts|m2ts)(?:&|$)/i.test(s);
}

// Native HLS is best on Apple WebKit and TV engines; on MSE desktop/Android
// browsers hls.js is more reliable (Chrome 142+ advertises native HLS via
// canPlayType but can fail on some manifests).
function nativeHlsPreferred(ua, nativeHls, hlsOk) {
  if (!nativeHls) return false;
  if (!hlsOk) return true;
  const s = String(ua || "");
  if (/iPhone|iPad|iPod|AppleTV/i.test(s)) return true;
  if (/Macintosh/i.test(s) && !/(Chrome|Chromium|Firefox|Edg|OPR|Android)/i.test(s)) return true;
  return /(?:Tizen|webOS|Web0S|NetCast|HbbTV|SmartTV|Smart-TV|BRAVIA|AFT|Android TV)/i.test(s);
}

function hasTsSyncBytes(bytes) {
  if (!bytes || !bytes.length) return false;
  for (let off = 0; off < 8 && off < bytes.length; off++) {
    if (bytes[off] !== 0x47) continue;
    for (const stride of [188, 192, 204]) {
      if (bytes.length > off + stride && bytes[off + stride] === 0x47) return true;
    }
  }
  return false;
}

// First-bytes probe for extensionless provider URLs (and for query hints
// that may lie): HLS manifest, DASH MPD, MPEG-TS sync, FLV header, or ISO-BMFF/
// WebM/Ogg media. HTML error pages stay unknown instead of reaching a decoder.
function classifyStreamProbe(contentType, bytes) {
  const ct = String(contentType || "").toLowerCase();
  const b = bytes || new Uint8Array(0);
  if (/dash\+xml|application\/mpd/.test(ct)) return "dash";
  if (/mpegurl/.test(ct)) return "hls";
  if (/mp2t|mpeg-?ts/.test(ct)) return "mpegts";
  if (/x-flv|video\/flv/.test(ct)) return "flv";
  if (/text\/html|application\/xhtml|javascript/.test(ct)) return "unknown";
  if (/^(?:video|audio)\//.test(ct)) return "media";
  if (!b.length) return "unknown";
  let head = "";
  for (let i = 0; i < Math.min(96, b.length); i++) head += String.fromCharCode(b[i]);
  const trimmed = head.replace(/^\uFEFF+/, "").trimStart();
  if (/^#EXTM3U/i.test(trimmed) || /^#EXT/i.test(trimmed)) return "hls";
  if (/<MPD\b/i.test(trimmed)) return "dash";
  if (b.length >= 3 && b[0] === 0x46 && b[1] === 0x4c && b[2] === 0x56) return "flv";
  if (hasTsSyncBytes(b)) return "mpegts";
  if (b.length >= 8 && b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) return "media";
  if (b.length >= 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return "media";
  if (b.length >= 4 && b[0] === 0x4f && b[1] === 0x67 && b[2] === 0x67 && b[3] === 0x53) return "media";
  return "unknown";
}

function isHlsKeyLoadFailure(details) {
  return /key.?load|key_?not_?found/i.test(String(details || ""));
}

function isHlsDrmFailure(type, details) {
  return type === "keySystemError" || /key_?system|WIDEVINE|FAIRPLAY|PLAYREADY|DRM/i.test(String(details || ""));
}

function isDashDrmFailure(code, msg, errors) {
  const e = errors || {};
  const hasCode = code !== undefined && code !== null && code !== "";
  const byCode = hasCode && (
    (e.CAPABILITY_MEDIAKEYS_ERROR_CODE !== undefined && code === e.CAPABILITY_MEDIAKEYS_ERROR_CODE) ||
    (e.NO_SUPPORTED_KEY_IDS !== undefined && code === e.NO_SUPPORTED_KEY_IDS));
  return byCode || /^(drm:|the key system|an error occurred in a multi-device)|key\s*system|widevine|fairplay|playready/i.test(String(msg || ""));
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
// Keyless public proxies, GET-only chain. cors.dev anonymous: 600 req/min,
// 6 MiB, 30s upstream, GET/HEAD; allorigins.win/raw?url= is the intermittent
// community fallback (encoded URL). Fragments are stripped before proxying.
const PROXIES_GET = [
  (u) => "https://proxy.cors.dev/" + u,
  (u) => "https://api.allorigins.win/raw?url=" + encodeURIComponent(u)
];

function isProxiedUrl(url) {
  return /^https:\/\/proxy\.cors\.dev\//i.test(url) || /^https:\/\/api\.allorigins\.win\/raw\?url=/i.test(url);
}

function activeProxyFor(entry, url) {
  if (!state.useProxy) return null;
  const chain = proxyChain(entry.url);
  const clean = stripFragment(entry.url);
  if (url && url !== entry.url) {
    const idx = (state._proxyIdx || 1) - 1;
    if (idx >= 0 && idx < chain.length && chain[idx](clean) === url) return chain[idx];
    const hit = chain.find((f) => f(clean) === url);
    if (hit) return hit;
  }
  if (dashNeedsProxy(entry, url || entry.url)) return chain[0];
  return null;
}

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
    if (e.chno) attrs.push(`tvg-chno="${sanitizeM3UValue(e.chno)}"`);
    if (e.logo) attrs.push(`tvg-logo="${sanitizeM3UValue(e.logo)}"`);
    if (e.group) attrs.push(`group-title="${sanitizeM3UValue(e.group)}"`);
    const dur = /^-?\d+$/.test(String(e.duration || "-1")) ? String(e.duration) : "-1";
    const name = String(e.name || "").replace(/[\r\n]+/g, " ");
    const url = String(e.url || "").replace(/[\r\n]+/g, "");
    lines.push(`#EXTINF:${dur}${attrs.length ? " " + attrs.join(" ") : ""},${name}`);
    // Round-trip every parsed option: dropping #KODIPROP (e.g. the DASH
    // manifest_type marker) or non-UA/referrer #EXTVLCOPT would silently
    // change routing when the export is re-imported.
    if (e.vlc) for (const [k, v] of Object.entries(e.vlc)) lines.push(`#EXTVLCOPT:${k}=${sanitizeM3UValue(v)}`);
    if (e.kodi) for (const [k, v] of Object.entries(e.kodi)) lines.push(`#KODIPROP:${k}=${sanitizeM3UValue(v)}`);
    lines.push(url);
  }
  return lines.join("\n") + "\n";
}

function groupEntries(entries, sortMode) {
  const map = new Map();
  for (const e of entries) {
    const g = e.group || "Ungrouped";
    if (!map.has(g)) map.set(g, []);
    map.get(g).push(e);
  }
  // "reverse": whole list flipped (groups reversed too, stable).
  const list = sortMode === "reverse" ? [...entries].reverse() : entries;
  const ordered = new Map();
  for (const e of list) {
    const g = e.group || "Ungrouped";
    if (!ordered.has(g)) ordered.set(g, []);
    ordered.get(g).push(e);
  }
  const grouped = Array.from(ordered.entries());
  // Default: groups A-Z, channels in playlist order. "az": sort channels
  // inside each group too. "group-order": keep first-seen group order.
  // "number": sort channels by tvg-chno (missing numbers last), and
  // groups by their lowest channel number.
  if (sortMode === "number") {
    const noOf = (e) => {
      const n = Number(e && e.chno);
      return Number.isFinite(n) && n > 0 ? n : 1e12;
    };
    const minNo = (items) => items.reduce((m, e) => Math.min(m, noOf(e)), 1e12);
    grouped.sort((a, b) => (minNo(a[1]) - minNo(b[1])) || a[0].localeCompare(b[0]));
    for (const [, items] of grouped) items.sort((a, b) => noOf(a) - noOf(b));
  } else {
    if (sortMode !== "group-order" && sortMode !== "reverse") grouped.sort((a, b) => a[0].localeCompare(b[0]));
    if (sortMode === "az") {
      for (const [, items] of grouped) items.sort((a, b) => a.name.localeCompare(b.name));
    }
  }
  return grouped;
}

function isGridView() {
  return typeof document !== "undefined" && document.documentElement && document.documentElement.getAttribute("data-view") === "grid";
}

// Quality selection is app state, not a guess from whichever engine
// value happens to be freshest. HLS manualLevel is authoritative
// when present, but MANIFEST_PARSED also writes currentLevel to pick
// a codec-safe first rendition; that write must not relabel a later
// explicit pick, and LEVEL_SWITCHED can lag hls.currentLevel. DASH
// representations have no reliable isActive flag in dash.js 5, so
// the playing rendition comes from getCurrentRepresentationForType.
// -1/auto in the pin means Auto for either engine.
function qualitySelection(pin, manual, playingIndex) {
  const autoPin = pin == null ? true : pin < 0;
  const selectedIndex = !autoPin ? pin : (typeof manual === "number" && manual >= 0 ? manual : -1);
  return { selectedIndex, playingIndex: typeof playingIndex === "number" ? playingIndex : -1 };
}

function qualityOptionLabel(level, playingIndex) {
  return level.height ? `${level.height}p` : (level.bitrate ? Math.round(level.bitrate / 1000) + " kbps" : "Level " + (playingIndex + 1));
}

// ---------- playback time / resume helpers (pure) ----------

function formatClock(seconds) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return (h ? h + ":" + String(m).padStart(2, "0") : String(m)) + ":" + String(sec).padStart(2, "0");
}

// VOD resume sanity. Positions below the floor are "just opened" noise,
// positions inside the end margin are effectively finished. Live (Infinity)
// and unknown (NaN) durations never resume. Returns the seek target or -1.
function resumeTargetFor(savedPos, duration) {
  const pos = Number(savedPos);
  if (!isFinite(pos) || pos < 5) return -1;
  if (!isFinite(duration) || !(duration > 0)) return -1;
  if (pos >= duration - 10) return -1;
  return pos;
}

// Only finite VOD positions are worth persisting; the end margin keeps a
// finished stream from resurrecting its last seconds as a resume point.
function shouldSavePosition(pos, duration) {
  const p = Number(pos);
  if (!isFinite(p) || p <= 0) return false;
  return isFinite(duration) && duration > 0 && p < duration - 5;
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

const _logoFailures = new Set();

function logoInitials(name) {
  const words = String(name || "?").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return "?";
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
  return words[0].slice(0, 2).toUpperCase();
}

function logoHtml(entry, extraClass) {
  const src = safeLogoSrc(entry && entry.logo);
  const cls = "logo" + (extraClass ? " " + extraClass : "");
  if (!src || _logoFailures.has(src)) {
    return `<span class="${cls} ph" aria-hidden="true">${escapeHtml(logoInitials(entry && entry.name))}</span>`;
  }
  return `<img class="${cls}" src="${escapeHtml(src)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" data-logo-fallback>`;
}

// Broken logos (404, CORS, mixed-content http on https) swap to an
// initials placeholder. Delegated capture listener: img error events
// do not bubble, and this avoids inline handlers (CSP-safe). Failed
// URLs are remembered so re-renders don't re-request dead hosts.
function onLogoError(img) {
  const src = img.getAttribute("src") || "";
  if (src) _logoFailures.add(src);
  const parent = img.closest ? img.closest(".chan") : null;
  const nameEl = parent ? parent.querySelector(".chan-name") : null;
  const ph = document.createElement("span");
  ph.className = img.className + " ph";
  ph.setAttribute("aria-hidden", "true");
  ph.textContent = logoInitials(nameEl ? nameEl.textContent : "?");
  img.replaceWith(ph);
}

// ---------- state ----------

function parseJsonSafe(text, fallback) {
  try { return JSON.parse(text); } catch (e) { return fallback; }
}

function asArray(v) { return Array.isArray(v) ? v : []; }
function asStringSet(v) {
  const out = new Set();
  for (const x of asArray(v)) if (typeof x === "string" && x) out.add(x);
  return out;
}

const state = {
  entries: [],
  current: -1,
  favorites: new Set(asArray(parseJsonSafe(storageGet("m3u-favs", "[]"), []))),
  fetchHistory: asArray(parseJsonSafe(storageGet("m3u-fetch-history", "[]"), [])).filter((h) => h && typeof h.url === "string"),
  hiddenChannels: asStringSet(parseJsonSafe(storageGet("m3u-hidden-channels", "[]"), [])),
  hiddenGroups: asStringSet(parseJsonSafe(storageGet("m3u-hidden-groups", "[]"), [])),
  collapsedGroups: asStringSet(parseJsonSafe(storageGet("m3u-collapsed-groups", "[]"), [])),
  filterText: "",
  filterGroup: "",
  shuffle: storageGet("m3u-shuffle", "0") === "1",
  interacted: false,
  autoSkip: storageGet("m3u-autoskip", "1") !== "0",
  useProxy: storageGet("m3u-proxy", "1") !== "0",
  showLogos: storageGet("m3u-show-logos", "1") !== "0",
  sortMode: storageGet("m3u-sort", "playlist"),
  viewMode: storageGet("m3u-view", "list"),
  volume: Number(storageGet("m3u-volume", "0.7")),
  muted: storageGet("m3u-muted", "0") === "1",
  gestures: storageGet("m3u-gestures", "1") !== "0",
  sidebarHidden: storageGet("m3u-sidebar", "shown") === "hidden",
  fitMode: storageGet("m3u-fit", "contain") === "cover" ? "cover" : "contain",
  sleepUntil: Number(storageGet("m3u-sleep-until", "0")) || 0,
  sleepSetMinutes: Number(storageGet("m3u-sleep-min", "0")) || 0,
  _sleepTimer: null,
  sidebarOverlayOpen: false,
  moreOpen: false,
  helpOpen: false,
  qualityPin: -1,
  _qualityPlaying: -1,
  _chainWasUser: false,
  _triedProxy: false,
  _nativeFallback: false,
  _nativeDrmTried: false,
  _favOnly: false,
  _pendingResume: null,
  _posSaveAt: 0,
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
  muteBtn: el("mute-btn"),
  nowAnnounce: el("now-announce"),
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
  urlHistoryList: el("url-history-list"),
  searchClear: el("search-clear"),
  moreBtn: el("more-btn"),
  morePanel: el("more-panel"),
  sidebar: el("sidebar"),
  sidebarRail: el("sidebar-rail"),
  sidebarShow: el("sidebar-show"),
  sidebarHide: el("sidebar-hide"),
  sidebarScrim: el("sidebar-scrim"),
  railNow: el("rail-now"),
  sheetPeek: el("sheet-peek"),
  sheetNow: el("sheet-now"),
  sheetNowLogo: el("sheet-now-logo"),
  nowLogo: el("now-logo"),
  shareBtn: el("share-btn"),
  externalBtn: el("external-btn"),
  sortSel: el("sort-sel"),
  viewBtn: el("view-btn"),
  fitBtn: el("fit-btn"),
  volSlider: el("vol-slider"),
  sleepChip: el("sleep-chip"),
  nowKind: el("now-kind"),
  helpPanel: el("help-panel")
};

function saveFavs() {
  storageSet("m3u-favs", JSON.stringify([...state.favorites]));
}

function saveHidden() {
  storageSet("m3u-hidden-channels", JSON.stringify([...state.hiddenChannels].slice(0, 5000)));
  storageSet("m3u-hidden-groups", JSON.stringify([...state.hiddenGroups]));
}

function saveCollapsedGroups() {
  storageSet("m3u-collapsed-groups", JSON.stringify([...state.collapsedGroups]));
}

function groupRegionId(group) {
  // Stable, selector-safe id for the disclosure region.
  return "grp-" + encodeURIComponent(group || "Ungrouped").replace(/%/g, "_");
}

function isGroupCollapsed(group, forceOpen) {
  if (forceOpen) return false;
  return state.collapsedGroups.has(group || "Ungrouped");
}

function toggleGroup(group) {
  const g = group || "Ungrouped";
  if (state.collapsedGroups.has(g)) state.collapsedGroups.delete(g);
  else state.collapsedGroups.add(g);
  saveCollapsedGroups();
  renderList();
}

function isHiddenEntry(e) {
  return state.hiddenChannels.has(keyOf(e)) || state.hiddenGroups.has(e.group || "Ungrouped");
}

// Fetched-playlist history: [{url, at}] newest first, deduped, capped.
// Surfaced as a recent-searches dropdown on the search + URL bars
// (Material focused-search / APG combobox pattern), not as a sidebar
// block: it appears on focus, filters as you type, supports arrow
// keys + Enter/Escape/Delete, per-item ×, and Clear all.
function saveFetchHistory() {
  storageSet("m3u-fetch-history", JSON.stringify(state.fetchHistory.slice(0, 20)));
}

function normalizedHistoryUrl(u) {
  return String(u || "").trim();
}

function pushFetchHistory(url) {
  const clean = normalizedHistoryUrl(url);
  if (!clean) return;
  state.fetchHistory = [
    { url: clean, at: Date.now() },
    ...state.fetchHistory.filter((h) => normalizedHistoryUrl(h.url).toLowerCase() !== clean.toLowerCase())
  ].slice(0, 20);
  saveFetchHistory();
  renderHistoryDropdowns();
}

function removeFetchHistory(url) {
  state.fetchHistory = state.fetchHistory.filter((h) => h.url !== url);
  saveFetchHistory();
  renderHistoryDropdowns();
}

function clearFetchHistory() {
  state.fetchHistory = [];
  saveFetchHistory();
  renderHistoryDropdowns();
}

function shortHost(url) {
  try {
    const u = new URL(url);
    return u.hostname + (u.pathname.length > 1 ? u.pathname : "");
  } catch (e) {
    return url;
  }
}

// ----- History combobox dropdowns (search bar + URL bar) -----

const historyCombos = []; // {input, list, open, activeIndex, items}
let _historyCloseTimer = null;

function historyItemsFor(query) {
  const q = foldText(String(query || "").trim());
  const all = state.fetchHistory;
  if (!q) return all.slice();
  return all.filter((h) => foldText(h.url).includes(q) || foldText(shortHost(h.url)).includes(q));
}

function comboOptionId(prefix, i) { return prefix + "-opt-" + i; }

function renderHistoryDropdowns() {
  // Background re-render (history saved/removed/cleared): only touch
  // combos that are actually open. Closed combos must stay hidden —
  // un-hiding them here left an empty "No recent playlists yet" box
  // permanently rendered under the sidebar search bar.
  for (const c of historyCombos) if (c.open) renderHistoryCombo(c);
}

function renderHistoryCombo(combo) {
  const { input, list } = combo;
  if (!list) return;
  const items = historyItemsFor(input.value);
  combo.items = items;
  if (combo.activeIndex >= items.length) combo.activeIndex = items.length ? items.length - 1 : -1;
  if (!combo.open) { list.hidden = true; return; }
  if (!items.length) {
    list.innerHTML = `<div class="combo-empty">No recent playlists${String(input.value || "").trim() ? " match" : " yet"}</div>`;
    list.hidden = false;
    input.setAttribute("aria-expanded", "true");
    input.removeAttribute("aria-activedescendant");
    return;
  }
  const prefix = list.id.replace(/-list$/, "");
  let html = `<div class="combo-head"><span>Recent playlists</span><button type="button" class="combo-clear" data-combo-clear="1">Clear all</button></div>`;
  items.forEach((h, i) => {
    const active = i === combo.activeIndex;
    html += `<div class="combo-row${active ? " active" : ""}">`
      + `<button type="button" role="option" id="${comboOptionId(prefix, i)}" aria-selected="${active ? "true" : "false"}" class="combo-item" data-combo-index="${i}" tabindex="-1">`
      + `<span class="combo-clock" aria-hidden="true">🕐</span>`
      + `<span class="combo-text"><span class="combo-title">${escapeHtml(shortHost(h.url))}</span><span class="combo-sub">${escapeHtml(h.url)}</span></span>`
      + `</button>`
      + `<button type="button" class="combo-rm" data-combo-rm="${escapeHtml(h.url)}" aria-label="Remove ${escapeHtml(shortHost(h.url))} from recent" tabindex="-1">×</button>`
      + `</div>`;
  });
  list.innerHTML = html;
  list.hidden = false;
  input.setAttribute("aria-expanded", "true");
  if (combo.activeIndex >= 0 && items.length) {
    input.setAttribute("aria-activedescendant", comboOptionId(prefix, combo.activeIndex));
  } else {
    input.removeAttribute("aria-activedescendant");
  }
}

function openHistoryCombo(combo) {
  // Open even with empty history so the bar always answers focus
  // with feedback ("No recent playlists yet") instead of silence.
  // (Previously an early return here made the search-bar dropdown
  // look dead whenever history was empty or the input was cleared.)
  combo.open = true;
  combo.activeIndex = -1;
  renderHistoryCombo(combo);
}

function closeHistoryCombo(combo) {
  combo.open = false;
  combo.activeIndex = -1;
  if (combo.list) combo.list.hidden = true;
  combo.input.setAttribute("aria-expanded", "false");
  combo.input.removeAttribute("aria-activedescendant");
}

function closeAllHistoryCombos(except) {
  for (const c of historyCombos) if (c !== except) closeHistoryCombo(c);
}

function pickHistoryItem(combo, index) {
  const items = combo.items || historyItemsFor(combo.input.value);
  const h = items[index];
  if (!h) return;
  combo.input.value = h.url;
  closeHistoryCombo(combo);
  // Playlist history lives only on the URL bar now. Channel search
  // is a plain channel filter and never touches playlist history.
  if (combo.input === els.urlInput) {
    loadFromUrl(h.url);
  }
  combo.input.focus && combo.input.focus();
}

function wireHistoryCombo(input, list) {
  if (!input || !list) return null;
  const combo = { input, list, open: false, activeIndex: -1, items: [] };
  historyCombos.push(combo);

  input.addEventListener("focus", () => {
    closeAllHistoryCombos(combo);
    openHistoryCombo(combo);
  });
  input.addEventListener("click", () => {
    if (!combo.open) openHistoryCombo(combo);
  });
  input.addEventListener("input", () => {
    // Typing always (re)opens the dropdown filtered to the text,
    // so the search bar shows recents immediately on first keypress
    // even if focus-open was missed (e.g. programmatic focus).
    combo.open = true;
    combo.activeIndex = -1;
    renderHistoryCombo(combo);
    // Channel search still filters live (existing listener); the
    // dropdown above it just mirrors the same keystrokes.
  });
  input.addEventListener("blur", () => {
    // Delay so a mousedown/click on a row registers first.
    _historyCloseTimer = setTimeout(() => closeHistoryCombo(combo), 180);
  });
  input.addEventListener("keydown", (ev) => {
    if (!combo.open) {
      if (ev.key === "ArrowDown") { ev.preventDefault(); openHistoryCombo(combo); }
      return;
    }
    const n = (combo.items || []).length;
    if (ev.key === "ArrowDown") {
      ev.preventDefault();
      combo.activeIndex = n ? Math.min(combo.activeIndex + 1, n - 1) : -1;
      renderHistoryCombo(combo);
    } else if (ev.key === "ArrowUp") {
      ev.preventDefault();
      combo.activeIndex = n ? Math.max(combo.activeIndex - 1, -1) : -1;
      renderHistoryCombo(combo);
    } else if (ev.key === "Enter") {
      if (combo.activeIndex >= 0) {
        ev.preventDefault();
        pickHistoryItem(combo, combo.activeIndex);
      }
      // otherwise let default behavior run (Fetch via button/Enter
      // handler on the URL input; channel filter on the search input)
    } else if (ev.key === "Escape") {
      ev.preventDefault();
      closeHistoryCombo(combo);
    } else if (ev.key === "Delete" && combo.activeIndex >= 0) {
      // Delete-only on purpose: Backspace must stay text editing in the input.
      ev.preventDefault();
      const h = (combo.items || [])[combo.activeIndex];
      if (h) removeFetchHistory(h.url);
    }
  });

  list.addEventListener("mousedown", (ev) => {
    // mousedown fires before blur completes: cancel the blur-close.
    if (_historyCloseTimer) { clearTimeout(_historyCloseTimer); _historyCloseTimer = null; }
    const rm = ev.target.closest ? ev.target.closest("[data-combo-rm]") : null;
    if (rm) {
      ev.preventDefault();
      removeFetchHistory(rm.getAttribute("data-combo-rm"));
      input.focus && input.focus();
      return;
    }
    if (ev.target.closest && ev.target.closest("[data-combo-clear]")) {
      ev.preventDefault();
      clearFetchHistory();
      input.focus && input.focus();
      return;
    }
    const item = ev.target.closest ? ev.target.closest("[data-combo-index]") : null;
    if (item) {
      ev.preventDefault();
      pickHistoryItem(combo, Number(item.getAttribute("data-combo-index")));
    }
  });
  list.addEventListener("mouseover", (ev) => {
    const item = ev.target.closest ? ev.target.closest("[data-combo-index]") : null;
    if (!item) return;
    const idx = Number(item.getAttribute("data-combo-index"));
    if (idx !== combo.activeIndex) { combo.activeIndex = idx; renderHistoryCombo(combo); }
  });
  return combo;
}

function renderFetchHistory() {
  // Back-compat shim: the sidebar block is gone; history now lives
  // in the search/URL dropdowns. Kept so older call sites stay valid.
  renderHistoryDropdowns();
}

function keyOf(entry) {
  return entry.url;
}

let _statusTimer = null;
function setStatus(msg, sticky) {
  els.status.textContent = msg;
  if (_statusTimer) { clearTimeout(_statusTimer); _statusTimer = null; }
  // Transient confirmations fade after 3.5s; failures stay until the
  // next status replaces them (they carry the recovery info).
  if (msg && !sticky && !/fail|error|blocked|too large|unreachable|stalled/i.test(msg)) {
    _statusTimer = setTimeout(() => {
      if (els.status.textContent === msg) els.status.textContent = "";
    }, 3500);
  }
}

// ---------- rendering ----------

function foldText(s) {
  return String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

function visibleEntries() {
  const q = foldText(state.filterText);
  const indexOf = q ? new Map(state.entries.map((e, i) => [e, i])) : null;
  return state.entries.filter((e) => {
    if (state._favOnly && !state.favorites.has(keyOf(e))) return false;
    if (state.filterGroup && (e.group || "Ungrouped") !== state.filterGroup) return false;
    if (isHiddenEntry(e)) return false;
    if (!q) return true;
    return foldText(e.name).includes(q) || foldText(e.group).includes(q) || foldText(e.url).includes(q) || foldText(channelNo(e, indexOf.get(e))).includes(q);
  });
}

function hiddenCount() {
  return state.entries.filter((e) => isHiddenEntry(e)).length;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
}

function renderList() {
  // Preserve scroll across re-renders (favorite toggles, hide, etc.)
  // so the list doesn't jump back to the top mid-browse.
  const prevScroll = els.list ? els.list.scrollTop : 0;
  const view = visibleEntries();
  const groups = groupEntries(view, state.sortMode);
  const total = state.entries.length;
  const hiddenN = hiddenCount();
  els.count.textContent = total ? `${total} channels${view.length !== total && total ? ` · showing ${view.length}` : ""}${hiddenN ? ` · ${hiddenN} hidden` : ""}` : "";
  if (!total) {
    els.list.innerHTML = "";
    els.emptyState.style.display = "";
    return;
  }
  els.emptyState.style.display = "none";
  if (!view.length) {
    els.list.innerHTML = `<div class="no-results"><p>No channels match your search${state.filterGroup ? " in this group" : ""}.</p><button type="button" id="clear-filters">Clear search &amp; filters</button></div>`;
    return;
  }
  const indexOf = new Map(state.entries.map((e, i) => [e, i]));
  // While searching/filtering, every group with matches is forced
  // open (collapsed state applies to the unfiltered browse view).
  // The playing channel's category collapses like any other: its
  // header keeps the ▶ marker, and playing from it re-opens it via
  // the scroll-into-view path in playIndex.
  const filtering = !!(state.filterText.trim() || state.filterGroup || state._favOnly);
  const isCollapsedNow = (g) => !filtering && state.collapsedGroups.has(g);
  const allCollapsed = groups.length > 1 && groups.every(([g]) => isCollapsedNow(g));
  let html = "";
  if (groups.length > 1) {
    html += `<div class="groups-tools"><button type="button" id="groups-toggle-all" aria-expanded="${allCollapsed ? "false" : "true"}">${allCollapsed ? "Expand all" : "Collapse all"}</button></div>`;
  }
  for (const [group, items] of groups) {
    const collapsed = isCollapsedNow(group);
    const regionId = groupRegionId(group);
    const containsCurrent = items.some((e) => indexOf.get(e) === state.current);
    html += `<button type="button" class="group-head group-toggle${collapsed ? " collapsed" : ""}" data-group="${escapeHtml(group)}" aria-expanded="${collapsed ? "false" : "true"}" aria-controls="${regionId}">`
      + `<span class="group-chev" aria-hidden="true">${collapsed ? "▸" : "▾"}</span>`
      + `<span class="group-label">${escapeHtml(group)}</span>`
      + `<span class="group-n">${items.length}</span>`
      + (containsCurrent ? `<span class="group-now" aria-label="Now playing">▶</span>` : "")
      + `</button>`;
    if (!collapsed) {
      html += `<div class="group-body" id="${regionId}" role="group" aria-label="${escapeHtml(group)}">`;
      for (const e of items) {
        const idx = indexOf.get(e);
        const active = idx === state.current ? " active" : "";
        const fav = state.favorites.has(keyOf(e)) ? " fav" : "";
        const logo = state.showLogos ? logoHtml(e, isGridView() ? "logo-lg" : "") : `<span class="logo ph" aria-hidden="true">${escapeHtml(logoInitials(e.name))}</span>`;
        html += `<button class="chan${active}${fav}" data-idx="${idx}" data-chno="${escapeHtml(channelNo(e, idx))}">${logo}<span class="chan-no" aria-hidden="true">${escapeHtml(channelNo(e, idx))}</span><span class="chan-name">${escapeHtml(e.name)}</span><span class="star">${state.favorites.has(keyOf(e)) ? "★" : "☆"}</span></button>`;
      }
      html += `</div>`;
    }
  }
  els.list.innerHTML = html;
  if (prevScroll && els.list.scrollHeight > prevScroll) els.list.scrollTop = prevScroll;
}

function renderGroups() {
  const groups = [...new Set(state.entries.filter((e) => !state.hiddenGroups.has(e.group || "Ungrouped")).map((e) => e.group || "Ungrouped"))].sort();
  const cur = state.filterGroup;
  els.groupFilter.innerHTML = `<option value="">All groups</option>` + groups.map((g) => `<option value="${escapeHtml(g)}"${g === cur ? " selected" : ""}>${escapeHtml(g)}</option>`).join("") + `<option value="__fav__"${cur === "__fav__" ? " selected" : ""}>★ Favorites</option>`;
}

function externalPlayerIntent(url, title) {
  // Android intent for the system chooser (no package pin): Chrome
  // resolves ACTION_VIEW video/* to VLC/MX/mpv/default. URL chars
  // that break intent parsing (";") are encoded ONLY where Android
  // expects them: the URI path/query pass through raw except "#"
  // (fragment would truncate the intent spec), which is stripped.
  // Returns null for non-http(s) (blob/data/file can't leave tab).
  let u;
  try { u = new URL(String(url || "")); } catch (e) { return null; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  const scheme = u.protocol.replace(":", "");
  const rest = String(url).trim().replace(/^https?:\/\//i, "").split("#")[0];
  const titlePart = title ? `;S.title=${encodeURIComponent(String(title))}` : "";
  const fallback = encodeURIComponent(String(url));
  return `intent://${rest}#Intent;action=android.intent.action.VIEW;scheme=${scheme};type=video/*${titlePart};S.browser_fallback_url=${fallback};end`;
}

function isAndroidBrowser() {
  return /Android/i.test(navigator.userAgent || "") && /Chrome|CriOS|SamsungBrowser/i.test(navigator.userAgent || "");
}

function syncExternalBtn(entry) {
  if (!els.externalBtn) return;
  const intent = entry ? externalPlayerIntent(entry.url, entry.name) : null;
  if (intent && isAndroidBrowser()) {
    els.externalBtn.href = intent;
    els.externalBtn.hidden = false;
    els.externalBtn.setAttribute("aria-label", "Open " + (entry.name || "channel") + " in an external player");
  } else {
    els.externalBtn.hidden = true;
    els.externalBtn.removeAttribute("href");
  }
}

// Screen-reader announcement of track changes. The visible #status line
// is error-focused; this polite live region carries channel changes.
// Text-diffed so re-renders of the same channel don't re-announce.
function announceNow(e) {
  const host = els.nowAnnounce;
  if (!host) return;
  // Clearing (not "Nothing playing") on boot/stop: an empty live region
  // stays silent, so a fresh load never announces into the void.
  if (!e) { host.textContent = ""; return; }
  const msg = "Now playing " + e.name + (e.group ? ", in " + e.group : "");
  if (host.textContent !== msg) host.textContent = msg;
}

function renderNow() {
  const e = state.entries[state.current];
  if (!e) {
    els.nowTitle.textContent = "Nothing playing";
    els.nowMeta.textContent = state.entries.length ? "Pick a channel from the list" : "Load an M3U playlist to begin";
    if (els.nowKind) { els.nowKind.textContent = ""; els.nowKind.hidden = true; }
    els.favBtn.disabled = true;
    if (els.nowLogo) els.nowLogo.innerHTML = "";
    if (els.shareBtn) els.shareBtn.disabled = true;
    syncExternalBtn(null);
    if (els.railNow) els.railNow.textContent = "";
    announceNow(null);
    if (els.sheetNow) els.sheetNow.textContent = "Nothing playing";
    if (els.sheetNowLogo) els.sheetNowLogo.innerHTML = "";
    return;
  }
  if (els.railNow) els.railNow.textContent = e.name;
  if (els.sheetNow) els.sheetNow.textContent = e.name;
  if (els.sheetNowLogo) els.sheetNowLogo.innerHTML = state.showLogos ? logoHtml(e, "logo-sm") : `<span class="logo logo-sm ph" aria-hidden="true">${escapeHtml(logoInitials(e.name))}</span>`;
  els.nowTitle.textContent = e.name;
  els.nowMeta.textContent = e.group ? `${e.group} · ${e.url}` : e.url;
  if (els.nowKind) {
    els.nowKind.textContent = streamFormat(e.url, e) + " · " + streamVodLabel(e);
    els.nowKind.hidden = false;
  }
  announceNow(e);
  els.favBtn.disabled = false;
  els.favBtn.textContent = state.favorites.has(keyOf(e)) ? "★ Favorited" : "☆ Favorite";
  els.favBtn.classList.toggle("on", state.favorites.has(keyOf(e)));
  if (els.nowLogo) els.nowLogo.innerHTML = state.showLogos ? logoHtml(e, "logo-lg") : `<span class="logo logo-lg ph" aria-hidden="true">${escapeHtml(logoInitials(e.name))}</span>`;
  if (els.shareBtn) els.shareBtn.disabled = false;
  syncExternalBtn(e);
  updateMediaSession();
  renderMorePanel();
}

// ---------- More options (Televiso-style) ----------
// One panel, three jobs: current-channel actions (hide channel/group,
// copy stream URL), playback (audio/subtitle/quality tracks for the
// running stream), and app toggles (logos, shuffle, auto-skip, proxy,
// theme mirror). Hidden channels/groups persist on-device and are
// excluded from the list, group filter, and auto-skip landings.

function trackLabel(t, fallback) {
  if (!t) return fallback || "—";
  return t.name || t.lang || t.language || t.id || fallback || "Track";
}

function currentAudioTracks() {
  if (hls && Array.isArray(hls.audioTracks)) {
    return hls.audioTracks.map((t, i) => ({ id: i, label: trackLabel(t, "Audio " + (i + 1)), lang: t.lang || "", selected: i === hls.audioTrack }));
  }
  if (dashPlayer && typeof dashPlayer.getTracksFor === "function") {
    try {
      const tracks = dashPlayer.getTracksFor("audio") || [];
      return tracks.map((t, i) => ({ id: i, label: trackLabel(t, "Audio " + (i + 1)), lang: t.lang || "", mediaInfo: t, selected: !!(t.isActive) }));
    } catch (e) { return []; }
  }
  return [];
}

function currentSubtitleTracks() {
  if (hls && Array.isArray(hls.subtitleTracks)) {
    const out = [{ id: -1, label: "Off", selected: hls.subtitleTrack === -1 }];
    hls.subtitleTracks.forEach((t, i) => out.push({ id: i, label: trackLabel(t, "Subtitles " + (i + 1)), lang: t.lang || "", selected: i === hls.subtitleTrack }));
    return out;
  }
  if (dashPlayer && typeof dashPlayer.getTracksFor === "function") {
    try {
      const tracks = dashPlayer.getTracksFor("text") || dashPlayer.getTracksFor("fragmentedText") || [];
      const out = [{ id: -1, label: "Off", selected: false }];
      tracks.forEach((t, i) => out.push({ id: i, label: trackLabel(t, "Subtitles " + (i + 1)), lang: t.lang || "", mediaInfo: t, selected: !!(t.isActive) }));
      return out.length > 1 ? out : [];
    } catch (e) { return []; }
  }
  return [];
}

function dashPlayingIndex(reps) {
  try {
    if (!dashPlayer || typeof dashPlayer.getCurrentRepresentationForType !== "function") return -1;
    const cur = dashPlayer.getCurrentRepresentationForType("video");
    if (!cur) return -1;
    const byId = reps.findIndex((r) => r.id !== undefined && String(r.id) === String(cur.id));
    if (byId >= 0) return byId;
    if (typeof cur.index === "number") return cur.index;
    return -1;
  } catch (e) { return -1; }
}

function currentLevels() {
  if (hls && Array.isArray(hls.levels) && hls.levels.length) {
    const manual = typeof hls.manualLevel === "number" ? hls.manualLevel : (hls.autoLevelEnabled ? -1 : hls.currentLevel);
    const playing = typeof state._qualityPlaying === "number" && state._qualityPlaying >= 0 ? state._qualityPlaying : hls.currentLevel;
    const sel = qualitySelection(state.qualityPin, manual, playing);
    return hls.levels.map((l, i) => ({
      id: i,
      label: qualityOptionLabel(l, i),
      selected: i === sel.selectedIndex,
      playing: i === sel.playingIndex,
      manual: manual
    }));
  }
  if (dashPlayer && typeof dashPlayer.getRepresentationsByType === "function") {
    try {
      const reps = dashPlayer.getRepresentationsByType("video") || [];
      const playing = dashPlayingIndex(reps);
      const sel = qualitySelection(state.qualityPin, -1, playing);
      return reps.map((r, i) => ({
        id: r.id !== undefined ? r.id : i,
        label: dashQualityLabel(r, i),
        selected: i === sel.selectedIndex,
        playing: i === sel.playingIndex
      }));
    } catch (e) { return []; }
  }
  return [];
}

function setAudioTrack(id) {
  const gen = state._gen;
  if (hls) {
    try { hls.audioTrack = id; setStatus("Audio track set"); } catch (e) { setStatus("Could not switch audio track"); }
  } else if (dashPlayer && typeof dashPlayer.getTracksFor === "function" && typeof dashPlayer.setCurrentTrack === "function") {
    try {
      const tracks = dashPlayer.getTracksFor("audio") || [];
      if (tracks[id]) dashPlayer.setCurrentTrack(tracks[id]);
      setStatus("Audio track set");
    } catch (e) { setStatus("Could not switch audio track"); }
  }
  if (gen === state._gen) renderMorePanel();
}

function setSubtitleTrack(id) {
  const gen = state._gen;
  if (hls) {
    try { hls.subtitleTrack = id; setStatus(id < 0 ? "Subtitles off" : "Subtitles set"); } catch (e) { setStatus("Could not switch subtitles"); }
  } else if (dashPlayer) {
    try {
      if (typeof dashPlayer.setTextTrack === "function") dashPlayer.setTextTrack(id);
      setStatus(id < 0 ? "Subtitles off" : "Subtitles set");
    } catch (e) { setStatus("Could not switch subtitles"); }
  }
  if (gen === state._gen) renderMorePanel();
}

function setQualityLevel(id) {
  const gen = state._gen;
  if (hls) {
    try {
      state.qualityPin = id;
      const picked = levelLabelForId(id);
      hls.currentLevel = id;
      if (gen === state._gen) renderMorePanel();
      setStatus(id < 0 ? "Quality: Auto" : "Quality: " + picked + " (manual)");
    } catch (e) { setStatus("Could not switch quality"); }
  } else if (dashPlayer) {
    try {
      if (id < 0) {
        state.qualityPin = -1;
        if (typeof dashPlayer.updateSettings === "function") {
          dashPlayer.updateSettings({ streaming: { abr: { autoSwitchBitrate: { video: true } } } });
        }
        if (gen === state._gen) renderMorePanel();
        setStatus("Quality: Auto");
      } else {
        const reps = typeof dashPlayer.getRepresentationsByType === "function" ? (dashPlayer.getRepresentationsByType("video") || []) : [];
        const picked = reps[id] || null;
        state.qualityPin = id;
        if (typeof dashPlayer.updateSettings === "function") {
          dashPlayer.updateSettings({ streaming: { abr: { autoSwitchBitrate: { video: false } } } });
        }
        if (picked && picked.id !== undefined && typeof dashPlayer.setRepresentationForTypeById === "function") dashPlayer.setRepresentationForTypeById("video", picked.id, false);
        else if (typeof dashPlayer.setRepresentationForTypeByIndex === "function") dashPlayer.setRepresentationForTypeByIndex("video", id, false);
        if (gen === state._gen) renderMorePanel();
        setStatus("Quality: " + dashQualityLabel(picked, id) + " (manual)");
      }
    } catch (e) { setStatus("Could not switch quality"); }
  }
  if (gen === state._gen) renderMorePanel();
}

function levelLabelForId(id) {
  if (id < 0 || !hls || !hls.levels || !hls.levels[id]) return "";
  return qualityOptionLabel(hls.levels[id], id);
}

function dashQualityLabel(rep, idx) {
  if (!rep) return "Level " + (idx + 1);
  return rep.height ? `${rep.height}p` : (rep.bandwidth ? Math.round(rep.bandwidth / 1000) + " kbps" : "Quality " + (idx + 1));
}

function renderMorePanel() {
  const host = els.morePanel;
  if (!host) return;
  if (!state.moreOpen) { host.innerHTML = ""; host.hidden = true; return; }
  host.hidden = false;
  const e = state.entries[state.current];
  const audio = currentAudioTracks();
  const subs = currentSubtitleTracks();
  const levels = currentLevels();
  const hiddenN = hiddenCount();
  const opts = (list, cur, action) => list.map((t) =>
    `<option value="${t.id}"${t.selected ? " selected" : ""}>${escapeHtml(t.label)}${t.lang ? " (" + escapeHtml(t.lang) + ")" : ""}</option>`).join("");
  let html = `<div class="more-head"><strong>More options</strong><button type="button" class="hist-rm" id="more-close" aria-label="Close options">×</button></div>`;
  if (e) {
    html += `<div class="more-row"><span class="more-label">Channel</span><span class="more-val">#${escapeHtml(channelNo(e, state.current))} · ${escapeHtml(e.name)}</span></div>`;
    html += `<div class="more-actions">`;
    html += `<button type="button" id="more-external">Open in external player</button>`;
    html += `<button type="button" id="more-hide-chan">Hide channel</button>`;
    if (e.group) html += `<button type="button" id="more-hide-group">Hide group “${escapeHtml(e.group)}”</button>`;
    html += `<button type="button" id="more-share">Share channel</button>`;
    html += `<button type="button" id="more-copy-url">Copy stream URL</button>`;
    html += `<button type="button" id="more-fav">${state.favorites.has(keyOf(e)) ? "★ Favorited" : "☆ Favorite"}</button>`;
    html += `</div>`;
  } else {
    html += `<p class="more-note">Nothing playing right now.</p>`;
  }
  if (audio.length > 1) html += `<label class="more-row"><span class="more-label">Audio</span><select id="more-audio" aria-label="Audio track">${opts(audio)}</select></label>`;
  if (subs.length > 1) html += `<label class="more-row"><span class="more-label">Subtitles</span><select id="more-subs" aria-label="Subtitles">${opts(subs)}</select></label>`;
  if (levels.length > 1) {
    const manualSel = levels.find((l) => l.selected);
    const playingLvl = levels.find((l) => l.playing);
    const autoLabel = playingLvl && manualSel === undefined ? `Auto (${playingLvl.label})` : "Auto";
    html += `<label class="more-row"><span class="more-label">Quality</span><select id="more-quality" aria-label="Quality"><option value="-1"${!manualSel ? " data-quality-auto=\"1\" selected" : ""}>${escapeHtml(autoLabel)}</option>${levels.map((t, i) => `<option value="${t.id}" data-quality-idx="${i}"${t.selected ? " selected" : ""}>${escapeHtml(t.label)}${t.playing && !t.selected ? " (playing)" : ""}</option>`).join("")}</select></label>`;
  }
  html += `<div class="more-row"><span class="more-label">Display</span><span class="more-actions">`
    + `<button type="button" id="more-logos" class="${state.showLogos ? "on" : ""}" aria-pressed="${state.showLogos}">Logos ${state.showLogos ? "on" : "off"}</button>`
    + `<button type="button" id="more-shuffle" class="${state.shuffle ? "on" : ""}" aria-pressed="${state.shuffle}">Shuffle ${state.shuffle ? "on" : "off"}</button>`
    + `<button type="button" id="more-autoskip" class="${state.autoSkip ? "on" : ""}" aria-pressed="${state.autoSkip}">Auto-skip ${state.autoSkip ? "on" : "off"}</button>`
    + `<button type="button" id="more-proxy" class="${state.useProxy ? "on" : ""}" aria-pressed="${state.useProxy}">Proxy ${state.useProxy ? "on" : "off"}</button>`
    + `<button type="button" id="more-grid" class="${state.viewMode === "grid" ? "on" : ""}" aria-pressed="${state.viewMode === "grid"}">${state.viewMode === "grid" ? "Grid view" : "List view"}</button>`
    + `<button type="button" id="more-gestures" class="${state.gestures ? "on" : ""}" aria-pressed="${state.gestures}">Swipes ${state.gestures ? "on" : "off"}</button>`
    + `<button type="button" id="more-sidebar" class="${state.sidebarHidden ? "on" : ""}" aria-pressed="${state.sidebarHidden}">${state.sidebarHidden ? "Sidebar hidden" : "Hide sidebar"}</button>`
    + `</span></div>`;
  html += `<div class="more-row"><span class="more-label">Volume</span><input type="range" id="more-volume" min="0" max="100" step="5" value="${Math.round((isFinite(state.volume) ? state.volume : 0.7) * 100)}" aria-label="Volume"></div>`;
  const sleepActive = sleepRemainingMs(state.sleepUntil) > 0 ? state.sleepSetMinutes : 0;
  const sleepVals = [0, 15, 30, 60, 90];
  if (sleepActive && !sleepVals.includes(sleepActive)) sleepVals.push(sleepActive);
  sleepVals.sort((a, b) => a - b);
  html += `<label class="more-row"><span class="more-label">Sleep timer</span><select id="more-sleep" aria-label="Sleep timer">${sleepVals.map((m) => `<option value="${m}"${m === sleepActive ? " selected" : ""}>${m ? m + " min" : "Off"}</option>`).join("")}</select></label>`;
  if (sleepActive) html += `<p class="more-note">Pauses playback in ${escapeHtml(formatSleepLeft(sleepRemainingMs(state.sleepUntil)))} — keep the tab open.</p>`;
  html += `<div class="more-actions">`;
  if (_installPrompt) html += `<button type="button" id="more-install">Install app</button>`;
  if (hiddenN > 0) html += `<button type="button" id="more-unhide">Show hidden (${hiddenN})</button>`;
  if (state.favorites.size) html += `<button type="button" id="more-clear-favs">Clear favorites</button>`;
  html += `</div>`;
  html += `<p class="more-note">Note: some channels may not work in a browser. If a channel didn't work, it might be a limitation of this web player or a broken channel.</p>`;
  html += `<p class="more-note">Hidden channels stay hidden on this device until you show them again. Nothing is uploaded.</p>`;
  host.innerHTML = html;
}

function setMoreOpen(open) {
  state.moreOpen = open;
  if (els.moreBtn) {
    els.moreBtn.setAttribute("aria-expanded", open ? "true" : "false");
    els.moreBtn.classList.toggle("on", open);
  }
  renderMorePanel();
  if (open && els.morePanel) {
    const sel = els.morePanel.querySelector("select, button");
    if (sel) sel.focus && sel.focus();
  }
}

// ---------- playback ----------

let hls = null;
let dashPlayer = null;
let mpegtsPlayer = null;

function persistMutedPref() {
  storageSet("m3u-muted", state.muted ? "1" : "0");
}

function attemptPlay() {
  // Android/desktop Chrome reject unmuted play() without a user gesture
  // (NotAllowedError); muted play() is always allowed. Try unmuted first
  // (we usually have a gesture from the click that triggered playback);
  // on rejection, fall back to muted and unmute on the next tap anywhere.
  // A saved mute preference wins over autoplay unmuting: the first
  // tap unmutes only autoplay-forced mute, not an explicit choice.
  if (state.interacted && !state.muted) els.video.muted = false;
  else els.video.muted = state.muted;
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
  const MS = (typeof MediaSource !== "undefined" && MediaSource) || (typeof ManagedMediaSource !== "undefined" && ManagedMediaSource) || null;
  if (!MS || !MS.isTypeSupported) return true;
  if (level.videoCodec && level.audioCodec) {
    // Combined probe first: some MSE stacks accept each codec alone but
    // reject the pair hls.js actually requests.
    if (MS.isTypeSupported(`video/mp4;codecs="${level.videoCodec},${level.audioCodec}"`)) return true;
  }
  if (level.videoCodec && !MS.isTypeSupported(`video/mp4;codecs="${level.videoCodec}"`)) return false;
  if (level.audioCodec && !MS.isTypeSupported(`audio/mp4;codecs="${level.audioCodec}"`)) return false;
  return true;
}

function dashNeedsProxy(entry, url) {
  return state.useProxy && (url !== entry.url || isMixedContent(entry.url) || isIpLiteralUrl(entry.url));
}

function playDash(entry, url) {
  if (typeof MediaSource === "undefined" && typeof ManagedMediaSource === "undefined") {
    failCurrent("This browser cannot play DASH (no MediaSource support)");
    return;
  }
  if (typeof dashjs === "undefined") {
    failCurrent("DASH library failed to load — check connection and reload");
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
  const activeProxy = activeProxyFor(entry, url);
  if (activeProxy) {
    const rewrite = (request) => {
      try {
        if (/^https?:\/\//i.test(request.url) && !isProxiedUrl(request.url)) {
          request.url = activeProxy(stripFragment(request.url));
        }
      } catch (e) { /* leave URL untouched */ }
      return request;
    };
    if (typeof dashPlayer.addRequestInterceptor === "function") {
      dashPlayer.addRequestInterceptor((req) => Promise.resolve(rewrite(req)));
    } else if (typeof dashPlayer.getRequestInterceptor === "function") {
      dashPlayer.getRequestInterceptor(rewrite);
    }
    if (typeof dashPlayer.addResponseInterceptor === "function") {
      dashPlayer.addResponseInterceptor((res) => {
        try {
          if (res && res.url && isProxiedUrl(res.url)) res.url = unwrapProxiedUrl(res.url);
        } catch (e) { /* leave response untouched */ }
        return Promise.resolve(res);
      });
    }
  }
  dashPlayer.initialize(els.video, url, true);
  const myGen = state._gen;
  dashPlayer.on(dashjs.MediaPlayer.events.PLAYBACK_METADATA_LOADED, () => {
    if (myDash !== dashPlayer || myGen !== state._gen) return;
    if (state.moreOpen) renderMorePanel();
    attemptPlay();
  });
  if (dashjs.MediaPlayer.events.TRACKS_AVAILABLE) {
    dashPlayer.on(dashjs.MediaPlayer.events.TRACKS_AVAILABLE, () => {
      if (myDash !== dashPlayer || myGen !== state._gen) return;
      if (state.moreOpen) renderMorePanel();
    });
  }
  dashPlayer.on(dashjs.MediaPlayer.events.ERROR, (e) => {
    if (myDash !== dashPlayer || myGen !== state._gen) return;
    const code = e && e.error ? e.error.code : "";
    const msg = e && e.error ? (e.error.message || "") : "";
    const errors = (typeof dashjs !== "undefined" && dashjs.MediaPlayer && dashjs.MediaPlayer.errors) || {};
    const isManifestFailure = code === errors.MANIFEST_LOADER_LOADING_FAILURE_ERROR_CODE ||
               code === errors.MANIFEST_LOADER_PARSING_FAILURE_ERROR_CODE ||
               code === errors.DOWNLOAD_ERROR_ID_MANIFEST_CODE ||
               /manifest/i.test(String(msg));
    const isSegmentFailure = code === errors.DOWNLOAD_ERROR_ID_CONTENT_CODE ||
               code === errors.DOWNLOAD_ERROR_ID_INITIALIZATION_CODE ||
               code === errors.DOWNLOAD_ERROR_ID_SIDX_CODE ||
               code === errors.FRAGMENT_LOADER_LOADING_FAILURE_ERROR_CODE ||
               /download|segment|network|404|403|timeout/i.test(String(msg));
    const isCodecFailure = code === errors.MEDIASOURCE_TYPE_UNSUPPORTED_CODE ||
        code === errors.CAPABILITY_MEDIASOURCE_ERROR_CODE ||
        /capabilit|codec|notsupported/i.test(String(msg));
    const isDrmFailure = isDashDrmFailure(code, msg, errors);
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
  state._nativeFallback = false;
  setStatus(`Direct playback failed — retrying via proxy ${idx + 1}/${chain.length}… (URL visible to proxy operator)`);
  play(entry, state.current, chain[idx]);
  return true;
}

async function sniffStreamUrl(url) {
  // Extensionless / script provider URLs often serve HLS, raw MPEG-TS or
  // MP4 behind the same path. A tiny CORS GET (aborted after the first 4 KB)
  // identifies the response instead of guessing from the URL shape alone.
  if (typeof fetch !== "function") return "";
  const ctl = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = setTimeout(() => { if (ctl) { try { ctl.abort(); } catch (e) {} } }, 3500);
  let reader = null;
  try {
    const res = await fetch(url, ctl ? { signal: ctl.signal } : undefined);
    if (!res || !res.ok) return "";
    const ct = String((res.headers && typeof res.headers.get === "function" && res.headers.get("content-type")) || "").toLowerCase();
    const ctKind = classifyStreamProbe(ct, new Uint8Array(0));
    if (ctKind) {
      try {
        if (res.body && typeof res.body.cancel === "function") {
          const p = res.body.cancel();
          if (p && typeof p.catch === "function") p.catch(() => {});
        }
      } catch (e) { /* body already closed */ }
      return ctKind;
    }
    const chunks = [];
    let total = 0;
    if (res.body && typeof res.body.getReader === "function") {
      reader = res.body.getReader();
      while (total < 4096) {
        const part = await reader.read();
        if (part.done) break;
        if (!part.value) continue;
        const bytes = part.value instanceof Uint8Array ? part.value : new Uint8Array(part.value);
        chunks.push(bytes);
        total += bytes.length;
      }
      try { await reader.cancel(); } catch (e) { /* stream teardown */ }
      reader = null;
    } else if (typeof res.arrayBuffer === "function") {
      const buf = new Uint8Array(await res.arrayBuffer());
      chunks.push(buf.slice(0, 4096));
      total = Math.min(buf.length, 4096);
    }
    const bytes = new Uint8Array(Math.min(total, 4096));
    let off = 0;
    for (const c of chunks) {
      if (off >= bytes.length) break;
      const take = Math.min(bytes.length - off, c.length);
      bytes.set(c.subarray(0, take), off);
      off += take;
    }
    return classifyStreamProbe(ct, bytes) || "";
  } catch (e) {
    return "";
  } finally {
    clearTimeout(timer);
    try { if (reader) reader.cancel(); } catch (e) { /* aborted probe */ }
  }
}

function guessUnknownStreamKind(url) {
  const nativeHls = !!els.video.canPlayType("application/vnd.apple.mpegurl");
  const hlsOk = typeof Hls !== "undefined" && typeof Hls.isSupported === "function" && Hls.isSupported();
  const tsOk = typeof mpegts !== "undefined" && typeof mpegts.isSupported === "function" && mpegts.isSupported();
  if (isLikelyRawTsUrl(url) && tsOk) return "mpegts";
  if (nativeHlsPreferred(navigator.userAgent || "", nativeHls, hlsOk)) return "hls";
  if (hlsOk) return "hls";
  if (nativeHls) return "hls";
  if (tsOk) return "mpegts";
  return "media";
}

function playProbedStream(entry, url, hintKind) {
  const gen = state._gen;
  const finish = (kind) => {
    if (gen !== state._gen) return;
    const picked = kind || hintKind || guessUnknownStreamKind(url);
    setStatus("");
    play(entry, state.current, url, picked || "media");
  };
  if (typeof fetch !== "function") { finish(""); return; }
  setStatus("Detecting stream format…");
  sniffStreamUrl(url).then((kind) => finish(kind), () => finish(""));
}

function playMpegts(entry, url, kind) {
  if (typeof mpegts === "undefined" || !mpegts.isSupported()) {
    failCurrent("This browser cannot play MPEG-TS/FLV streams (needs MediaSource; on iPhone/iPad use iOS 17.1+ or native HLS)");
    return;
  }
  requireProxyNotice(entry, url);
  const myGen = state._gen;
  try {
    mpegtsPlayer = mpegts.createPlayer(
      { type: kind === "flv" || isFlvUrl(url) ? "flv" : "mpegts", isLive: true, url },
      {
        enableWorker: true,
        enableStashBuffer: false,
        stashInitialSize: 128,
        lazyLoad: false,
        autoCleanupSourceBuffer: true,
        liveBufferLatencyChasing: true,
        liveBufferLatencyMinRemain: 0.5
      }
    );
    const myPlayer = mpegtsPlayer;
    mpegtsPlayer.on(mpegts.Events.ERROR, (_type, detail) => {
      if (myPlayer !== mpegtsPlayer || myGen !== state._gen) return;
      if (state.useProxy && retryWithProxy(entry)) return;
      failCurrent("MPEG-TS stream error: " + (detail || "network or codec"));
    });
    mpegtsPlayer.attachMediaElement(els.video);
    mpegtsPlayer.load();
    attemptPlay();
  } catch (e) {
    failCurrent("MPEG-TS playback error");
  }
}

function play(entry, idx, urlOverride, kindOverride) {
  flushLastPosition();
  state.current = idx;
  if (!urlOverride) saveLastChannel(entry);
  // Generation token: every play() invalidates callbacks (play()
  // rejections, hls/dash error handlers, failCurrent timers) captured
  // by the previous channel, so a dying stream can't fail the new one.
  state._gen++;
  if (state._skipTimer) { clearTimeout(state._skipTimer); state._skipTimer = null; }
  if (!urlOverride) { state._triedProxy = false; state._proxyIdx = 0; state._nativeFallback = false; state._nativeDrmTried = false; state._recoverCount = 0; state._recoverAt = 0; state._netRetryAt = 0; state._stallRecoveries = 0; }
  const url = urlOverride || entry.url;
  stopPlayback();
  els.stage.classList.add("loading");
  els.video.removeAttribute("src");
  requireProxyNotice(entry, url);
  if (entry.vlc && (entry.vlc["http-user-agent"] || entry.vlc["http-referrer"])) {
    setStatus("This stream needs a custom User-Agent/Referer — a browser player cannot send those, so it will likely fail. Direct playback only.");
  }
  const hintKind = kindOverride || streamKind(url, entry);
  if (!kindOverride && !hasTrustedMediaPath(url) && !kodiManifestKind(entry)) {
    playProbedStream(entry, url, hintKind);
    els.stage.classList.add("playing");
    renderList();
    renderNow();
    if (state.moreOpen) renderMorePanel();
    return;
  }
  const kind = hintKind || guessUnknownStreamKind(url);
  if ("disableRemotePlayback" in els.video) els.video.disableRemotePlayback = false;
  if (kind === "dash") {
    playDash(entry, url);
    els.stage.classList.add("playing");
    renderList();
    renderNow();
    return;
    }
  if (kind === "mpegts" || kind === "flv") {
    playMpegts(entry, url, kind);
    els.stage.classList.add("playing");
    renderList();
    renderNow();
    if (state.moreOpen) renderMorePanel();
    return;
  }
  const isHls = kind === "hls";
  const nativeHls = !!els.video.canPlayType("application/vnd.apple.mpegurl");
  const hlsOk = typeof Hls !== "undefined" && typeof Hls.isSupported === "function" && Hls.isSupported();
  const proxyNeeded = dashNeedsProxy(entry, url) || state._triedProxy;
  const preferNative = nativeHls && (state._nativeFallback || !hlsOk || (nativeHlsPreferred(navigator.userAgent || "", nativeHls, hlsOk) && !proxyNeeded));
  const useNativeHls = isHls && preferNative;
  if (isHls && !useNativeHls && hlsOk) {
    // ManagedMediaSource on iOS needs remote playback disabled or AirPlay can
    // hijack the managed buffer (hls.js handles MMS itself).
    if ("disableRemotePlayback" in els.video && typeof ManagedMediaSource !== "undefined") els.video.disableRemotePlayback = true;
    // When the manifest came through a proxy (or the stream is
    // http/IP-literal on an https page), hls.js fetches child
    // playlists and segments at their absolute URLs directly and
    // re-hits the same block. Rewrite every proxied-mode request
    // (including https CORS-missing segments) through the active
    // proxy via a custom loader (the loader subclasses XHRLoader).
    let hlsLoader = undefined;
    const segProxyFn = activeProxyFor(entry, url);
    if (segProxyFn && Hls.DefaultConfig && Hls.DefaultConfig.loader) {
      const BaseLoader = Hls.DefaultConfig.loader;
      hlsLoader = class extends BaseLoader {
        load(context, config, callbacks) {
          const u = context && context.url ? String(context.url) : "";
          if (u && /^https?:\/\//i.test(u) && !isProxiedUrl(u)) {
            context.url = segProxyFn(stripFragment(u));
          }
          if (callbacks && typeof callbacks.onSuccess === "function") {
            const onSuccess = callbacks.onSuccess;
            callbacks = Object.assign({}, callbacks, {
              onSuccess(...args) {
                const response = args[0];
                if (response && response.url && isProxiedUrl(response.url)) response.url = unwrapProxiedUrl(response.url);
                return onSuccess.apply(this, args);
              }
            });
          }
          return super.load(context, config, callbacks);
        }
      };
    }
    const hlsConfig = {
      enableWorker: true,
      capLevelToPlayerSize: true,
      capLevelOnFPSDrop: true,
      // Keep the user's manual quality pin across transient frag
      // errors instead of silently resetting manualLevel to Auto
      // (hls.js default behavior; fatal NETWORK_ERROR still walks
      // the proxy / fail path above).
      preserveManualLevelOnError: true,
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
    const refreshMoreTracks = (_evt, data) => {
      if (myHls !== hls || myGen !== state._gen) return;
      if (data && typeof data.level === "number") state._qualityPlaying = data.level;
      if (state.moreOpen) renderMorePanel();
    };
    if (Hls.Events.AUDIO_TRACKS_UPDATED) hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, refreshMoreTracks);
    if (Hls.Events.SUBTITLE_TRACKS_UPDATED) hls.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, refreshMoreTracks);
    if (Hls.Events.LEVEL_SWITCHED) hls.on(Hls.Events.LEVEL_SWITCHED, refreshMoreTracks);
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
        state._qualityPlaying = start;
      }
      if (state.moreOpen) renderMorePanel();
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
      if (/manifestIncompatible|manifestNoCodecs/i.test(details)) {
        failCurrent("No rendition this browser can decode");
        return;
      }
      const isKeyLoad = isHlsKeyLoadFailure(details);
      if (isKeyLoad) {
        if (retryWithProxy(entry)) return;
        failCurrent("HLS key failed to load (AES key blocked or unreachable)");
        return;
      }
      if (type === Hls.ErrorTypes.KEY_SYSTEM_ERROR || isHlsDrmFailure(type, details)) {
        // Native HLS on Safari/Android Chrome can decrypt streams hls.js
        // has no drmSystems for; retry natively before declaring DRM.
        if (nativeHls && !state._nativeDrmTried) {
          state._nativeDrmTried = true;
          state._nativeFallback = true;
          setStatus("Trying native HLS playback…");
          play(entry, state.current, entry.url);
          return;
        }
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
          state.qualityPin = next;
          state._qualityPlaying = next;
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
      failCurrent("Stream error: " + (details || "fatal"));
    });
  } else if (isHls && !useNativeHls) {
    failCurrent("This browser cannot play HLS (needs MediaSource or native HLS support)");
    return;
  } else {
    if ("disableRemotePlayback" in els.video) els.video.disableRemotePlayback = false;
    els.video.src = url;
    attemptPlay();
  }
  els.stage.classList.add("playing");
  renderList();
  renderNow();
  if (state.moreOpen) renderMorePanel();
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
    // Skip over hidden channels too: landing on one would just fail
    // again and burn budget. The chain counts tried entries.
    if (state._skipChain <= state.entries.length) {
      setStatus(reason + " — skipping to next channel…");
      const gen = state._gen;
      if (state._skipTimer) clearTimeout(state._skipTimer);
      state._skipTimer = setTimeout(() => {
        state._skipTimer = null;
        if (gen !== state._gen) return;
        step(1, { skipHidden: true });
      }, 600);
      return;
    }
  }
  state._skipChain = 0;
}

function stopPlayback() {
  if (els.stage) els.stage.classList.remove("loading");
  state.qualityPin = -1;
  state._qualityPlaying = -1;
  if (hls) { try { hls.destroy(); } catch (e) { /* already torn down */ } hls = null; }
  if (dashPlayer) { try { dashPlayer.destroy(); } catch (e) {} dashPlayer = null; }
  if (mpegtsPlayer) {
    try { mpegtsPlayer.pause(); mpegtsPlayer.unload(); mpegtsPlayer.detachMediaElement(); mpegtsPlayer.destroy(); } catch (e) {}
    mpegtsPlayer = null;
  }
  stopWatchdog();
  releaseWakeLock();
  try { els.video.pause(); } catch (e) { /* pause during teardown */ }
}

function playIndex(idx, userInitiated) {
  const e = state.entries[idx];
  if (!e) return;
  // Auto-skip hops must NOT reset the skip budget, or a playlist of
  // only dead channels loops forever. Only a user pick (or actual
  // playback progress, see the watchdog) resets it.
  if (userInitiated) state._skipChain = 0;
  // Playing a channel from inside a collapsed category re-opens
  // that category (and only that one) so its row is reachable.
  const g = e.group || "Ungrouped";
  if (state.collapsedGroups.has(g)) {
    state.collapsedGroups.delete(g);
    saveCollapsedGroups();
  }
  play(e, idx);
  // Keyboard/gesture zaps keep the playing row in view without
  // fighting a manual scroll (only when the row is off-screen).
  if (!state.sidebarHidden && els.list) {
    requestAnimationFrame(() => {
      const row = els.list.querySelector('.chan[data-idx="' + idx + '"]');
      if (row && typeof row.scrollIntoView === "function") {
        const lr = els.list.getBoundingClientRect();
        const rr = row.getBoundingClientRect();
        if (rr.bottom < lr.top || rr.top > lr.bottom) row.scrollIntoView({ block: "nearest" });
      }
    });
  }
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

// Playback lifecycle side effects that need NO Media Session API: stall
// watchdog, wake lock, recovery counters, and the VOD position
// breadcrumb/resume. Safari and Firefox have no navigator.mediaSession;
// keeping these behind that guard stranded them without stall recovery,
// wake lock, or resume.
function setupPlaybackEvents() {
  els.video.addEventListener("playing", () => {
    els.stage.classList.remove("loading");
    state._recoverCount = 0;
    state._stallRecoveries = 0;
    // Real progress also satisfies the fail-idempotency guard
    // conceptually; a fresh playing event re-arms the watchdog.
    startWatchdog();
    acquireWakeLock();
  });
  els.video.addEventListener("waiting", () => els.stage.classList.add("loading"));
  els.video.addEventListener("stalled", () => els.stage.classList.add("loading"));
  els.video.addEventListener("canplay", () => els.stage.classList.remove("loading"));
  els.video.addEventListener("emptied", () => els.stage.classList.remove("loading"));
  els.video.addEventListener("error", () => els.stage.classList.remove("loading"));
  els.video.addEventListener("pause", () => { els.stage.classList.remove("loading"); releaseWakeLock(); });
  els.video.addEventListener("loadedmetadata", maybeResumePosition);
  els.video.addEventListener("durationchange", maybeResumePosition);
  els.video.addEventListener("timeupdate", () => {
    // A waiting/stalled event can fire once on a live stream while playback
    // keeps airing; actual progress (timeupdate) proves it is not buffering.
    if (!els.video.paused && !els.video.ended) els.stage.classList.remove("loading");
    // Throttle: position-state writes are cheap but timeupdate is ~4Hz.
    const now = Date.now();
    if (!state._posStateAt || now - state._posStateAt >= 1000) {
      state._posStateAt = now;
      updateMediaPositionState();
    }
    // VOD resume breadcrumb (self-throttled to 5s; live never qualifies).
    saveLastPosition(els.video.currentTime, els.video.duration);
  });
  // A finished stream must not resurrect its end as a resume point.
  els.video.addEventListener("ended", clearLastPositionForCurrent);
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
    updateMediaPositionState();
  });
  els.video.addEventListener("pause", () => {
    navigator.mediaSession.playbackState = "paused";
    updateMediaPositionState();
  });
  els.video.addEventListener("loadedmetadata", updateMediaPositionState);
}

function step(dir, opts) {
  const skipHidden = opts && opts.skipHidden;
  if (!state.entries.length) return;
  const allowed = (i) => !skipHidden || !isHiddenEntry(state.entries[i]);
  let idx;
  if (state.shuffle) {
    let guard = 0;
    do { idx = Math.floor(Math.random() * state.entries.length); } while ((state.entries.length > 1 && idx === state.current || !allowed(idx)) && ++guard < 50);
    if (!allowed(idx)) {
      // Fall through to linear search for any usable channel.
      for (let k = 1; k <= state.entries.length; k++) {
        const cand = (state.current + k) % state.entries.length;
        if (allowed(cand) && cand !== state.current) { idx = cand; break; }
      }
    }
  } else {
    idx = state.current < 0 ? 0 : (state.current + dir + state.entries.length) % state.entries.length;
    if (!allowed(idx)) {
      let found = -1;
      for (let k = 1; k <= state.entries.length; k++) {
        const cand = (((state.current + dir * k) % state.entries.length) + state.entries.length) % state.entries.length;
        if (allowed(cand)) { found = cand; break; }
      }
      if (found < 0) return;
      idx = found;
    }
  }
  playIndex(idx);
}

// ---------- loading ----------

function applySidebarHidden(hidden, opts) {
  state.sidebarHidden = !!hidden;
  storageSet("m3u-sidebar", hidden ? "hidden" : "shown");
  document.documentElement.setAttribute("data-sidebar", hidden ? "hidden" : "shown");
  if (els.sidebarShow) {
    els.sidebarShow.setAttribute("aria-expanded", hidden ? "false" : "true");
    els.sidebarShow.setAttribute("aria-label", hidden ? "Show channel list" : "Hide channel list");
  }
  if (els.sidebarHide) els.sidebarHide.setAttribute("aria-expanded", hidden ? "false" : "true");
  if (hidden && state.sidebarOverlayOpen) setSidebarOverlay(false);
  if (state.moreOpen) renderMorePanel();
  if (!(opts && opts.silent)) setStatus(hidden ? "Channel list hidden — tap ☰ to bring it back" : "Channel list shown");
}

function isCompactWidth() {
  return !!(window.matchMedia && window.matchMedia("(max-width:599px)").matches);
}

function isSidebarMobile() {
  // Compact = phone portrait (bottom sheet). Medium = tablet portrait
  // / foldable (rail + drawer). Both use the overlay toggle instead
  // of the desktop hidden-rail. Expanded+ gets the two-pane rail.
  return isCompactWidth() || !!(window.matchMedia && window.matchMedia("(min-width:600px) and (max-width:839px)").matches);
}

function setSidebarOverlay(open) {
  state.sidebarOverlayOpen = !!open;
  document.documentElement.setAttribute("data-sidebar-open", open ? "true" : "false");
  if (els.sidebarScrim) els.sidebarScrim.hidden = !open;
  if (els.sidebarShow) els.sidebarShow.setAttribute("aria-expanded", open ? "true" : "false");
  if (els.sheetPeek) els.sheetPeek.setAttribute("aria-expanded", open ? "true" : "false");
  if (open) {
    const f = els.sidebar ? els.sidebar.querySelector("#sheet-close, #sidebar-hide, #search") : null;
    if (f && f.focus) f.focus();
  } else if (els.sidebarShow && els.sidebarShow.focus) {
    els.sidebarShow.focus();
  }
}

function toggleSidebar() {
  if (isSidebarMobile()) {
    setSidebarOverlay(!state.sidebarOverlayOpen);
    return;
  }
  applySidebarHidden(!state.sidebarHidden);
}

function lastPlaylistUrl() {
  return String(storageGet("m3u-last-playlist", "") || "").trim();
}

function saveLastPlaylist(url) {
  const clean = String(url || "").trim();
  if (clean) storageSet("m3u-last-playlist", clean);
}

function saveLastChannel(entry) {
  if (!entry || !entry.url) return;
  storageSet("m3u-last-channel", JSON.stringify({ url: entry.url, name: entry.name || "", group: entry.group || "" }));
}

// VOD resume position: {url, pos} of the channel last played, written
// throttled during playback and flushed at the moments a position can
// still change (channel switch, tab hide). Keyed by stream URL so a
// resume only seeks when the same channel comes back.
function saveLastPositionFor(entry, pos, duration, force) {
  if (!entry || !entry.url || !shouldSavePosition(pos, duration)) return;
  const now = Date.now();
  if (!force && state._posSaveAt && now - state._posSaveAt < 5000) return;
  state._posSaveAt = now;
  storageSet("m3u-last-position", JSON.stringify({ url: entry.url, pos: Math.floor(Number(pos)) }));
}

function saveLastPosition(pos, duration, force) {
  saveLastPositionFor(state.entries[state.current], pos, duration, force);
}

// Flush the outgoing channel's true position. Called from play() BEFORE
// state.current moves and while the old stream is still attached: the
// teardown pause event is queued asynchronously and cannot be attributed
// to the old entry reliably, so the switch moment does the saving.
function flushLastPosition() {
  const e = state.entries[state.current];
  if (!e) return;
  try { saveLastPositionFor(e, els.video.currentTime, els.video.duration, true); } catch (err) { /* teardown in progress */ }
}

function clearLastPositionForCurrent() {
  const saved = parseJsonSafe(storageGet("m3u-last-position", ""), null);
  const e = state.entries[state.current];
  if (saved && e && saved.url === e.url) storageSet("m3u-last-position", "");
}

// Seek the restored channel back to its saved position once metadata
// knows the duration. URL-guarded: a pending resume from a previous
// playlist/channel never seeks a different stream.
function maybeResumePosition() {
  const p = state._pendingResume;
  if (!p) return;
  const e = state.entries[state.current];
  if (!e || e.url !== p.url) { state._pendingResume = null; return; }
  const d = els.video.duration;
  // Duration can land after loadedmetadata (hls.js/dash.js apply it
  // from the manifest): stay pending until durationchange resolves it.
  if (!isFinite(d) || !(d > 0)) return;
  const target = resumeTargetFor(p.pos, d);
  state._pendingResume = null;
  if (target > 0) {
    try {
      els.video.currentTime = target;
      setStatus("Resuming “" + e.name + "” from " + formatClock(target));
    } catch (err) { /* seek rejected before data is ready: start over */ }
  }
}

function loadEntries(entries, label, opts) {
  // New playlist supersedes any in-flight URL fetch and any pending
  // auto-skip from the old list.
  state._loadToken++;
  if (state._loadAbort) { try { state._loadAbort.abort(); } catch (e) {} state._loadAbort = null; }
  if (state._skipTimer) { clearTimeout(state._skipTimer); state._skipTimer = null; }
  state.entries = entries;
  state._skipChain = 0;
  state.current = -1;
  state._pendingResume = null;
  state.filterGroup = "";
  state.filterText = "";
  state._favOnly = false;
  els.search.value = "";
  // Categories start collapsed on every fresh playlist (the playing
  // group auto-opens in renderList). Saved collapsed set is replaced
  // wholesale so groups from a previous playlist can't leak in.
  state.collapsedGroups = new Set(entries.map((e) => e.group || "Ungrouped"));
  saveCollapsedGroups();
  // A fresh playlist always lands visible: hiding the list right
  // after loading one reads as "nothing happened".
  if (state.sidebarHidden) applySidebarHidden(false, { silent: true });
  if (state.sidebarOverlayOpen) setSidebarOverlay(false);
  renderGroups();
  renderList();
  renderNow();
  stopPlayback();
  els.video.removeAttribute("src");
  els.stage.classList.remove("playing");
  setStatus(entries.length ? `${label}: ${entries.length} channels loaded` : "No channels found in that playlist");
  if (entries.length) {
    // Resume the last channel from this playlist when restoring on
    // boot (or when the same playlist is reloaded); otherwise play 0.
    let startIdx = 0;
    if (opts && opts.resumeLastChannel) {
      const last = parseJsonSafe(storageGet("m3u-last-channel", ""), null);
      if (last && last.url) {
        const found = entries.findIndex((e) => e.url === last.url);
        if (found >= 0) {
          startIdx = found;
          // Same stream also carries a saved VOD position: queue the
          // seek for loadedmetadata (duration is unknown until then).
          const pos = parseJsonSafe(storageGet("m3u-last-position", ""), null);
          if (pos && pos.url === entries[startIdx].url && Number(pos.pos) > 0) {
            state._pendingResume = { url: entries[startIdx].url, pos: Number(pos.pos) };
          }
        }
      }
    }
    playIndex(startIdx, true);
  }
}

function loadFromText(text, label, base, opts) {
  // Brief skeleton while a large playlist parses (10k+ lines can
  // jank the tab); cleared by loadEntries on the next frame for
  // small files so there's no flash.
  const isLarge = typeof text === "string" && text.length > 200000;
  if (isLarge && els.list) {
    els.list.innerHTML = `<div class="skeleton" aria-hidden="true">${`<button class="chan" tabindex="-1"><span class="logo ph"></span><span class="chan-name">Loading channels…</span></button>`.repeat(6)}</div>`;
    els.count.textContent = "Loading channels…";
  }
  const run = () => loadEntries(parseM3U(text, base), label || "Playlist", opts);
  if (isLarge) setTimeout(run, 30);
  else run();
}

const MAX_PLAYLIST_BYTES = 20 * 1024 * 1024;

async function fetchPlaylistWithCap(target, outerSignal) {
  // Per-attempt timeout + body cap: a hung proxy or a hostile URL
  // returning gigabytes must not strand the load loop or OOM the tab.
  // The outer signal aborts when a newer load supersedes this one.
  let timeoutSignal = undefined;
  try { timeoutSignal = AbortSignal.timeout(15000); } catch (e) { timeoutSignal = undefined; }
  let signal = outerSignal;
  let timeoutCtl = null;
  let timeoutTimer = null;
  let onOuterAbort = null;
  if (outerSignal && timeoutSignal && typeof AbortSignal.any === "function") {
    try { signal = AbortSignal.any([outerSignal, timeoutSignal]); } catch (e) { signal = outerSignal; }
  } else if (outerSignal && typeof AbortController !== "undefined") {
    // Older Safari/Firefox lack AbortSignal.any: link the outer abort to the
    // per-attempt timeout controller so a superseded load still stops.
    timeoutCtl = new AbortController();
    timeoutTimer = setTimeout(() => { try { timeoutCtl.abort(); } catch (e) {} }, 15000);
    onOuterAbort = () => { try { timeoutCtl.abort(); } catch (e) {} };
    if (outerSignal.aborted) onOuterAbort();
    else if (typeof outerSignal.addEventListener === "function") outerSignal.addEventListener("abort", onOuterAbort, { once: true });
    signal = timeoutCtl.signal;
  } else if (timeoutSignal) {
    signal = timeoutSignal;
  } else if (typeof AbortController !== "undefined") {
    // Older Safari/Firefox lack AbortSignal.timeout: keep the same 15s
    // per-attempt ceiling with a manual controller and clear the timer.
    timeoutCtl = new AbortController();
    timeoutTimer = setTimeout(() => { try { timeoutCtl.abort(); } catch (e) {} }, 15000);
    signal = timeoutCtl.signal;
  }
  try {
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
  } finally {
    if (timeoutTimer) clearTimeout(timeoutTimer);
    if (outerSignal && onOuterAbort && typeof outerSignal.removeEventListener === "function") outerSignal.removeEventListener("abort", onOuterAbort);
  }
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
      saveLastPlaylist(url);
      if (els.urlInput) els.urlInput.value = url;
      loadFromText(text, "Playlist", url, { resumeLastChannel: true });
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
// control afterwards is left to the native controls. The mute button is
// excluded: its own handler owns that gesture (otherwise this fires
// first and double-toggles the button's intent).
document.addEventListener("pointerdown", (ev) => {
  state.interacted = true;
  const onMuteBtn = !!(ev.target && ev.target.closest && ev.target.closest("#mute-btn"));
  if (els.video.muted && !els.video.paused && !state.muted && !onMuteBtn) {
    els.video.muted = false;
    if (els.status.textContent === "Tap anywhere to unmute") setStatus("");
  }
}, { passive: true });

function handleChanClick(ev) {
  // Category disclosure headers toggle before channel handling
  // (they share the list click delegation but are not channels).
  const gh = ev.target.closest ? ev.target.closest(".group-toggle") : null;
  if (gh) {
    if (ev.target.closest("#groups-toggle-all")) return;
    toggleGroup(gh.getAttribute("data-group") || "Ungrouped");
    return;
  }
  if (ev.target.id === "groups-toggle-all") {
    const expanding = ev.target.getAttribute("aria-expanded") !== "true";
    for (const [g] of groupEntries(state.entries.filter((e) => !isHiddenEntry(e)))) {
      if (expanding) state.collapsedGroups.delete(g);
      else state.collapsedGroups.add(g);
    }
    saveCollapsedGroups();
    renderList();
    return;
  }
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

// Logo failures anywhere (list, now) swap to initials.
document.addEventListener("error", (ev) => {
  const t = ev.target;
  if (t && t.tagName === "IMG" && t.hasAttribute("data-logo-fallback")) onLogoError(t);
}, true);

// ---------- More options wiring ----------

function currentEntry() { return state.entries[state.current] || null; }

function hideCurrentChannel() {
  const e = currentEntry();
  if (!e) return;
  state.hiddenChannels.add(keyOf(e));
  saveHidden();
  setStatus(`Hidden “${e.name}” — use More options to show hidden channels again`);
  renderGroups();
  renderList();
  renderMorePanel();
  if (state.entries.length > 1) step(1, { skipHidden: true });
  else { stopPlayback(); renderNow(); }
}

function hideCurrentGroup() {
  const e = currentEntry();
  if (!e || !e.group) return;
  state.hiddenGroups.add(e.group);
  saveHidden();
  setStatus(`Hidden group “${e.group}”`);
  if (state.filterGroup === e.group) { state.filterGroup = ""; }
  renderGroups();
  renderList();
  renderMorePanel();
  if (state.entries.some((x) => !isHiddenEntry(x))) step(1, { skipHidden: true });
  else { stopPlayback(); renderNow(); }
}

function unhideAll() {
  state.hiddenChannels.clear();
  state.hiddenGroups.clear();
  saveHidden();
  setStatus("All channels shown again");
  renderGroups();
  renderList();
  renderMorePanel();
}

async function openExternalPlayer() {
  const e = currentEntry();
  if (!e) return;
  const intent = externalPlayerIntent(e.url, e.name);
  if (intent && isAndroidBrowser()) {
    // Real anchor navigation in the click handler: Chrome requires
    // the intent tap to carry transient activation. Never timers.
    const a = document.createElement("a");
    a.href = intent;
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setStatus("Opening in your video player… (if nothing happens, the stream URL was copied instead)");
    try { await navigator.clipboard.writeText(e.url); } catch (err) { /* clipboard is only a fallback hint */ }
    return;
  }
  // Desktop/other browsers: no intent resolution. Hand the URL via
  // share sheet, else clipboard, and say plainly what happened.
  try {
    await navigator.clipboard.writeText(e.url);
    setStatus("External player needs Android intent — stream URL copied, paste it into VLC/mpv/your player");
  } catch (err) {
    setStatus("Copy blocked — long-press the URL in Now playing, then paste it into your external player");
  }
}

async function copyCurrentUrl() {
  const e = currentEntry();
  if (!e) return;
  try {
    await navigator.clipboard.writeText(e.url);
    setStatus("Stream URL copied");
  } catch (err) {
    setStatus("Copy blocked — long-press the URL in Now playing to copy it");
  }
}

async function shareCurrent() {
  const e = currentEntry();
  if (!e) return;
  const data = { title: e.name, text: e.name, url: e.url };
  try {
    if (navigator.canShare && navigator.canShare(data)) {
      await navigator.share(data);
      setStatus("Shared");
      return;
    }
    if (navigator.share && (!navigator.canShare || navigator.canShare(data) !== false)) {
      await navigator.share(data);
      setStatus("Shared");
      return;
    }
  } catch (err) {
    if (err && err.name === "AbortError") return; // user dismissed the sheet
    // fall through to clipboard
  }
  try {
    await navigator.clipboard.writeText(e.url);
    setStatus("Share unavailable here — stream URL copied instead");
  } catch (err) {
    setStatus("Share blocked — long-press the URL in Now playing to copy it");
  }
}

function applyVolume(v, keepMuted) {
  const vol = Math.min(1, Math.max(0, Number(v)));
  if (!isFinite(vol)) return;
  state.volume = vol;
  els.video.volume = vol;
  if (vol > 0 && !keepMuted) {
    // Volume implies audible: clear both element mute and the saved
    // mute preference so restart does not resurrect silence. The boot
    // restore passes keepMuted so a persisted mute survives reload.
    els.video.muted = false;
    if (state.muted) { state.muted = false; persistMutedPref(); }
  }
  storageSet("m3u-volume", String(vol));
  const slider = document.getElementById("more-volume");
  if (slider && document.activeElement !== slider) slider.value = String(Math.round(vol * 100));
  if (els.volSlider && document.activeElement !== els.volSlider) els.volSlider.value = String(Math.round(vol * 100));
  syncMuteBtn();
}

function toggleMute() {
  // The element can be muted by the autoplay fallback without state.muted;
  // one button/keys action reconciles both and persists the explicit choice.
  const next = !(els.video.muted || state.muted);
  state.muted = next;
  els.video.muted = next;
  persistMutedPref();
  syncMuteBtn();
  setStatus(next ? "Muted" : "Unmuted");
}

function syncMuteBtn() {
  if (!els.muteBtn) return;
  const m = !!(els.video.muted || state.muted);
  els.muteBtn.textContent = m ? "🔇 Muted" : "🔊 Sound";
  els.muteBtn.setAttribute("aria-pressed", m ? "true" : "false");
  els.muteBtn.setAttribute("aria-label", m ? "Unmute" : "Mute");
  els.muteBtn.classList.toggle("on", m);
}
if (els.muteBtn) els.muteBtn.addEventListener("click", toggleMute);
els.video.addEventListener("volumechange", syncMuteBtn);

function adjustVolume(delta) {
  const cur = isFinite(els.video.volume) ? els.video.volume : (isFinite(state.volume) ? state.volume : 0.7);
  applyVolume(cur + delta);
  setStatus("Volume " + Math.round(els.video.volume * 100) + "%");
}

function applyViewMode(mode) {
  state.viewMode = mode === "grid" ? "grid" : "list";
  document.documentElement.setAttribute("data-view", state.viewMode);
  storageSet("m3u-view", state.viewMode);
  if (els.viewBtn) {
    els.viewBtn.textContent = state.viewMode === "grid" ? "☰ List" : "▦ Grid";
    els.viewBtn.setAttribute("aria-pressed", state.viewMode === "grid" ? "true" : "false");
  }
  renderList();
}

function applySortMode(mode) {
  state.sortMode = ["playlist", "az", "group-order", "reverse", "number"].includes(mode) ? mode : "playlist";
  storageSet("m3u-sort", state.sortMode);
  if (els.sortSel) els.sortSel.value = state.sortMode;
  renderList();
}

function applyFitMode(mode, opts) {
  state.fitMode = mode === "cover" ? "cover" : "contain";
  document.documentElement.setAttribute("data-fit", state.fitMode === "cover" ? "cover" : "contain");
  if (els.video) els.video.style.objectFit = state.fitMode;
  storageSet("m3u-fit", state.fitMode);
  if (els.fitBtn) {
    els.fitBtn.textContent = state.fitMode === "cover" ? "⛶ Fill" : "⛶ Fit";
    els.fitBtn.setAttribute("aria-pressed", state.fitMode === "cover" ? "true" : "false");
    els.fitBtn.classList.toggle("on", state.fitMode === "cover");
  }
  if (!(opts && opts.silent)) setStatus(state.fitMode === "cover" ? "Zoomed to fill" : "Zoomed to fit");
}

function stopSleepTimer() {
  if (state._sleepTimer) { clearInterval(state._sleepTimer); state._sleepTimer = null; }
}

function updateSleepChip() {
  if (!els.sleepChip) return;
  const ms = sleepRemainingMs(state.sleepUntil);
  const text = ms > 0 ? "⏱ " + formatSleepLeft(ms) : "";
  els.sleepChip.textContent = text;
  els.sleepChip.hidden = !text;
}

function armSleepTimer() {
  stopSleepTimer();
  if (!state.sleepUntil || sleepRemainingMs(state.sleepUntil) <= 0) {
    if (state.sleepUntil) {
      state.sleepUntil = 0;
      state.sleepSetMinutes = 0;
      storageSet("m3u-sleep-until", "0");
      storageSet("m3u-sleep-min", "0");
    }
    updateSleepChip();
    return;
  }
  state._sleepTimer = setInterval(() => {
    if (sleepRemainingMs(state.sleepUntil) > 0) { updateSleepChip(); return; }
    stopSleepTimer();
    state.sleepUntil = 0;
    state.sleepSetMinutes = 0;
    storageSet("m3u-sleep-until", "0");
    storageSet("m3u-sleep-min", "0");
    updateSleepChip();
    try { els.video.pause(); } catch (e) { /* already stopped */ }
    if (state.moreOpen) renderMorePanel();
    setStatus("Sleep timer ended — playback paused", true);
  }, 5000);
  updateSleepChip();
}

function applySleepTimer(minutes, opts) {
  const mins = Math.max(0, Math.round(Number(minutes) || 0));
  stopSleepTimer();
  if (mins > 0) {
    state.sleepSetMinutes = mins;
    state.sleepUntil = Date.now() + mins * 60000;
    storageSet("m3u-sleep-until", String(state.sleepUntil));
    storageSet("m3u-sleep-min", String(mins));
    armSleepTimer();
  } else {
    state.sleepUntil = 0;
    state.sleepSetMinutes = 0;
    storageSet("m3u-sleep-until", "0");
    storageSet("m3u-sleep-min", "0");
    updateSleepChip();
  }
  if (state.moreOpen) renderMorePanel();
  if (!(opts && opts.silent)) setStatus(mins > 0 ? "Sleep timer set for " + formatSleepLeft(mins * 60000) : "Sleep timer off");
}

function toggleZoomFit() {
  applyFitMode(state.fitMode === "cover" ? "contain" : "cover");
}

if (els.moreBtn) els.moreBtn.addEventListener("click", () => setMoreOpen(!state.moreOpen));
if (els.morePanel) {
  els.morePanel.addEventListener("click", (ev) => {
    const id = ev.target && ev.target.id;
    if (!id) return;
    if (id === "more-close") setMoreOpen(false);
    else if (id === "more-external") openExternalPlayer();
    else if (id === "more-hide-chan") hideCurrentChannel();
    else if (id === "more-hide-group") hideCurrentGroup();
    else if (id === "more-share") shareCurrent();
    else if (id === "more-copy-url") copyCurrentUrl();
    else if (id === "more-fav") { els.favBtn && els.favBtn.click(); }
    else if (id === "more-logos") {
      state.showLogos = !state.showLogos;
      storageSet("m3u-show-logos", state.showLogos ? "1" : "0");
      renderList(); renderMorePanel();
      setStatus(state.showLogos ? "Channel logos on" : "Channel logos off");
    } else if (id === "more-shuffle") { els.shuffleBtn && els.shuffleBtn.click(); renderMorePanel(); }
    else if (id === "more-autoskip") { els.autoskipBtn && els.autoskipBtn.click(); renderMorePanel(); }
    else if (id === "more-proxy") { els.proxyBtn && els.proxyBtn.click(); renderMorePanel(); }
    else if (id === "more-grid") { applyViewMode(state.viewMode === "grid" ? "list" : "grid"); renderMorePanel(); }
    else if (id === "more-gestures") {
      state.gestures = !state.gestures;
      storageSet("m3u-gestures", state.gestures ? "1" : "0");
      renderMorePanel();
      setStatus(state.gestures ? "Swipe gestures on" : "Swipe gestures off");
    }
    else if (id === "more-sidebar") { toggleSidebar(); renderMorePanel(); }
    else if (id === "more-install") {
      if (_installPrompt) {
        _installPrompt.prompt();
        _installPrompt.userChoice.then((choice) => {
          setStatus(choice && choice.outcome === "accepted" ? "Installing…" : "Install dismissed");
          _installPrompt = null;
          renderMorePanel();
        }).catch(() => { _installPrompt = null; renderMorePanel(); });
      } else setStatus("Install is not available here — use your browser menu → Install app");
    }
    else if (id === "more-unhide") unhideAll();
    else if (id === "more-clear-favs") {
      if (window.confirm("Clear all favorites on this device?")) {
        state.favorites.clear(); saveFavs(); renderList(); renderNow(); renderMorePanel();
        setStatus("Favorites cleared");
      }
    }
  });
  els.morePanel.addEventListener("change", (ev) => {
    const elx = ev.target;
    if (!elx || !elx.id) return;
    const v = Number(elx.value);
    if (elx.id === "more-audio") setAudioTrack(v);
    else if (elx.id === "more-subs") setSubtitleTrack(v);
    else if (elx.id === "more-quality") {
      const opt = elx.selectedOptions && elx.selectedOptions[0];
      const isAuto = opt && (opt.hasAttribute("data-quality-auto") || opt.value === "-1");
      const idxAttr = opt && opt.getAttribute("data-quality-idx");
      const idx = idxAttr != null ? Number(idxAttr) : v;
      setQualityLevel(isAuto ? -1 : idx);
    }
    else if (elx.id === "more-volume") applyVolume(v / 100);
    else if (elx.id === "more-sleep") applySleepTimer(v);
  });
  els.morePanel.addEventListener("input", (ev) => {
    if (ev.target && ev.target.id === "more-volume") applyVolume(Number(ev.target.value) / 100);
  });
}
document.addEventListener("keydown", (ev) => {
  // Escape closes the innermost open layer first: history dropdown,
  // then More panel. (Mobile drawer Escape is handled separately.)
  if (ev.key !== "Escape") return;
  const openCombo = historyCombos.find((c) => c.open);
  if (openCombo) { closeHistoryCombo(openCombo); return; }
  if (state.moreOpen) setMoreOpen(false);
});

els.search.addEventListener("input", () => {
  state.filterText = els.search.value;
  if (els.searchClear) els.searchClear.hidden = !els.search.value;
  renderList();
});
if (els.searchClear) els.searchClear.addEventListener("click", () => {
  els.search.value = "";
  state.filterText = "";
  els.searchClear.hidden = true;
  renderList();
  els.search.focus && els.search.focus();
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
function syncShuffleBtn() {
  if (!els.shuffleBtn) return;
  els.shuffleBtn.classList.toggle("on", state.shuffle);
  els.shuffleBtn.setAttribute("aria-pressed", state.shuffle ? "true" : "false");
  els.shuffleBtn.textContent = state.shuffle ? "🔀 Shuffle on" : "🔀 Shuffle";
}
els.shuffleBtn.addEventListener("click", () => {
  state.shuffle = !state.shuffle;
  storageSet("m3u-shuffle", state.shuffle ? "1" : "0");
  syncShuffleBtn();
});
syncShuffleBtn();
els.favBtn.addEventListener("click", () => {
  const e = state.entries[state.current];
  if (!e) return;
  const k = keyOf(e);
  if (state.favorites.has(k)) state.favorites.delete(k); else state.favorites.add(k);
  saveFavs();
  renderList();
  renderNow();
});

if (els.shareBtn) els.shareBtn.addEventListener("click", () => shareCurrent());
if (els.sortSel) els.sortSel.addEventListener("change", () => applySortMode(els.sortSel.value));
if (els.viewBtn) els.viewBtn.addEventListener("click", () => applyViewMode(state.viewMode === "grid" ? "list" : "grid"));
if (els.fitBtn) els.fitBtn.addEventListener("click", toggleZoomFit);
if (els.volSlider) els.volSlider.addEventListener("input", () => applyVolume(Number(els.volSlider.value) / 100));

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
  // Enter fetches unless a history suggestion is actively highlighted
  // (the combobox handler above already preventDefaulted + picked).
  if (ev.key === "Enter" && !ev.defaultPrevented) el("load-url").click();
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
  // Ctrl/Cmd+B toggles the sidebar everywhere except while typing
  // (the standard VS Code/Discord convention); Escape closes the
  // mobile drawer first, then the More panel.
  if ((ev.ctrlKey || ev.metaKey) && (ev.key === "b" || ev.key === "B")) {
    const t0 = ev.target;
    const typing = t0 === els.search || t0 === els.urlInput || t0 === el("paste-area") || (t0 && typeof t0 === "object" && (t0.tagName === "TEXTAREA" || t0.isContentEditable));
    if (!typing) { ev.preventDefault(); toggleSidebar(); }
    return;
  }
  if (ev.key === "Escape" && state.sidebarOverlayOpen) { setSidebarOverlay(false); return; }
  // OS/browser chords (Ctrl+F, Alt+Left, Cmd+M…) stay theirs: modifier
  // combos must never double as app hotkeys.
  if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
  const t = ev.target;
  // Every form control keeps its own keys: typing (search/URL/paste),
  // select navigation, and range-slider arrows must not double-fire
  // app hotkeys (ArrowUp on the volume slider used to move it twice,
  // and ←/→ zapped channels while the slider had focus).
  if (t && typeof t === "object" && (t.tagName === "INPUT" || t.tagName === "SELECT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
  // A focused button/link keeps keyboard activation (Enter/Space); don't
  // hijack Space as play/pause or arrows as channel zaps for it.
  if (t && typeof t.closest === "function" && t.closest("button, a, [role='button'], [role='link'], summary")) return;
  if (ev.key === "ArrowRight") { state._skipChain = 0; step(1); }
  else if (ev.key === "ArrowLeft") { state._skipChain = 0; step(-1); }
  else if (ev.key === "j" || ev.key === "J") { state._skipChain = 0; step(1); }
  else if (ev.key === "k" || ev.key === "K") { state._skipChain = 0; step(-1); }
  else if (ev.key === " ") {
    ev.preventDefault();
    if (els.video.paused) attemptPlay(); else els.video.pause();
  }
  else if (ev.key === "ArrowUp") { ev.preventDefault(); adjustVolume(0.05); }
  else if (ev.key === "ArrowDown") { ev.preventDefault(); adjustVolume(-0.05); }
  else if (ev.key === "m" || ev.key === "M") {
    toggleMute();
  }
  else if (ev.key === "f" || ev.key === "F") toggleFullscreenSafe();
  else if (ev.key === "p" || ev.key === "P") togglePipSafe();
  else if (ev.key === "z" || ev.key === "Z") toggleZoomFit();
  else if (ev.key === "?") setHelpOpen(!state.helpOpen);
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

const emptyOpen = el("empty-open"), emptySample = el("empty-sample"), emptyPaste = el("empty-paste");
if (emptyOpen) emptyOpen.addEventListener("click", () => els.fileInput.click());
if (emptySample) emptySample.addEventListener("click", () => el("sample-btn").click());
if (emptyPaste) emptyPaste.addEventListener("click", () => el("paste-btn").click());

const THEMES = ["default", "greenit", "bluney", "yellen", "mono"];

function requestStageFullscreen() {
  // Fullscreen the stage wrapper (never the bare video): the whole
  // subtree renders, so gestures/controls keep working. Falls back
  // to video webkit fullscreen (iPhone Safari, which cannot
  // fullscreen arbitrary elements).
  const root = els.stage || document.documentElement;
  const req = root.requestFullscreen || root.webkitRequestFullscreen || root.mozRequestFullScreen || root.msRequestFullscreen;
  if (req) {
    const p = req.call(root);
    if (p && p.catch) p.catch(() => setStatus("Fullscreen is not available here"));
    return true;
  }
  const enterVideo = els.video.webkitEnterFullscreen || els.video.webkitEnterFullScreen;
  if (typeof enterVideo === "function") { enterVideo.call(els.video); return true; }
  return false;
}

function applyTheme(name) {
  const theme = THEMES.includes(name) ? name : "default";
  if (theme === "default") document.documentElement.removeAttribute("data-theme");
  else document.documentElement.setAttribute("data-theme", theme);
  if (els.themeSel) els.themeSel.value = theme;
  storageSet("m3u-theme", theme);
}
if (els.themeSel) els.themeSel.addEventListener("change", () => applyTheme(els.themeSel.value));
applyTheme(storageGet("m3u-theme", "default"));

function syncAutoskipBtn() {
  if (!els.autoskipBtn) return;
  els.autoskipBtn.classList.toggle("on", state.autoSkip);
  els.autoskipBtn.setAttribute("aria-pressed", state.autoSkip ? "true" : "false");
  els.autoskipBtn.textContent = state.autoSkip ? "⏭ Auto-skip on" : "⏭ Auto-skip";
}
if (els.autoskipBtn) els.autoskipBtn.addEventListener("click", () => {
  state.autoSkip = !state.autoSkip;
  storageSet("m3u-autoskip", state.autoSkip ? "1" : "0");
  syncAutoskipBtn();
});
syncAutoskipBtn();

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

function pipSupported() {
  return "pictureInPictureEnabled" in document && document.pictureInPictureEnabled && typeof els.video.requestPictureInPicture === "function" && !els.video.disablePictureInPicture;
}

function pipReady() {
  const v = els.video;
  // Spec floor: HAVE_METADATA (1) + a video track. hasVideoTrack /
  // getVideoPlaybackQuality are non-standard probes; videoWidth is
  // the interoperable signal. Do NOT hard-require videoWidth > 0
  // alone: brief MSE metadata lag made the button look dead.
  if (v.readyState < 1) return false;
  if (typeof v.hasVideoTrack === "boolean") return v.hasVideoTrack;
  return true;
}

function syncPipButton() {
  if (!els.pipBtn) return;
  const inPip = !!document.pictureInPictureElement;
  // Gate ONLY on support (+ not busy). Readiness is reported in the
  // click itself: disabling the button on a flaky readyState probe
  // read as "PiP doesn't work" with zero feedback.
  els.pipBtn.disabled = _pipBusy || (!inPip && !pipSupported());
  els.pipBtn.textContent = inPip ? "⧉ Exit PiP" : "⧉ PiP";
  els.pipBtn.setAttribute("aria-label", inPip ? "Exit picture-in-picture" : "Enter picture-in-picture");
}
let _pipBusy = false;
function handlePipError(err) {
  const name = err && err.name ? err.name : "";
  if (name === "NotAllowedError") setStatus("Picture-in-picture blocked — tap PiP again while the video is playing");
  else if (name === "InvalidStateError") setStatus("Picture-in-picture needs video frames first — press play, then PiP");
  else if (name === "NotSupportedError") setStatus("Picture-in-picture is not supported for this stream/browser");
  else if (name === "SecurityError") setStatus("Picture-in-picture blocked by this site's policy");
  else setStatus("Picture-in-picture failed (" + (name || "unknown") + ") — try again while playing");
  return name;
}
if (els.pipBtn) els.pipBtn.addEventListener("click", () => {
  // NON-async handler: call requestPictureInPicture() synchronously
  // in the activation window. An async prefix (awaiting anything,
  // even a resolved promise) can burn transient activation on
  // Android Chrome and surface as a silent NotAllowedError.
  if (_pipBusy) return;
  if (document.pictureInPictureElement) {
    const p = document.exitPictureInPicture();
    if (p && p.catch) p.catch(() => {});
    syncPipButton();
    return;
  }
  if (!pipSupported()) {
    setStatus("Picture-in-picture is not available in this browser (or is blocked by policy)");
    syncPipButton();
    return;
  }
  if (!pipReady()) {
    setStatus("Picture-in-picture needs the video playing first — start a channel, then tap PiP");
    syncPipButton();
    return;
  }
  _pipBusy = true;
  els.pipBtn.disabled = true;
  let promise = null;
  let syncError = null;
  try {
    promise = els.video.requestPictureInPicture();
  } catch (err) {
    syncError = err;
  }
  if (syncError) {
    _pipBusy = false;
    handlePipError(syncError);
    syncPipButton();
    return;
  }
  Promise.resolve(promise).then(() => {
    _pipBusy = false;
    setStatus("Picture-in-picture on");
    syncPipButton();
  }).catch((err) => {
    _pipBusy = false;
    handlePipError(err);
    syncPipButton();
  });
});
document.addEventListener("enterpictureinpicture", syncPipButton, true);
document.addEventListener("leavepictureinpicture", syncPipButton, true);
els.video.addEventListener("loadedmetadata", syncPipButton);
els.video.addEventListener("canplay", syncPipButton);
els.video.addEventListener("playing", syncPipButton);
els.video.addEventListener("emptied", syncPipButton);
syncPipButton();

if (els.exportBtn) els.exportBtn.addEventListener("click", () => {
  if (!state.entries.length) { setStatus("No playlist loaded to export"); return; }
  const blob = new Blob([exportM3U(state.entries)], { type: "audio/x-mpegurl" });
  const a = document.createElement("a");
  const url = URL.createObjectURL(blob);
  a.href = url;
  a.download = "playlist.m3u";
  a.click();
  // Revoke after the click has had time to start the download. Each
  // export reclaims exactly its own URL — the old shared guard skipped
  // the previous export's revoke whenever a second one landed within
  // 2s, leaking its blob.
  setTimeout(() => URL.revokeObjectURL(url), 2000);
});

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && !els.video.paused && !els.video.ended) acquireWakeLock();
});

window.addEventListener("pagehide", () => { flushLastPosition(); releaseWakeLock(); });

// History dropdown on the playlist URL bar only. Channel search
// stays a plain live filter above.
wireHistoryCombo(els.urlInput, els.urlHistoryList);
document.addEventListener("pointerdown", (ev) => {
  const t = ev.target;
  if (t && t.closest && (t.closest(".combo-wrap") || t.closest(".hist-rm-mirror"))) return;
  closeAllHistoryCombos();
}, true);

// ---------- Polish: gestures, help, install ----------

function setHelpOpen(open) {
  state.helpOpen = open;
  if (els.helpPanel) {
    els.helpPanel.hidden = !open;
    if (open) els.helpPanel.innerHTML = `<div class="more-head"><strong>Keyboard &amp; gestures</strong><button type="button" class="hist-rm" id="help-close" aria-label="Close help">×</button></div>`
      + `<p class="more-note">Space play/pause · ←/→ or J/K previous/next channel · ↑/↓ volume · M mute · F fullscreen · P picture-in-picture · Z fit/fill · Ctrl/Cmd+B hide/show sidebar · ? this help</p>`
      + `<p class="more-note">On the video: tap play/pause, swipe left/right changes channel, swipe up/down volume, long-press toggles fit/fill. Swipe from the left edge opens the channel list. On phones, swipe up on the bottom bar for channels. Sleep timer lives in More options; gestures can be turned off there too.</p>`;
  }
}
if (els.helpPanel) els.helpPanel.addEventListener("click", (ev) => {
  if (ev.target && ev.target.id === "help-close") setHelpOpen(false);
});

function toggleFullscreenSafe() {
  const doc = document;
  if (doc.fullscreenElement || doc.webkitFullscreenElement || doc.mozFullScreenElement || doc.msFullscreenElement) {
    const exit = doc.exitFullscreen || doc.webkitExitFullscreen || doc.mozCancelFullScreen || doc.msExitFullscreen;
    if (exit) { const p = exit.call(doc); if (p && p.catch) p.catch(() => {}); }
    return;
  }
  if (!requestStageFullscreen()) setStatus("Fullscreen is not available here");
}



function togglePipSafe() {
  // Direct call in the keydown handler: programmatic button.click()
  // does not reliably carry transient activation to
  // requestPictureInPicture on Android Chrome.
  if (document.pictureInPictureElement) {
    const p = document.exitPictureInPicture();
    if (p && p.catch) p.catch(() => {});
    syncPipButton();
    return;
  }
  if (!pipSupported() || !pipReady()) {
    if (els.pipBtn) els.pipBtn.click();
    return;
  }
  if (_pipBusy) return;
  _pipBusy = true;
  if (els.pipBtn) els.pipBtn.disabled = true;
  let promise = null, syncError = null;
  try { promise = els.video.requestPictureInPicture(); } catch (err) { syncError = err; }
  if (syncError) { _pipBusy = false; handlePipError(syncError); syncPipButton(); return; }
  Promise.resolve(promise).then(() => {
    _pipBusy = false; setStatus("Picture-in-picture on"); syncPipButton();
  }).catch((err) => {
    _pipBusy = false; handlePipError(err); syncPipButton();
  });
}

// Video-area gestures: horizontal swipe = channel, vertical swipe =
// continuous volume (moved distance mapped to volume), single tap =
// play/pause, long-press = zoom-to-fill toggle. Only touch/pen, only
// on the video surface (never on native controls). Multi-pointer
// (pinch / two-finger) cancels the gesture instead of misfiring a
// channel jump: pointers are tracked by id and any second pointer
// aborts. touch-action:none on the stage (CSS) keeps the browser
// from stealing the stream, so pointermove actually arrives.
(function initVideoGestures() {
  const v = els.video;
  if (!v || !els.stage) return;
  const pointers = new Map(); // pointerId -> {x,y}
  let primaryId = null, sx = 0, sy = 0, st = 0, startVol = 0.7, multi = false;
  let longPressTimer = null, longPressed = false;
  const clearLong = () => { if (longPressTimer) { clearTimeout(longPressTimer); longPressTimer = null; } };
  const onControls = (elx) => !!(elx && elx.closest && (elx.closest("button") || elx.closest("input") || elx.closest("select") || elx.closest("a")));
  const resetGesture = () => {
    pointers.clear(); primaryId = null; multi = false; longPressed = false; clearLong();
  };
  els.stage.addEventListener("pointerdown", (ev) => {
    if (!state.gestures) return;
    if (ev.pointerType !== "touch" && ev.pointerType !== "pen") return;
    if (onControls(ev.target)) return;
    if (ev.target !== v) return;
    pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (pointers.size > 1) { multi = true; clearLong(); return; }
    primaryId = ev.pointerId; sx = ev.clientX; sy = ev.clientY; st = Date.now();
    startVol = isFinite(v.volume) ? v.volume : (isFinite(state.volume) ? state.volume : 0.7);
    multi = false; longPressed = false;
    clearLong();
    longPressTimer = setTimeout(() => {
      if (pointers.size !== 1 || multi) return;
      longPressed = true;
      toggleZoomFit();
    }, 550);
  }, { passive: true });
  els.stage.addEventListener("pointermove", (ev) => {
    if (!pointers.has(ev.pointerId)) return;
    pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (multi || pointers.size !== 1 || ev.pointerId !== primaryId) return;
    const dx = ev.clientX - sx, dy = ev.clientY - sy;
    // Moving cancels the long-press zoom.
    if (Math.abs(dx) > 18 || Math.abs(dy) > 18) clearLong();
    // Continuous vertical volume once clearly vertical-intent.
    if (Math.abs(dy) > 24 && Math.abs(dy) > Math.abs(dx) * 1.4) {
      applyVolume(startVol - dy / 220);
      setStatus("Volume " + Math.round(v.volume * 100) + "%");
    }
  }, { passive: true });
  const endPointer = (ev) => {
    const wasPrimary = ev.pointerId === primaryId;
    pointers.delete(ev.pointerId);
    if (ev.type === "pointercancel") {
      if (wasPrimary) resetGesture();
      return;
    }
    if (pointers.size > 0) { if (wasPrimary) primaryId = null; return; }
    const wasMulti = multi, wasLong = longPressed;
    const dx = ev.clientX - sx, dy = ev.clientY - sy;
    const adx = Math.abs(dx), ady = Math.abs(dy);
    const dur = Date.now() - st;
    resetGesture();
    if (!state.gestures || state.current < 0 || wasMulti || !wasPrimary) return;
    if (wasLong) return; // long-press already toggled zoom
    const isTap = Math.max(adx, ady) < 24 && dur < 350;
    if (isTap) {
      if (v.paused) attemptPlay(); else v.pause();
      setStatus(v.paused ? "Paused" : "Playing");
      return;
    }
    if (adx > 64 && adx > ady * 1.6) {
      state._skipChain = 0;
      step(dx < 0 ? 1 : -1);
      setStatus(dx < 0 ? "Next channel" : "Previous channel");
    }
    // Vertical swipes already applied continuously in pointermove.
  };
  els.stage.addEventListener("pointerup", endPointer, { passive: true });
  els.stage.addEventListener("pointercancel", endPointer, { passive: true });
  els.stage.addEventListener("contextmenu", (ev) => { if (ev.target === v) ev.preventDefault(); });
})();

// PWA install prompt (Android Chrome): capture, offer via status once.
let _installPrompt = null;
window.addEventListener("beforeinstallprompt", (ev) => {
  ev.preventDefault();
  _installPrompt = ev;
  setStatus("Install M3UonWeb? Use your browser menu → Install app, or tap Install in More options.");
  if (els.morePanel && state.moreOpen) renderMorePanel();
});
window.addEventListener("appinstalled", () => { _installPrompt = null; setStatus("Installed — find M3UonWeb on your home screen"); });

// Clear-filters button inside the no-results empty state.
els.list.addEventListener("click", (ev) => {
  if (ev.target && ev.target.id === "clear-filters") {
    state.filterText = ""; state.filterGroup = ""; state._favOnly = false;
    els.search.value = "";
    renderGroups(); renderList();
  }
});

// ---------- Hideable sidebar wiring ----------

if (els.sidebarHide) els.sidebarHide.addEventListener("click", () => toggleSidebar());
if (els.sidebarShow) els.sidebarShow.addEventListener("click", () => toggleSidebar());
if (els.sheetPeek) els.sheetPeek.addEventListener("click", () => setSidebarOverlay(true));
if (els.sidebarScrim) els.sidebarScrim.addEventListener("click", () => setSidebarOverlay(false));
const sheetCloseBtn = el("sheet-close");
if (sheetCloseBtn) sheetCloseBtn.addEventListener("click", () => setSidebarOverlay(false));

// Selecting a channel from the mobile drawer closes it (desktop
// rail mode keeps the list visible after a pick).
els.list.addEventListener("click", (ev) => {
  const btn = ev.target && ev.target.closest ? ev.target.closest(".chan") : null;
  if (btn && isSidebarMobile() && state.sidebarOverlayOpen) setSidebarOverlay(false);
});

// Claimed-edge swipe on mobile: rightward from the left edge opens
// the drawer, leftward from inside it closes. Small dead zone so it
// never fights the video swipe gestures (different target).
// Compact phones additionally get sheet swipes: up from the peek bar
// opens, down from the sheet handle closes.
(function initEdgeSwipe() {
  let sx = 0, sy = 0, tracking = false;
  document.addEventListener("pointerdown", (ev) => {
    if (!isSidebarMobile() || !state.gestures) return;
    if (ev.pointerType !== "touch" && ev.pointerType !== "pen") return;
    const t = ev.target;
    if (t && t.closest && (t.closest("button") || t.closest("input") || t.closest("select") || t.closest("textarea"))) return;
    sx = ev.clientX; sy = ev.clientY; tracking = true;
  }, { passive: true });
  document.addEventListener("pointerup", (ev) => {
    if (!tracking) return;
    tracking = false;
    const dx = ev.clientX - sx, dy = Math.abs(ev.clientY - sy);
    if (dy > Math.abs(dx)) return;
    if (!state.sidebarOverlayOpen && sx <= 28 && dx > 56) setSidebarOverlay(true);
    else if (state.sidebarOverlayOpen && dx < -56) setSidebarOverlay(false);
  }, { passive: true });
  document.addEventListener("pointercancel", () => { tracking = false; }, { passive: true });

  // Sheet vertical swipes (compact only): up on the peek opens,
  // down anywhere on the open sheet's top area closes.
  if (els.sheetPeek) {
    let py = 0, ptracking = false;
    els.sheetPeek.addEventListener("pointerdown", (ev) => {
      if (!isCompactWidth() || !state.gestures) return;
      if (ev.pointerType !== "touch" && ev.pointerType !== "pen") return;
      py = ev.clientY; ptracking = true;
    }, { passive: true });
    els.sheetPeek.addEventListener("pointerup", (ev) => {
      if (!ptracking) return;
      ptracking = false;
      if (py - ev.clientY > 36) setSidebarOverlay(true);
    }, { passive: true });
    els.sheetPeek.addEventListener("pointercancel", () => { ptracking = false; }, { passive: true });
  }
  if (els.sidebar) {
    let cy = 0, cx = 0, ctracking = false;
    els.sidebar.addEventListener("pointerdown", (ev) => {
      if (!isCompactWidth() || !state.sidebarOverlayOpen || !state.gestures) return;
      if (ev.pointerType !== "touch" && ev.pointerType !== "pen") return;
      const t = ev.target;
      if (t && t.closest && (t.closest("button") || t.closest("input") || t.closest("select") || t.closest("textarea"))) return;
      // Only the top strip (handle zone) starts a close swipe, so
      // list scrolling is never hijacked.
      const rect = els.sidebar.getBoundingClientRect();
      if (ev.clientY - rect.top > 64) return;
      cx = ev.clientX; cy = ev.clientY; ctracking = true;
    }, { passive: true });
    els.sidebar.addEventListener("pointerup", (ev) => {
      if (!ctracking) return;
      ctracking = false;
      const dy = ev.clientY - cy, dx = Math.abs(ev.clientX - cx);
      if (dy > 48 && dy > dx * 1.4) setSidebarOverlay(false);
    }, { passive: true });
    els.sidebar.addEventListener("pointercancel", () => { ctracking = false; }, { passive: true });
  }
})();

// Rotating/resizing across breakpoints must not strand an open
// overlay/sheet over the wrong layout (phone sheet ↔ tablet drawer
// ↔ desktop rail all use different CSS for the same aside).
if (window.matchMedia) {
  const mqMobile = window.matchMedia("(max-width:839px)");
  const mqCompact = window.matchMedia("(max-width:599px)");
  const onBreakpoint = () => {
    if (state.sidebarOverlayOpen && !isSidebarMobile()) setSidebarOverlay(false);
  };
  for (const mq of [mqMobile, mqCompact]) {
    if (mq.addEventListener) mq.addEventListener("change", onBreakpoint);
    else if (mq.addListener) mq.addListener(onBreakpoint);
  }
}

setupPlaybackEvents();
setupMediaSession();
// Restore every persisted toggle/option exactly as last left, and
// sync its visible control state (class, pressed, label, select).
syncShuffleBtn();
syncAutoskipBtn();
if (els.proxyBtn) {
  els.proxyBtn.classList.toggle("on", state.useProxy);
  els.proxyBtn.setAttribute("aria-pressed", state.useProxy ? "true" : "false");
  els.proxyBtn.textContent = state.useProxy ? "🔀 Proxy on" : "🔀 Proxy";
}
applyViewMode(state.viewMode);
if (els.sortSel) els.sortSel.value = state.sortMode;
applyVolume(state.volume, true);
els.video.muted = state.muted;
syncMuteBtn();
applyFitMode(state.fitMode, { silent: true });
applySidebarHidden(state.sidebarHidden, { silent: true });
armSleepTimer();
renderGroups();
renderList();
renderFetchHistory();
renderNow();

// Session restore: reload the last fetched playlist and resume
// its last channel, exactly as left. Nobody expects sample/file
// playlists to survive a restart (their bytes are gone); only URL
// playlists can be re-fetched. Failure is silent (status only).
(function restoreLastPlaylist() {
  const last = lastPlaylistUrl();
  if (!last) return;
  if (els.urlInput) els.urlInput.value = last;
  // Defer a frame so boot paint/settings sync land first.
  setTimeout(() => {
    if (state._loadToken !== 0 && state.entries.length) return;
    loadFromUrl(last);
  }, 0);
})();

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
