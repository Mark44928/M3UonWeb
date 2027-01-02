import assert from "node:assert";
import { readFileSync } from "node:fs";

// Extract the pure functions from js/app.js without running DOM code.
const src = readFileSync(new URL("../js/app.js", import.meta.url), "utf8");
const cut = src.indexOf("// ---------- state ----------");
if (cut < 0) throw new Error("parse section not found");
const code = src.slice(0, cut);
const fn = new Function(code + "\nreturn { parseM3U, parseExtinf, guessName, groupEntries, exportM3U, isDashUrl, isHlsUrl, isMpegtsUrl, isFlvUrl, isDirectMediaUrl, streamKind, hasTrustedMediaPath, queryStreamHint, kodiManifestKind, nativeHlsPreferred, isLikelyRawTsUrl, classifyStreamProbe, hasTsSyncBytes, channelNo, streamFormat, streamVodLabel, sleepRemainingMs, formatSleepLeft, isHlsKeyLoadFailure, isHlsDrmFailure, isDashDrmFailure, proxyChain, isProxiedUrl, isIpLiteralUrl, resolveUrl, safeLogoSrc, logoInitials, qualitySelection, qualityOptionLabel, formatClock, resumeTargetFor, shouldSavePosition };");
const { parseM3U, parseExtinf, guessName, groupEntries, exportM3U, isDashUrl, isHlsUrl, isMpegtsUrl, isFlvUrl, isDirectMediaUrl, streamKind, hasTrustedMediaPath, queryStreamHint, kodiManifestKind, nativeHlsPreferred, isLikelyRawTsUrl, classifyStreamProbe, hasTsSyncBytes, channelNo, streamFormat, streamVodLabel, sleepRemainingMs, formatSleepLeft, isHlsKeyLoadFailure, isHlsDrmFailure, isDashDrmFailure, proxyChain, isProxiedUrl, isIpLiteralUrl, resolveUrl, safeLogoSrc, logoInitials, qualitySelection, qualityOptionLabel, formatClock, resumeTargetFor, shouldSavePosition } = fn();

function mkEntry(name, group) { return { name, url: "https://x/" + encodeURIComponent(name) + ".m3u8", group: group || "", logo: "", tvgId: "", duration: "-1" }; }

let passed = 0, failed = 0;
function check(label, cond) {
  try { assert.ok(cond, label); passed++; } catch (e) { failed++; console.log("FAIL:", e.message); }
}

// Basic entries with groups/logos
const sample = `#EXTM3U
#EXTINF:-1 tvg-id="ch1" tvg-logo="https://x/logo.png" group-title="News",Channel One
https://example.com/one.m3u8
#EXTINF:-1 group-title="Sports",Channel Two
https://example.com/two.ts
https://bare.example.com/no-meta.m3u8
# a comment line
#EXTINF:-1,No Group Channel
https://example.com/three.mp4`;
const entries = parseM3U(sample);
check("4 entries", entries.length === 4);
check("name from EXTINF", entries[0].name === "Channel One");
check("group parsed", entries[0].group === "News");
check("logo parsed", entries[0].logo === "https://x/logo.png");
check("tvgId parsed", entries[0].tvgId === "ch1");
check("bare url guessed name", entries[2].name === "no-meta");
check("bare url empty group", entries[2].group === "");
check("no-group channel name", entries[3].name === "No Group Channel");

// CRLF + BOM
const crlf = "\uFEFF#EXTM3U\r\n#EXTINF:-1,A\r\nhttps://a.example/x.m3u8\r\n";
check("CRLF+BOM", parseM3U(crlf).length === 1 && parseM3U(crlf)[0].name === "A");

// CR-only (classic Mac) endings (B1)
const crOnly = "#EXTM3U\r#EXTINF:-1,A\rhttps://a.example/x.m3u8\r";
check("CR-only endings", parseM3U(crOnly).length === 1 && parseM3U(crOnly)[0].name === "A");

// Double BOM (B4)
check("double BOM", parseM3U("\uFEFF\uFEFF#EXTINF:-1,A\nhttps://a.example/x.m3u8").length === 1);

// Lowercase #extinf (B3)
check("lowercase extinf", parseM3U("#extinf:-1,A\nhttps://a.example/x.m3u8")[0].name === "A");

// Unquoted + single-quoted attrs (B2)
check("unquoted attrs", parseM3U("#EXTINF:-1 tvg-id=ch1 group-title=News,Chan\nhttps://a.example/x.m3u8")[0].group === "News");
check("single-quoted attrs", parseM3U("#EXTINF:-1 tvg-id='ch1' group-title='Sports',Chan\nhttps://a.example/x.m3u8")[0].tvgId === "ch1");

// Quoted commas in attrs + escaped quote in value
check("quoted comma attr", parseExtinf('#EXTINF:-1 tvg-id="a,b",Chan, X').name === "Chan, X");
check("escaped quote attr", parseExtinf('#EXTINF:-1 tvg-id="a\\"b",Chan').tvgId === 'a"b');

// Duration carried through (B5)
check("duration parsed", parseExtinf("#EXTINF:3600,R").duration === "3600");
check("duration default", parseExtinf("#EXTINF:-1,R").duration === "-1");

// EXTGRP override
const extgrp = parseM3U("#EXTM3U\n#EXTGRP:Movies\n#EXTINF:-1,A\nhttps://a.example/x.m3u8\n#EXTGRP:\n#EXTINF:-1,B\nhttps://b.example/y.m3u8");
check("EXTGRP applied", extgrp[0].group === "Movies");
check("EXTGRP cleared", extgrp[1].group === "");

// EXTVLCOPT stored, KODIPROP forces DASH routing
const vlcParsed = parseM3U("#EXTINF:-1,A\n#EXTVLCOPT:http-user-agent=UA1\n#EXTVLCOPT:http-referrer=https://ref.example/\nhttps://a.example/x.m3u8");
check("EXTVLCOPT ua stored", vlcParsed[0].vlc && vlcParsed[0].vlc["http-user-agent"] === "UA1");
check("EXTVLCOPT referrer stored", vlcParsed[0].vlc && vlcParsed[0].vlc["http-referrer"] === "https://ref.example/");
const kodiParsed = parseM3U("#EXTINF:-1,A\n#KODIPROP:inputstream.adaptive.manifest_type=mpd\nhttps://a.example/manifest");
check("KODIPROP stored", kodiParsed[0].kodi && kodiParsed[0].kodi["inputstream.adaptive.manifest_type"] === "mpd");
check("KODIPROP forces dash", isDashUrl(kodiParsed[0].url, kodiParsed[0]) === true);
check("dash by extension still", isDashUrl("https://x/manifest.mpd?token=1") === true);
check("dash fragment suffix", isDashUrl("https://x/a.mpd#frag") === true);
check("hls fragment suffix", isHlsUrl("https://x/a.m3u8#frag") === true);
check("hls query rejected for dash ext", isDashUrl("https://x/play?f=a.m3u8") === false);

// Non-http(s) URL lines dropped (scheme allowlist)
check("javascript url dropped", parseM3U("#EXTINF:-1,A\njavascript:alert(1)").length === 0);
check("file url dropped", parseM3U("#EXTINF:-1,A\nfile:///etc/passwd").length === 0);
check("data url dropped", parseM3U("#EXTINF:-1,A\ndata:text/plain;base64,SGVsbG8=").length === 0);

// Relative URL resolution (B6)
check("resolve relative", resolveUrl("streams/a.ts", "https://cdn.example.com/lists/list.m3u") === "https://cdn.example.com/lists/streams/a.ts");
check("parse resolves relative", parseM3U("#EXTINF:-1,A\nstreams/a.ts", "https://cdn.example.com/lists/list.m3u")[0].url === "https://cdn.example.com/lists/streams/a.ts");

// guessName hardening
check("guess bad percent", guessName("https://x/%zz.m3u8") === "%zz");

// Empty / garbage
check("empty", parseM3U("").length === 0);
check("non-string", parseM3U(null).length === 0);

// guessName
check("guess strips ext", guessName("https://cdn.example.com/path/stream.m3u8?token=1") === "stream");
check("guess fallback host", guessName("https://example.com/") === "example.com");

// parseExtinf edge cases
check("extinf no comma", parseExtinf('#EXTINF:-1 group-title="G"').name === "");
check("extinf name with comma", parseExtinf('#EXTINF:-1 group-title="G",Name, With Comma').name === "Name, With Comma");

// groupEntries
const grouped = groupEntries(entries);
check("groups sorted", grouped.map(([g]) => g).join() === "News,Sports,Ungrouped");
check("group counts", grouped[0][1].length === 1 && grouped[2][1].length === 2);

// Fetch-history helpers (source-level guards; storage itself needs a DOM).
check("fetch history wired", src.includes("m3u-fetch-history") && src.includes("pushFetchHistory") && src.includes("renderFetchHistory"));
check("history recorded on fetch", src.includes("pushFetchHistory(url)"));
check("history dedupes by url (case-insensitive)", src.includes("normalizedHistoryUrl(h.url).toLowerCase() !== clean.toLowerCase()"));
check("history capped fetch", src.includes("MAX_PLAYLIST_BYTES") && src.includes("20 * 1024 * 1024"));

// DASH / mixed-content / IP detection
check("dash non-mpd", isDashUrl("http://x/stream.m3u8") === false);
check("proxy chain first is cors.dev", proxyChain("http://136.239.173.2:6610/a.mpd")[0].startsWith("https://proxy.cors.dev/http://136.239.173.2:6610/a.mpd"));
check("proxy chain strips fragment", !proxyChain("https://x/a.m3u8?tok=1#frag")[0].includes("#frag"));
check("proxy chain has no codetabs", proxyChain("https://x/a.m3u8").every((u) => !u.includes("codetabs")));
check("proxy chain fallback is allorigins.win raw encoded", proxyChain("https://x/a.m3u8?tok=1")[1] === "https://api.allorigins.win/raw?url=" + encodeURIComponent("https://x/a.m3u8?tok=1"));
check("proxy chain uses no dead allorigins.dev", proxyChain("https://x/a.m3u8").every((u) => !u.includes("allorigins.dev")));
check("proxied url detector", isProxiedUrl("https://proxy.cors.dev/https://x/a.m3u8") && isProxiedUrl("https://api.allorigins.win/raw?url=https%3A%2F%2Fx") && !isProxiedUrl("https://x/a.m3u8"));
check("proxied url format unwrap", isHlsUrl(proxyChain("https://x/a.m3u8?tok=1")[1]) && isMpegtsUrl(proxyChain("https://x/live.ts?tok=1")[1]));
check("mpegts url detection", isMpegtsUrl("https://x/live.ts") && isMpegtsUrl("https://x/a.m2ts?token=1") && !isMpegtsUrl("https://x/a.m3u8"));
check("flv url detection", isFlvUrl("https://x/a.flv") && !isFlvUrl("https://x/a.mp4"));
check("direct media url detection", isDirectMediaUrl("https://x/a.mp4?x=1") && isDirectMediaUrl("https://x/a.mp3") && !isDirectMediaUrl("https://x/a.ts"));
// Compatibility: extensionless / .php provider URLs use query or KODIPROP hints,
// but a trusted path extension always wins over a lying query string.
check("query hint detects extensionless HLS", isHlsUrl("https://x/play?file=a.m3u8") && isHlsUrl("https://x/stream.php?output_format=hls") && isHlsUrl("https://x/live.php?type=mpegurl"));
check("query hint detects extensionless DASH/TS/FLV/media", isDashUrl("https://x/play?f=a.mpd") && isMpegtsUrl("https://x/live.php?output_format=mpegts") && isMpegtsUrl("https://x/live?format=ts") && isFlvUrl("https://x/play?type=flv") && isDirectMediaUrl("https://x/live.php?output_format=mp4"));
check("path extension beats query hint", streamKind("https://x/movie.mp4?output_format=m3u8") === "media" && streamKind("https://x/a.m3u8?output_format=mp4") === "hls" && streamKind("https://x/a.mpd?format=ts") === "dash");
check("KODIPROP manifest hint detected", kodiManifestKind(kodiParsed[0]) === "dash" && kodiManifestKind({ kodi: { "inputstream.adaptive.manifest_type": "hls" } }) === "hls" && streamKind("https://x/live.php", { kodi: { "inputstream.adaptive.manifest_type": "hls" } }) === "hls");
check("trusted path helper", hasTrustedMediaPath("https://x/a.m3u8") && hasTrustedMediaPath("https://x/a.mp4") && !hasTrustedMediaPath("https://x/live.php") && !hasTrustedMediaPath("https://x/live/user/pass/123") && queryStreamHint("https://x/play?file=a.m3u8") === "hls");
check("raw TS provider URL heuristic", isLikelyRawTsUrl("http://x:8080/live/user/pass/123") && isLikelyRawTsUrl("https://x/proxy/ts/stream/uuid") && isLikelyRawTsUrl("https://x/live.php?output_format=mpegts") && !isLikelyRawTsUrl("https://x/movie.mp4"));
// Compatibility: native HLS decision matrix (Apple/TV native; MSE Chrome/Firefox hls.js).
check("native HLS preferred on Apple WebKit and TVs",
  nativeHlsPreferred("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile Safari/604.1", true, true) === true &&
  nativeHlsPreferred("Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15", true, true) === true &&
  nativeHlsPreferred("Mozilla/5.0 (SMART-TV; Linux; Tizen 7.0)", true, true) === true &&
  nativeHlsPreferred("Mozilla/5.0 (X11; Linux) AppleWebKit/537.36 Chrome/147.0 Safari/537.36", true, true) === false &&
  nativeHlsPreferred("Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 Chrome/147.0 Mobile Safari/537.36", true, true) === false &&
  nativeHlsPreferred("Mozilla/5.0 (X11; Linux; rv:137.0) Gecko/20100101 Firefox/137.0", true, true) === false &&
  nativeHlsPreferred("Mozilla/5.0 (iPhone; CPU iPhone OS 15_8 like Mac OS X)", true, false) === true &&
  nativeHlsPreferred("Mozilla/5.0 (iPhone)", false, false) === false);
// Compatibility: response prefix classification for unknown provider URLs.
const enc = new TextEncoder();
const hlsBytes = enc.encode("#EXTM3U\n#EXT-X-VERSION:3\n");
const tsBytes = new Uint8Array(377); tsBytes[0] = 0x47; tsBytes[188] = 0x47;
const mp4Bytes = new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70]);
const flvBytes = new Uint8Array([0x46, 0x4c, 0x56, 1]);
const mpdBytes = enc.encode('<?xml version="1.0"?><MPD xmlns="urn:mpeg:dash:schema:mpd:2011"></MPD>');
check("TS sync byte probe", hasTsSyncBytes(tsBytes) && !hasTsSyncBytes(enc.encode("#EXTM3U")));
check("probe classifies HLS/TS/MP4/FLV/DASH/HTML",
  classifyStreamProbe("", hlsBytes) === "hls" && classifyStreamProbe("application/vnd.apple.mpegurl", new Uint8Array(0)) === "hls" &&
  classifyStreamProbe("", tsBytes) === "mpegts" && classifyStreamProbe("video/mp2t", new Uint8Array(0)) === "mpegts" &&
  classifyStreamProbe("application/octet-stream", mp4Bytes) === "media" && classifyStreamProbe("video/mp4", new Uint8Array(0)) === "media" &&
  classifyStreamProbe("", flvBytes) === "flv" && classifyStreamProbe("", mpdBytes) === "dash" &&
  classifyStreamProbe("text/html", enc.encode("<html><body>error</body></html>")) === "unknown" &&
  classifyStreamProbe("", enc.encode("<html>error</html>")) === "unknown");
check("ip literal detected", isIpLiteralUrl("http://136.239.173.2:6610/a.mpd") === true);
check("domain not ip literal", isIpLiteralUrl("https://example.com/a.m3u8") === false);
check("ipv6 literal", isIpLiteralUrl("http://[2001:db8::1]/a.m3u8") === true);
check("obfuscated ip literal", isIpLiteralUrl("http://0x7f000001/a.m3u8") === true || isIpLiteralUrl("http://2130706433/a.m3u8") === true);

// Logo scheme guard
check("logo https ok", safeLogoSrc("https://x/l.png") === "https://x/l.png");
check("logo javascript blocked", safeLogoSrc("javascript:alert(1)") === "");
check("logo data image ok", safeLogoSrc("data:image/png;base64,AAAA").startsWith("data:image/"));

// export round-trip
const exported = exportM3U(entries);
const reparsed = parseM3U(exported);
check("export round-trip count", reparsed.length === entries.length);
check("export keeps group", reparsed[0].group === "News");
check("export keeps logo", reparsed[0].logo === "https://x/logo.png");
check("export header", exported.startsWith("#EXTM3U\n"));

// Export escaping: quotes/newlines must not corrupt or inject (B8/B9)
const evil = [{ name: 'A\nhttps://evil/x.ts', url: "https://x/a.m3u8", group: 'G "x"', logo: 'https://x/l.png?a="b"', tvgId: 'id"1', duration: "3600" }];
const evilExport = exportM3U(evil);
const evilLines = evilExport.split("\n").filter(Boolean);
check("export no injected lines", evilLines.length === 3);
check("export strips quote in attr", !evilExport.includes('tvg-id="id"1"'));
check("export keeps duration", evilExport.includes("#EXTINF:3600"));
const evilReparsed = parseM3U(evilExport);
check("export reparse count stable", evilReparsed.length === 1);
check("export reparse group sanitized", evilReparsed[0].group === "G x");
// EXTVLCOPT round-trips
const vlcExport = exportM3U(vlcParsed);
check("export keeps EXTVLCOPT", vlcExport.includes("#EXTVLCOPT:http-user-agent=UA1"));

// Playback state-machine guards (source-level: these paths need a DOM/MSE)
check("auto-skip not reset by playIndex", !src.includes("if (e) { state._skipChain = 0; play(e, idx); }"));
check("user play resets skip chain", src.includes("playIndex(idx, true)") && src.includes("state._skipChain = 0; step(1)"));
check("proxy guard dropped for https CORS", !src.includes('if (!isMixedContent(entry.url) && !isIpLiteralUrl(entry.url) && !state._proxyIdx) return false;'));
check("recent strip removed", !src.includes("function renderRecent") && !src.includes("pushRecent(entry)") && !readFileSync(new URL("../index.html", import.meta.url), "utf8").includes('id="recent"'));
check("hls loader rewrites segments", src.includes("extends BaseLoader") && src.includes("context.url = segProxyFn("));
check("mpegts.js 1.8.2 pinned and wired", readFileSync(new URL("../index.html", import.meta.url), "utf8").includes("mpegts.js@1.8.2") && src.includes("playMpegts") && src.includes('kind === "flv" || isFlvUrl(url)') && src.includes("mpegtsPlayer.destroy()"));
check("HLS engine picks hls.js on MSE Chrome/Firefox and native on Apple/TV", src.includes("nativeHlsPreferred") && src.includes("const preferNative = nativeHls && (state._nativeFallback || !hlsOk || (nativeHlsPreferred(navigator.userAgent || \"\", nativeHls, hlsOk) && !proxyNeeded));") && src.includes("Hls.isSupported()"));
check("extensionless stream sniffing wired before engine choice", src.includes("sniffStreamUrl(url)") && src.includes("playProbedStream(entry, url, hintKind)") && src.includes("classifyStreamProbe") && src.includes("hasTrustedMediaPath(url)") && src.includes("Detecting stream format…"));
check("ManagedMediaSource codec probe + remote playback guard", src.includes("typeof ManagedMediaSource !== \"undefined\" && ManagedMediaSource") && src.includes("disableRemotePlayback") && src.includes("ManagedMediaSource !== \"undefined\""));
check("playlist timeout has manual fallback for older browsers", src.includes("AbortSignal.timeout(15000)") && src.includes("timeoutCtl = new AbortController()") && src.includes("clearTimeout(timeoutTimer)"));
check("DRM false-positive key-load errors retry proxy instead", src.includes("isKeyLoad") && src.includes("HLS key failed to load") && src.includes("WIDEVINE|FAIRPLAY|PLAYREADY|DRM"));
check("HLS key-load details classified", isHlsKeyLoadFailure("keyLoadError") && isHlsKeyLoadFailure("keyLoadTimeOut") && isHlsKeyLoadFailure("keyNotFound") && !isHlsKeyLoadFailure("fragLoadError"));
check("HLS DRM classification rejects non-DRM details", isHlsDrmFailure("keySystemError", "keySystemNoKeys") && isHlsDrmFailure("otherError", "keySystemNoConfiguredLicense") && !isHlsDrmFailure("otherError", "interstitialAssetItemError") && !isHlsDrmFailure("networkError", "keyLoadError"));
check("DASH DRM classification does not equate missing codes", isDashDrmFailure(undefined, "Failed loading manifest", {}) === false && isDashDrmFailure("", "segment timeout", {}) === false);
check("DASH DRM classification catches real protection codes", isDashDrmFailure(24, "mediakeys is not supported", { CAPABILITY_MEDIAKEYS_ERROR_CODE: 24 }) && isDashDrmFailure(36, "invalid key status", { NO_SUPPORTED_KEY_IDS: 36 }) && !isDashDrmFailure(27, "https://x/live.mpd", { CAPABILITY_MEDIAKEYS_ERROR_CODE: 24, NO_SUPPORTED_KEY_IDS: 36 }));
check("DASH DRM regex ignores ordinary URLs mentioning license", !isDashDrmFailure(0, "Failed to load https://x/license/live.mpd", {}) && !isDashDrmFailure(0, "manifest timeout", {}));
check("DASH DRM catches explicit protection messages", isDashDrmFailure(0, "DRM: KeyStatusChange error! -- License has expired", {}) && isDashDrmFailure(0, "The Key System could not be installed or updated.", {}) && isDashDrmFailure(0, "An error occurred in a multi-device domain licensing configuration.", {}));
check("HLS DRM tries native HLS once before declaring DRM", src.includes("state._nativeDrmTried = true;") && src.includes("state._nativeFallback = true;") && src.includes("Trying native HLS playback…") && src.includes("state._nativeFallback || !hlsOk ||") && src.includes("state._nativeFallback = false;") && src.includes("play(entry, state.current, entry.url)"));
check("DASH protection uses real dash.js error codes", !src.includes("PROTECTION_KEY_ERROR_CODE_CODE") && !src.includes("PROTECTION_LICENSE_REQUEST_ERROR_CODE") && !src.includes("DOWNLOAD_ERROR_ID_SEGMENT_CODE") && src.includes("DOWNLOAD_ERROR_ID_CONTENT_CODE") && src.includes("DOWNLOAD_ERROR_ID_INITIALIZATION_CODE") && src.includes("NO_SUPPORTED_KEY_IDS"));
check("HLS incompatible-codecs detail matches camelCase", src.includes("/manifestIncompatible|manifestNoCodecs/i.test(details)"));
check("hls/dash proxy rewrite covers https segments", src.includes("!isProxiedUrl(u)") && src.includes("activeProxyFor(entry, url)"));
check("proxied responses unwrap URL so relative segments/keys resolve upstream", src.includes("response.url = unwrapProxiedUrl(response.url)") && src.includes("res.url = unwrapProxiedUrl(res.url)") && src.includes("addResponseInterceptor"));
check("dash unsupported guard", src.includes("cannot play DASH (no MediaSource support)"));
check("dash interceptor registered before initialize", src.indexOf("addRequestInterceptor") < src.indexOf("dashPlayer.initialize(els.video, url, true)"));
check("dash pinned legacy UMD, not latest", !src.includes("cdn.dashjs.org/latest") && readFileSync(new URL("../index.html", import.meta.url), "utf8").includes("dashjs@5.3.0/dist/legacy/umd/dash.all.min.js"));
check("hls pinned current", readFileSync(new URL("../index.html", import.meta.url), "utf8").includes("hls.js@1.7.5"));
check("media session pos state VOD-gated", src.includes('if (!isFinite(d) || !(d > 0)) return;'));
check("storage arrays guarded", src.includes("function asArray") && src.includes("asArray(parseJsonSafe"));
check("fetch timeout present", src.includes("AbortSignal.timeout(15000)"));
check("paste debounced", src.includes("setTimeout") && src.includes("pasteTimer"));
check("keyboard guard covers select", src.includes('t.tagName === "SELECT"'));
check("wide char safe search fold", src.includes('normalize("NFD")'));

// ---- Stability hardening (generation tokens, bounded recovery, SW self-heal) ----
const swSrc = readFileSync(new URL("../sw.js", import.meta.url), "utf8");
check("generation token bumped per play", src.includes("state._gen++") && src.includes("_gen: 0"));
check("stale play rejection ignored", src.includes("if (gen !== state._gen) return;"));
check("abort rejection not a failure", src.includes('err.name === "AbortError"'));
check("failCurrent idempotent per generation", src.includes("if (state._failedGen === state._gen) return;") && src.includes("state._failedGen = state._gen;"));
check("skip timer cleared on new play", src.includes("if (state._skipTimer) { clearTimeout(state._skipTimer); state._skipTimer = null; }"));
check("skip timer generation-checked", src.includes("if (gen !== state._gen) return;"));
check("stall recovery ladder exists", src.includes("function recoverFromStall(reason)") && src.includes("state._stallRecoveries >= 3"));
check("stall nudge uses buffered ranges", src.includes("function bufferedAhead()") && src.includes("els.video.currentTime = (els.video.currentTime || 0) + ahead + 0.1;"));
check("watchdog calls recovery not instant fail", src.includes('recoverFromStall("Stream stalled (no progress for 12s)")'));
check("video aborted code ignored", src.includes("if (code === 1) return;"));
check("hls nonfatal left to self-recovery", src.includes("// hls.js self-recovers non-fatal errors") && src.includes("if (!data || !data.fatal) return;"));
check("hls bounded buffers", src.includes("backBufferLength: 90") && src.includes("maxMaxBufferLength: 180") && src.includes("maxBufferSize: 32 * 1000 * 1000"));
check("dash bounded buffers + timeouts", src.includes("bufferToKeep: 20") && src.includes("manifestRequestTimeout: 8000") && src.includes("fragmentRequestTimeout: 20000"));
check("dash retry attempts bounded", src.includes("retryAttempts: { MPD: 2") && src.includes("recoverAttempts: { mediaErrorDecode: 3 }"));
check("dash segment failures classified", src.includes("DOWNLOAD_ERROR_ID_CONTENT_CODE") && src.includes("DOWNLOAD_ERROR_ID_INITIALIZATION_CODE") && src.includes("FRAGMENT_LOADER_LOADING_FAILURE_ERROR_CODE"));
check("load race token present", src.includes("const token = ++state._loadToken;") && src.includes("if (token !== state._loadToken) return;"));
check("load abort signal wired", src.includes("state._loadAbort.abort()") && src.includes("AbortSignal.any"));
check("file size cap on file/drop paths", src.includes("f.size > MAX_PLAYLIST_BYTES"));
check("stopPlayback cannot throw", src.includes("try { hls.destroy(); } catch (e)") && src.includes("try { els.video.pause(); } catch (e)"));
check("wakelock pending guard", src.includes("wakeLockPending") && src.includes("wakeLockPending = true") && src.includes("wakeLockPending = false"));
check("sw reload loop-guarded", src.includes('sessionStorage.getItem("m3u-sw-reload")') && src.includes('sessionStorage.setItem("m3u-sw-reload", location.pathname)'));
check("sw waiting asked to activate", src.includes('waiting.postMessage({ type: "SKIP_WAITING" })') && swSrc.includes('event.data.type === "SKIP_WAITING"'));
check("sw periodic update check", src.includes("reg.update().catch"));
check("sw cache bumped v4+", /"m3uonweb-v[4-9]"/.test(swSrc) || /"m3uonweb-v\d\d+"/.test(swSrc));
check("export blob revoked per-URL", src.includes("setTimeout(() => URL.revokeObjectURL(url), 2000)") && !src.includes("exportUrl"));

// ---- Logos + More options (Recent strip removed) ----
check("logo initials two words", logoInitials("BBC News") === "BN");
check("logo initials one word", logoInitials("HBO") === "HB");
check("logo initials empty", logoInitials("") === "?");
check("logo initials whitespace", logoInitials("  CNN   International ") === "CI");
check("recent constants gone", !src.includes("RECENT_COLLAPSED") && !src.includes("RECENT_EXPANDED") && !src.includes("state.recent"));
check("recent more-toggle gone", !src.includes('id="recent-more"') && !src.includes("state.recentExpanded"));
check("channel rows roomy", readFileSync(new URL("../css/styles.css", import.meta.url), "utf8").includes(".chan{display:flex") && readFileSync(new URL("../css/styles.css", import.meta.url), "utf8").includes("gap:.8rem") && readFileSync(new URL("../css/styles.css", import.meta.url), "utf8").includes("padding:.65rem .7rem") && readFileSync(new URL("../css/styles.css", import.meta.url), "utf8").includes(".logo{width:52px;height:34px"));
check("logo fallback delegated", src.includes('t.hasAttribute("data-logo-fallback")') && src.includes("function onLogoError(img)"));
check("logo failures remembered", src.includes("_logoFailures.add(src)") && src.includes("_logoFailures.has(src)"));
check("logo lazy + no-referrer kept", src.includes('loading="lazy" decoding="async" referrerpolicy="no-referrer" data-logo-fallback'));
check("logos toggle persisted", src.includes('storageGet("m3u-show-logos", "1")') && src.includes('storageSet("m3u-show-logos"'));
check("hidden channels persisted", src.includes('storageGet("m3u-hidden-channels"') && src.includes('storageSet("m3u-hidden-channels"'));
check("hidden groups persisted", src.includes('storageGet("m3u-hidden-groups"') && src.includes('storageSet("m3u-hidden-groups"'));
check("hidden excluded from visible", src.includes("if (isHiddenEntry(e)) return false;"));
check("hidden groups excluded from filter", src.includes("!state.hiddenGroups.has(e.group"));
check("autoskip skips hidden", src.includes("step(1, { skipHidden: true })"));
check("step honors skipHidden", src.includes("const allowed = (i) => !skipHidden") );
check("more button in shell", readFileSync(new URL("../index.html", import.meta.url), "utf8").includes('id="more-btn"') && readFileSync(new URL("../index.html", import.meta.url), "utf8").includes('id="more-panel"'));
check("more panel actions", src.includes("Hide channel") && src.includes("Hide group") && src.includes("Copy stream URL") && src.includes("Show hidden"));
check("more panel track pickers", src.includes("getTracksFor") && src.includes("hls.audioTrack") && src.includes("hls.subtitleTrack") && src.includes("hls.currentLevel"));
check("more panel toggles mirror", src.includes('id="more-logos"') && src.includes('id="more-shuffle"') && src.includes('id="more-autoskip"') && src.includes('id="more-proxy"'));
check("escape closes layers innermost-first", src.includes("const openCombo = historyCombos.find((c) => c.open);") && src.includes("if (state.moreOpen) setMoreOpen(false);"));
check("sw cache bumped v5+", /"m3uonweb-v[5-9]"/.test(swSrc) || /"m3uonweb-v\d\d+"/.test(swSrc));

// ---- Polish pass ----
const sortFixture = [mkEntry("Zeta", "B"), mkEntry("Alpha", "A"), mkEntry("Mid", "A"), mkEntry("Beta", "B")];
check("sort default groups az, order kept", groupEntries(sortFixture).map(([g]) => g).join() === "A,B" && groupEntries(sortFixture)[0][1].map((e) => e.name).join() === "Alpha,Mid");
check("sort az sorts inside groups", groupEntries(sortFixture, "az")[1][1].map((e) => e.name).join() === "Beta,Zeta");
check("sort group-order keeps first-seen", groupEntries(sortFixture, "group-order").map(([g]) => g).join() === "B,A");
check("sort reverse flips list", groupEntries(sortFixture, "reverse")[0][1][0].name === "Beta");
check("share uses canShare then clipboard", src.includes("navigator.canShare") && src.includes("navigator.share(data)") && src.includes("navigator.clipboard.writeText(e.url)"));
check("share button wired", src.includes('els.shareBtn.addEventListener("click", () => shareCurrent())') && readFileSync(new URL("../index.html", import.meta.url), "utf8").includes('id="share-btn"'));
check("sort + view controls wired", src.includes('els.sortSel.addEventListener("change"') && src.includes('els.viewBtn.addEventListener("click"') && src.includes('storageGet("m3u-sort"') && src.includes('storageGet("m3u-view"'));
check("grid view CSS", readFileSync(new URL("../css/styles.css", import.meta.url), "utf8").includes('[data-view="grid"]') && src.includes("function applyViewMode(mode)"));
check("now logo badge", src.includes('els.nowLogo') && src.includes('logoHtml(e, "logo-lg")'));
check("status auto-clear transient only", src.includes("let _statusTimer") && src.includes("clearTimeout(_statusTimer)") && src.includes("3500"));
check("volume persisted + slider", src.includes('storageGet("m3u-volume"') && src.includes('id="more-volume"') && src.includes("function applyVolume(v, keepMuted)"));
check("gestures toggle persisted", src.includes('storageGet("m3u-gestures"') && src.includes('id="more-gestures"'));
check("swipe channel change on video only", src.includes("initVideoGestures") && src.includes('ev.target !== v') && src.includes("step(dx < 0 ? 1 : -1)"));
check("swipe volume continuous + tap/long-press", src.includes("applyVolume(startVol - dy / 220)") && src.includes("function toggleZoomFit()") && src.includes("wasLong") && src.includes("pointers.size > 1"));
check("keyboard help + extra keys", src.includes("setHelpOpen") && src.includes('ev.key === "m"') && src.includes('ev.key === "f"') && src.includes('ev.key === "p"') && src.includes('ev.key === "?"'));
check("install prompt captured", src.includes('window.addEventListener("beforeinstallprompt"') && src.includes("_installPrompt.prompt()"));
check("no-results empty state", src.includes('id="clear-filters"') && src.includes("No channels match your search"));
check("skeleton for large playlists", src.includes("text.length > 200000") && src.includes('class="skeleton"'));
check("count shows filtered + hidden", src.includes("showing ${view.length}") && src.includes("${hiddenN} hidden"));
check("sw cache bumped v6+", /"m3uonweb-v[6-9]"/.test(swSrc) || /"m3uonweb-v\d\d+"/.test(swSrc));

// ---- Hideable sidebar ----
const cssSrc = readFileSync(new URL("../css/styles.css", import.meta.url), "utf8");
const shellSrc = readFileSync(new URL("../index.html", import.meta.url), "utf8");
check("sidebar state persisted", src.includes('storageGet("m3u-sidebar", "shown")') && src.includes('storageSet("m3u-sidebar"'));
check("sidebar toggle aria", shellSrc.includes('id="sidebar-show"') && shellSrc.includes("aria-controls=\"sidebar\"") && shellSrc.includes('id="sidebar-hide"'));
check("sidebar rail markup", shellSrc.includes('id="sidebar-rail"') && shellSrc.includes('id="rail-now"') && shellSrc.includes('id="sidebar-scrim"'));
check("sidebar hidden CSS rail", cssSrc.includes('[data-sidebar="hidden"] main{grid-template-columns:48px 1fr}') && cssSrc.includes("#sidebar-rail"));
check("sidebar mobile drawer CSS", cssSrc.includes('[data-sidebar-open="true"] aside') && cssSrc.includes("#sidebar-scrim"));
check("sidebar apply fn + status", src.includes("function applySidebarHidden(hidden, opts)") && src.includes("Channel list hidden"));
check("sidebar overlay fn", src.includes("function setSidebarOverlay(open)") && src.includes("data-sidebar-open"));
check("sidebar auto-expand on load", src.includes("if (state.sidebarHidden) applySidebarHidden(false, { silent: true });"));
check("sidebar Ctrl+B shortcut", src.includes('(ev.ctrlKey || ev.metaKey) && (ev.key === "b" || ev.key === "B")'));
check("sidebar Escape closes drawer", src.includes('ev.key === "Escape" && state.sidebarOverlayOpen'));
check("sidebar edge swipe", src.includes("initEdgeSwipe") && src.includes("sx <= 28 && dx > 56"));
check("sidebar More toggle", src.includes('id="more-sidebar"') && src.includes('id === "more-sidebar"'));
check("rail now-playing text", src.includes("els.railNow") && src.includes("els.railNow.textContent = e.name;"));
check("list scroll preserved on render", src.includes("const prevScroll = els.list ? els.list.scrollTop : 0;") && src.includes("els.list.scrollTop = prevScroll;"));
check("playing row scrolled into view", src.includes('row.scrollIntoView({ block: "nearest" })'));
check("sw cache bumped v7+", /"m3uonweb-v[7-9]"/.test(swSrc) || /"m3uonweb-v\d\d+"/.test(swSrc));

// ---- Tablet + narrow phone layouts ----
check("compact breakpoint fn", src.includes("function isCompactWidth()") && src.includes('"(max-width:599px)"'));
check("mobile covers compact+medium", src.includes('"(min-width:600px) and (max-width:839px)"'));
check("sheet peek markup", shellSrc.includes('id="sheet-peek"') && shellSrc.includes('id="sheet-handle"') && shellSrc.includes('id="sheet-now"') && shellSrc.includes('id="sheet-close"'));
check("sheet peek wired", src.includes('els.sheetPeek.addEventListener("click"') && src.includes('sheetCloseBtn.addEventListener("click"'));
check("compact sheet CSS", cssSrc.includes("@media(max-width:599px)") && cssSrc.includes("#sheet-peek{display:flex") && cssSrc.includes("[data-sidebar-open=\"true\"] aside{display:flex;position:fixed;left:0;right:0;bottom:0"));
check("medium drawer CSS", cssSrc.includes("@media(min-width:600px) and (max-width:839px)") && cssSrc.includes("width:min(70vw,400px)"));
check("expanded two-pane CSS", cssSrc.includes("@media(min-width:840px) and (max-width:1199px)") && cssSrc.includes("grid-template-columns:minmax(300px,360px) minmax(0,1fr)"));
check("large desktop CSS", cssSrc.includes("@media(min-width:1200px)") && cssSrc.includes("grid-template-columns:380px minmax(0,1fr)"));
check("tablet large targets", cssSrc.includes("@media(pointer:coarse) and (min-width:600px)") && cssSrc.includes("min-height:52px"));
check("sheet swipe open/close", src.includes("py - ev.clientY > 36") && src.includes("dy > 48 && dy > dx * 1.4"));
check("sheet now-playing label", src.includes("els.sheetNow.textContent = e.name;") && src.includes('logoHtml(e, "logo-sm")'));
check("breakpoint change cleanup", src.includes('window.matchMedia("(max-width:839px)")') && src.includes("onBreakpoint"));
check("sw cache bumped v8+", /"m3uonweb-v[8-9]"/.test(swSrc) || /"m3uonweb-v\d\d+"/.test(swSrc));

// ---- Playlist history in the search bars ----
check("history dropdown markup (URL bar only)", shellSrc.includes('id="url-history-list"') && shellSrc.includes('aria-controls="url-history-list"') && !shellSrc.includes('id="search-history-list"'));
check("sidebar history block removed", !shellSrc.includes('id="fetch-history"') && !src.includes('group-head">Playlist history'));
check("history combo URL bar only; channel search separate", src.includes("wireHistoryCombo(els.urlInput, els.urlHistoryList)") && !src.includes("wireHistoryCombo(els.search") && src.includes('els.search.addEventListener("input"') && src.includes('state.filterText = els.search.value'));
check("history opens on focus", src.includes('input.addEventListener("focus"') && src.includes("openHistoryCombo(combo)"));
check("history closed combos stay hidden", src.includes("for (const c of historyCombos) if (c.open) renderHistoryCombo(c);") && src.includes("if (!combo.open) { list.hidden = true; return; }") && !src.includes("renderHistoryCombo(c, true)"));
check("history filters as you type", src.includes("function historyItemsFor(query)") && src.includes("foldText(h.url).includes(q)"));
check("history keyboard nav", src.includes('ev.key === "ArrowDown"') && src.includes('ev.key === "ArrowUp"') && src.includes("aria-activedescendant"));
check("history Enter picks, Escape closes", src.includes("pickHistoryItem(combo, combo.activeIndex)") && src.includes('ev.key === "Escape"'));
check("history Delete removes active", src.includes('ev.key === "Delete"') && src.includes("removeFetchHistory(h.url)"));
check("history per-item remove + clear all", src.includes("[data-combo-rm]") && src.includes("[data-combo-clear]") && src.includes("Clear all"));
check("history dedupe case-insensitive", src.includes("normalizedHistoryUrl(h.url).toLowerCase()"));
check("history CSS dropdown", cssSrc.includes(".combo-list{") && cssSrc.includes(".combo-item{") && cssSrc.includes(".combo-rm{"));
check("sw cache bumped v9+", /"m3uonweb-v[9]"/.test(swSrc) || /"m3uonweb-v\d\d+"/.test(swSrc));

// ---- Collapsible categories (group dropdowns) ----
check("collapsed groups persisted", src.includes('storageGet("m3u-collapsed-groups"') && src.includes('storageSet("m3u-collapsed-groups"') && src.includes("function saveCollapsedGroups()"));
check("group header is a disclosure button", src.includes('class="group-head group-toggle') && src.includes('aria-expanded="${collapsed ? "false" : "true"}"') && src.includes('aria-controls="${regionId}"'));
check("group chevron + count + now marker", src.includes("group-chev") && src.includes("group-n") && src.includes("group-now"));
check("collapsed groups omit rows", src.includes("if (!collapsed) {") && src.includes('class="group-body"'));
check("filtering forces groups open", src.includes("const filtering = !!(") && src.includes("state.filterText.trim() || state.filterGroup || state._favOnly"));
check("playing group can collapse; play re-opens it", src.includes("const isCollapsedNow = (g) => !filtering && state.collapsedGroups.has(g);") && src.includes('if (state.collapsedGroups.has(g)) {\n    state.collapsedGroups.delete(g);') && !src.includes("g !== currentGroup"));
check("toggle wired in click delegation", src.includes('ev.target.closest(".group-toggle")') && src.includes('toggleGroup(gh.getAttribute("data-group")'));
check("expand/collapse all wired", src.includes('id="groups-toggle-all"') && src.includes("Expand all") && src.includes("Collapse all"));
check("group CSS disclosure", cssSrc.includes(".group-head{") && cssSrc.includes(".group-chev{") && cssSrc.includes(".groups-tools{"));
check("sw cache bumped v12+", /"m3uonweb-v\d\d+"/.test(swSrc));

// ---- Old TV theme removed (CRT fight ended; themes are back to five) ----
check("oldtv fully removed", !src.includes("oldtv") && !cssSrc.includes("oldtv") && !shellSrc.includes("oldtv") && !src.includes("tvStaticBurst"));
check("sw cache bumped v13+", /"m3uonweb-v\d\d+"/.test(swSrc));

// ---- Default-collapsed categories, search recents, PiP hardening ----
// (loadEntries seeds collapsedGroups from the fresh playlist, so the
// persisted set can never leak groups across playlists.)
check("categories collapsed on load", src.includes("state.collapsedGroups = new Set(entries.map((e) => e.group || \"Ungrouped\"));") && src.includes("saveCollapsedGroups();"));
// (History opens even when empty + re-opens on every keypress on the
// URL bar, so it can never look dead on focus.)
check("history opens with empty history", src.includes("combo.open = true;") && !src.includes("if (!state.fetchHistory.length) return;"));
check("history reopens on type", src.includes("combo.open = true;\n    combo.activeIndex = -1;"));
// (PiP: sync click in the activation window, busy guard, spec-floor
// readiness, per-error copy, emptied/playing re-sync — MDN/Chromium
// failure taxonomy. Button gates on support only, never readiness.)
check("pip busy guard", src.includes("let _pipBusy = false;") && src.includes("if (_pipBusy) return;"));
check("pip readiness spec floor", src.includes("function pipReady()") && src.includes("hasVideoTrack") && src.includes("v.readyState < 1"));
check("pip click is non-async sync request", src.includes('els.pipBtn.addEventListener("click", () => {') && src.includes("promise = els.video.requestPictureInPicture();") && !src.includes('addEventListener("click", async () => {\n  if (_pipBusy)'));
check("pip button gates on support only", src.includes("els.pipBtn.disabled = _pipBusy || (!inPip && !pipSupported());"));
check("pip error copy per name", src.includes('name === "NotAllowedError"') && src.includes('name === "InvalidStateError"') && src.includes('name === "NotSupportedError"') && src.includes('name === "SecurityError"'));
check("pip resyncs on emptied/playing", src.includes('addEventListener("emptied", syncPipButton)') && src.includes('addEventListener("playing", syncPipButton)'));
check("sw cache bumped v14+", /"m3uonweb-v\d\d+"/.test(swSrc));
check("channel search has clear button, no history", shellSrc.includes('id="search-clear"') && src.includes("els.searchClear") && !src.includes("searchHistoryList"));
check("sw cache bumped v15+", /"m3uonweb-v\d\d+"/.test(swSrc));
check("sw cache bumped v16+", /"m3uonweb-v\d\d+"/.test(swSrc));
// (Quality: manual pin lives in manualLevel, not the playing level;
// preserveManualLevelOnError stops frag errors resetting it to Auto;
// the menu must reflect the pin immediately after a switch.)
check("quality selected from manualLevel", src.includes('typeof hls.manualLevel === "number"') && src.includes("selected: i === sel.selectedIndex") && src.includes("playing: i === sel.playingIndex"));
check("quality auto names playing level", src.includes("Auto (${playingLvl.label})") && src.includes("(playing)"));
check("quality pin preserved on frag error", src.includes("preserveManualLevelOnError: true"));
check("quality switch re-renders optimistically", src.includes("state.qualityPin = id;") && src.includes("state.qualityPin = next;"));
check("quality pin behavioral hls manual over lagging current", qualitySelection(2, 2, 0).selectedIndex === 2 && qualitySelection(2, 2, 0).playingIndex === 0);
check("quality pin behavioral auto", qualitySelection(-1, -1, 1).selectedIndex === -1 && qualitySelection(-1, -1, 1).playingIndex === 1);
check("quality pin behavioral dash manual", qualitySelection(1, -1, 0).selectedIndex === 1 && qualitySelection(1, -1, 0).playingIndex === 0);
check("quality pin behavioral dash auto", qualitySelection(-1, -1, 2).selectedIndex === -1 && qualitySelection(-1, -1, 2).playingIndex === 2);
check("quality label helper", qualityOptionLabel({ height: 720 }, 2) === "720p" && qualityOptionLabel({ bitrate: 2500000 }, 1) === "2500 kbps");
check("quality dash manual disables abr", src.includes("autoSwitchBitrate: { video: false }") && src.includes('setRepresentationForTypeById("video", picked.id, false)'));
check("quality dash auto re-enables abr without -1 rep", src.includes("autoSwitchBitrate: { video: true }") && src.includes("state.qualityPin = -1;") && !src.includes('setRepresentationForTypeById("video", id, false)'));
check("quality playing from dash current rep", src.includes('getCurrentRepresentationForType("video")') && src.includes("dashPlayingIndex(reps)"));
check("quality hls switched uses event level", src.includes("state._qualityPlaying = data.level;") && src.includes("myHls.startLevel = start;\n        state._qualityPlaying = start;"));
check("quality pin reset on stop", src.includes("state.qualityPin = -1;\n  state._qualityPlaying = -1;\n  if (hls)"));
check("quality select carries index attrs", src.includes('data-quality-idx="') && src.includes('data-quality-auto=') && src.includes('opt.getAttribute("data-quality-idx")'));
check("sw cache bumped v17+", /"m3uonweb-v\d\d+"/.test(swSrc));
// ---- Settings restore on restart ----
// Every toggle/option must round-trip: read at boot, written on
// change, visibly synced (class/pressed/label/select). Pre-paint
// script restores theme/view/sidebar before first paint.
check("autoskip persisted + synced", src.includes('storageGet("m3u-autoskip", "1")') && src.includes('storageSet("m3u-autoskip"') && src.includes("function syncAutoskipBtn()") && src.includes("syncAutoskipBtn();"));
check("shuffle persisted + synced", src.includes('storageGet("m3u-shuffle", "0")') && src.includes('storageSet("m3u-shuffle"') && src.includes("function syncShuffleBtn()") && src.includes("syncShuffleBtn();"));
check("proxy restored synced at boot", src.includes('storageGet("m3u-proxy", "1")') && src.includes("els.proxyBtn.setAttribute(\"aria-pressed\", state.useProxy ? \"true\" : \"false\");"));
check("pre-paint restore script", shellSrc.includes('localStorage.getItem("m3u-theme")') && shellSrc.includes('localStorage.getItem("m3u-view")') && shellSrc.includes('localStorage.getItem("m3u-sidebar")') && shellSrc.indexOf('localStorage.getItem("m3u-theme")') < shellSrc.indexOf("<style>"));
check("boot applies all persisted options", src.includes("applyViewMode(state.viewMode);") && src.includes("applyVolume(state.volume, true);") && src.includes("applySidebarHidden(state.sidebarHidden, { silent: true });") && src.includes("applyTheme(storageGet(\"m3u-theme\""));
check("sw cache bumped v18+", /"m3uonweb-v\d\d+"/.test(swSrc));
// ---- Session restore (last playlist/channel/mute) + stage fullscreen ----
check("last playlist saved on fetch", src.includes('storageSet("m3u-last-playlist", clean)') && src.includes("saveLastPlaylist(url);"));
check("last channel saved on play", src.includes('storageSet("m3u-last-channel"') && src.includes("function saveLastChannel(entry)") && src.includes("if (!urlOverride) saveLastChannel(entry);"));
check("boot restores last playlist + channel", src.includes("function restoreLastPlaylist()") && src.includes("loadFromUrl(last);") && src.includes("resumeLastChannel: true") && src.includes("opts && opts.resumeLastChannel"));
check("muted persisted + honored", src.includes('storageGet("m3u-muted", "0")') && src.includes("function persistMutedPref()") && src.includes("els.video.muted = state.muted;") && src.includes("!state.muted"));
check("stage fullscreen CSS", cssSrc.includes("#stage:fullscreen") && cssSrc.includes("#stage:fullscreen video"));
check("fullscreen targets stage subtree", src.includes("const root = els.stage || document.documentElement;") && src.includes("requestStageFullscreen()"));
check("sw cache bumped v19+", /"m3uonweb-v\d\d+"/.test(swSrc));
check("sw cache bumped v20+", /"m3uonweb-v\d\d+"/.test(swSrc));
check("sw cache bumped v21+", /"m3uonweb-v\d\d+"/.test(swSrc));
// ---- External player handoff ----
check("external intent builder", src.includes("function externalPlayerIntent(url, title)") && src.includes("intent://${rest}#Intent;action=android.intent.action.VIEW") && src.includes("S.browser_fallback_url=") && src.includes("type=video/*"));
check("external intent rejects non-http", src.includes('if (u.protocol !== "http:" && u.protocol !== "https:") return null;'));
check("external button synced + More action", src.includes("function syncExternalBtn(entry)") && shellSrc.includes('id="external-btn"') && src.includes('id="more-external"') && src.includes("openExternalPlayer()"));
check("external handoff is tap-driven", src.includes("a.click();") && src.includes("Opening in your video player"));
check("sw cache bumped v22+", /"m3uonweb-v\d\d+"/.test(swSrc));
// ---- Gesture layer (pinch-safe multi-pointer, volume, PiP key) ----
check("gesture multi-pointer cancel", src.includes("pointers.size > 1") && src.includes("wasMulti") && src.includes("pointers.set(ev.pointerId"));
check("gesture continuous volume on move", src.includes("applyVolume(startVol - dy / 220)") && src.includes('addEventListener("pointermove"'));
check("gesture single tap toggles play", src.includes("const isTap = Math.max(adx, ady) < 24") && src.includes("if (v.paused) attemptPlay(); else v.pause();"));
check("gesture long-press zoom + callout off", src.includes("function toggleZoomFit()") && src.includes("longPressTimer = setTimeout") && cssSrc.includes("touch-action:none") && cssSrc.includes("-webkit-touch-callout:none"));
check("arrow volume keys + direct PiP key", src.includes('ev.key === "ArrowUp"') && src.includes("adjustVolume(0.05)") && src.includes("function togglePipSafe()") && src.includes("els.video.requestPictureInPicture();") && !src.includes("els.pipBtn.click();\n}"));
const swVer = Number((swSrc.match(/m3uonweb-v(\d+)/) || [, 0])[1]);
check("sw cache bumped v23+", swVer >= 23);
check("sw cache bumped v24+", swVer >= 24);
check("browser channel note shown", src.includes("some channels may not work in a browser. If a channel didn't work, it might be a limitation of this web player or a broken channel.") && shellSrc.includes("limitation of this web player or a broken channel"));
check("sw cache bumped v25+", swVer >= 25);
check("sw cache bumped v26+", swVer >= 26);
check("seo json-ld present", shellSrc.includes("application/ld+json") && shellSrc.includes("WebApplication"));
check("sw cache bumped v27+", swVer >= 27);
check("sw cache bumped v28+", swVer >= 28);
check("sw cache bumped v29+", swVer >= 29);
check("sw cache bumped v31", swVer >= 31);

// ---- Mega overhaul: VOD resume position, mute button, j/k, live region, parser option order ----
// Resume math is pure: exercise it directly.
check("formatClock m:ss", formatClock(65) === "1:05" && formatClock(0) === "0:00" && formatClock(9) === "0:09");
check("formatClock h:mm:ss", formatClock(3661) === "1:01:01" && formatClock(3600) === "1:00:00");
check("formatClock truncates + clamps", formatClock(59.9) === "0:59" && formatClock(-3) === "0:00" && formatClock(NaN) === "0:00");
check("resume mid-vod", resumeTargetFor(120, 600) === 120);
check("resume just-opened skipped", resumeTargetFor(3, 600) === -1);
check("resume near end skipped", resumeTargetFor(595, 600) === -1 && resumeTargetFor(590, 600) === -1);
check("resume past end skipped", resumeTargetFor(700, 600) === -1);
check("resume live skipped", resumeTargetFor(120, Infinity) === -1);
check("resume unknown duration skipped", resumeTargetFor(120, NaN) === -1);
check("resume bad input skipped", resumeTargetFor("abc", 600) === -1 && resumeTargetFor(null, 600) === -1 && resumeTargetFor(undefined, 600) === -1);
check("save position vod only", shouldSavePosition(30, 600) === true && shouldSavePosition(30, NaN) === false && shouldSavePosition(30, Infinity) === false);
check("save position bounds", shouldSavePosition(0, 600) === false && shouldSavePosition(-1, 600) === false && shouldSavePosition(598, 600) === false && shouldSavePosition("42", 600) === true);
// Resume wiring (storage + video events need a DOM; guard the hookup).
check("position persisted under m3u-last-position", src.includes('storageSet("m3u-last-position"') && src.includes('storageGet("m3u-last-position"'));
check("switch flushes outgoing position", src.includes("function flushLastPosition()") && src.includes("flushLastPosition();\n  state.current = idx;"));
check("position flushed on pagehide", src.includes('window.addEventListener("pagehide", () => { flushLastPosition(); releaseWakeLock(); });'));
check("position saved during playback", src.includes("saveLastPosition(els.video.currentTime, els.video.duration);"));
check("throttled save with force escape", src.includes("function saveLastPositionFor(entry, pos, duration, force)") && src.includes("now - state._posSaveAt < 5000"));
check("ended clears resume position", src.includes('els.video.addEventListener("ended", clearLastPositionForCurrent);') && src.includes("function clearLastPositionForCurrent()"));
check("resume seeks on loadedmetadata", src.includes('els.video.addEventListener("loadedmetadata", maybeResumePosition);') && src.includes('els.video.addEventListener("durationchange", maybeResumePosition);') && src.includes("function maybeResumePosition()"));
check("resume pending is url-guarded", src.includes("if (!e || e.url !== p.url) { state._pendingResume = null; return; }"));
check("resume queued only for restored playlist", src.includes("state._pendingResume = { url: entries[startIdx].url, pos: Number(pos.pos) };") && src.includes("resumeLastChannel: true"));
check("resume reset on fresh playlist", src.includes("state.current = -1;\n  state._pendingResume = null;"));
// Mute: visible control, one toggle path for button + M key, persists.
check("mute button in shell", shellSrc.includes('id="mute-btn"') && shellSrc.includes('aria-label="Mute"'));
check("mute toggle shared by button + M key", src.includes("function toggleMute()") && src.includes('els.muteBtn.addEventListener("click", toggleMute)') && src.includes('else if (ev.key === "m" || ev.key === "M") {\n    toggleMute();'));
check("mute button synced on volumechange + boot", src.includes('els.video.addEventListener("volumechange", syncMuteBtn);') && src.includes("els.video.muted = state.muted;\nsyncMuteBtn();"));
check("boot restore keeps persisted mute", src.includes("applyVolume(state.volume, true)") && src.includes("if (vol > 0 && !keepMuted)"));
check("autoplay tap-unmute skips mute button", src.includes('closest("#mute-btn")') && src.includes("&& !onMuteBtn"));
// j/k zapping + help parity.
check("j/k channel keys", src.includes('else if (ev.key === "j" || ev.key === "J") { state._skipChain = 0; step(1); }') && src.includes('else if (ev.key === "k" || ev.key === "K") { state._skipChain = 0; step(-1); }'));
check("help lists j/k", src.includes("←/→ or J/K previous/next channel"));
// Screen-reader track-change announcements.
check("now-playing live region markup", shellSrc.includes('id="now-announce"') && shellSrc.includes('class="sr-only"'));
check("sr-only CSS", cssSrc.includes(".sr-only{position:absolute"));
check("announcer wired in renderNow", src.includes("function announceNow(e)") && src.includes("announceNow(e);") && src.includes("announceNow(null);"));
// Parser: options emitted above #EXTINF attach to the entry; still no
// leaking across entries (cleared after every URL push).
const vlcAbove = parseM3U("#EXTM3U\n#EXTVLCOPT:http-user-agent=UA0\n#EXTINF:-1,A\nhttps://a.example/x.m3u8\n#EXTINF:-1,B\nhttps://b.example/y.m3u8");
check("options above EXTINF kept", vlcAbove[0].vlc && vlcAbove[0].vlc["http-user-agent"] === "UA0");
check("options do not leak to next entry", vlcAbove[1].vlc === null);
const kodiAbove = parseM3U("#KODIPROP:inputstream.adaptive.manifest_type=mpd\n#EXTINF:-1,A\nhttps://a.example/manifest");
check("kodi prop above EXTINF kept", kodiAbove[0].kodi && isDashUrl(kodiAbove[0].url, kodiAbove[0]) === true);
// Duplicate names: distinct URLs stay distinct entries (downstream keys are urls).
const dupNames = parseM3U("#EXTM3U\n#EXTINF:-1,Same Name\nhttps://a.example/same.m3u8\n#EXTINF:-1,Same Name\nhttps://b.example/same.m3u8");
check("duplicate names kept as separate entries", dupNames.length === 2 && dupNames[0].name === "Same Name" && dupNames[1].name === "Same Name");
check("duplicate names distinct urls", dupNames[0].url !== dupNames[1].url);
// tvg-name fallback when the comma name is empty or missing.
check("tvg-name fallback empty name", parseExtinf('#EXTINF:-1 tvg-name="Fallback Name",').name === "Fallback Name");
check("tvg-name fallback no comma", parseExtinf('#EXTINF:-1 tvg-name="No Comma Name"').name === "No Comma Name");

// ---- Deep audit fixes: EXTGRP leak, keydown guards, export round-trip +
// blob revoke, playback lifecycle outside the Media Session guard. ----
// #EXTGRP belongs to the next entry only; it must not leak into later
// group-less rows (the parser used to keep it alive forever).
const extgrpLeak = parseM3U("#EXTM3U\n#EXTGRP:Movies\n#EXTINF:-1,A\nhttps://a.example/x.m3u8\n#EXTINF:-1,B\nhttps://b.example/y.m3u8");
check("EXTGRP applies to its entry", extgrpLeak[0].group === "Movies");
check("EXTGRP does not leak to later entries", extgrpLeak[1].group === "");
// Export must round-trip every parsed option: dropping #KODIPROP would
// silently change DASH routing on re-import.
const optRound = parseM3U("#EXTM3U\n#KODIPROP:inputstream.adaptive.manifest_type=mpd\n#EXTINF:-1,Dash Chan\nhttps://a.example/manifest\n#EXTINF:-1,Vlc Chan\n#EXTVLCOPT:http-user-agent=UA\n#EXTVLCOPT:program-id=9\nhttps://b.example/v.ts");
const optExport = exportM3U(optRound);
const optRe = parseM3U(optExport);
check("export keeps KODIPROP", optExport.includes("#KODIPROP:inputstream.adaptive.manifest_type=mpd"));
check("export keeps non-UA EXTVLCOPT", optExport.includes("#EXTVLCOPT:program-id=9"));
check("KODIPROP survives round-trip as DASH", optRe[0].kodi && isDashUrl(optRe[0].url, optRe[0]) === true);
check("EXTVLCOPT survives round-trip", optRe[1].vlc && optRe[1].vlc["program-id"] === "9" && optRe[1].vlc["http-user-agent"] === "UA");
// Keydown: every form control keeps its own keys (the volume slider's
// arrows used to double-fire and zap channels), modifier chords stay theirs.
check("keydown guard covers all INPUT controls", src.includes('t.tagName === "INPUT"') && src.includes('t.tagName === "SELECT"') && src.includes('t.tagName === "TEXTAREA"') && src.includes("t.isContentEditable"));
check("modifier chords never fire hotkeys", src.includes("if (ev.ctrlKey || ev.metaKey || ev.altKey) return;"));
// History removal is Delete-only (Backspace must stay text editing).
check("history Delete-only removal", src.includes('} else if (ev.key === "Delete" && combo.activeIndex >= 0) {') && !src.includes('ev.key === "Backspace") && combo.activeIndex'));
// Dead code gone: single KEY_SYSTEM_ERROR handling, single DASH route check.
check("no duplicate KEY_SYSTEM_ERROR handling", src.split("Hls.ErrorTypes.KEY_SYSTEM_ERROR").length === 2);
check("dash routing single streamKind decision", src.includes('const hintKind = kindOverride || streamKind(url, entry)') && src.includes('if (kind === "dash") {') && !src.includes("isDashUrl(url, entry) || (entry.kodi"));
// Playback lifecycle + resume must NOT sit behind the Media Session
// guard: Safari/Firefox lack navigator.mediaSession and would lose the
// stall watchdog, wake lock, position saving and resume entirely.
const pbStart = src.indexOf("function setupPlaybackEvents()");
const msStart = src.indexOf("function setupMediaSession()");
const stepStart = src.indexOf("function step(dir, opts)");
check("setupPlaybackEvents exists before setupMediaSession", pbStart >= 0 && msStart > pbStart && stepStart > msStart);
const pbBody = src.slice(pbStart, msStart);
const msBody = src.slice(msStart, stepStart);
check("watchdog + wake lock outside mediaSession guard", pbBody.includes("startWatchdog();") && pbBody.includes("acquireWakeLock();") && !msBody.includes("startWatchdog") && !msBody.includes("acquireWakeLock"));
check("resume wiring outside mediaSession guard", pbBody.includes("maybeResumePosition") && pbBody.includes("saveLastPosition(els.video.currentTime, els.video.duration);") && pbBody.includes("clearLastPositionForCurrent") && !msBody.includes("maybeResumePosition") && !msBody.includes("saveLastPosition"));
check("boot calls setupPlaybackEvents", src.includes("setupPlaybackEvents();\nsetupMediaSession();"));

// ---- v2.0 overhaul: channel numbers, stream badges, fit mode, sleep timer, buffering ----
const chnoParsed = parseM3U('#EXTM3U\n#EXTINF:-1 tvg-chno="7" group-title="News",Seven\nhttps://x/7.m3u8\n#EXTINF:-1 ch-number="12",Twelve\nhttps://x/12.m3u8\n#EXTINF:-1,Plain\nhttps://x/p.m3u8');
check("tvg-chno parsed", chnoParsed[0].chno === "7");
check("ch-number alias parsed", chnoParsed[1].chno === "12");
check("missing channel number empty", chnoParsed[2].chno === "");
check("channelNo explicit, leading zero and index fallback", channelNo(chnoParsed[0], 0) === "7" && channelNo({ chno: "007" }, 3) === "007" && channelNo({}, 4) === "5");
const chnoExport = exportM3U(chnoParsed);
check("export keeps tvg-chno", chnoExport.includes('tvg-chno="7"') && parseM3U(chnoExport)[0].chno === "7");
const chnoFixture = [
  { name: "B5", group: "B", chno: "5", url: "https://x/b5.m3u8", duration: "-1" },
  { name: "A2", group: "A", chno: "2", url: "https://x/a2.m3u8", duration: "900" },
  { name: "B-", group: "B", chno: "", url: "https://x/b-.m3u8", duration: "-1" },
  { name: "A1", group: "A", chno: "1", url: "https://x/a1.m3u8", duration: "-1" }
];
const byNumber = groupEntries(chnoFixture, "number");
check("sort by channel number groups and rows", byNumber.map(([g]) => g).join() === "A,B" && byNumber[0][1].map((e) => e.chno).join() === "1,2" && byNumber[1][1][0].chno === "5" && byNumber[1][1][1].chno === "");
check("sort number option in shell + js", shellSrc.includes('<option value="number">Channel number</option>') && src.includes('"reverse", "number"].includes(mode)'));
check("channel numbers rendered + searchable", src.includes('class="chan-no"') && src.includes("channelNo(e, idx)") && src.includes("channelNo(e, indexOf.get(e))"));
check("stream format + VOD helpers", streamFormat("https://x/a.m3u8") === "HLS" && streamFormat("https://x/a.mpd") === "DASH" && streamFormat("https://x/a.ts") === "MPEG-TS" && streamFormat("https://x/a.flv") === "FLV" && streamFormat("https://x/a.mp4") === "MEDIA" && streamFormat("https://x/stream?id=1") === "STREAM" && streamVodLabel({ duration: "600" }) === "VOD" && streamVodLabel({ duration: "-1" }) === "LIVE");
check("format badge wired in controls", shellSrc.includes('id="now-kind"') && src.includes('els.nowKind.textContent = streamFormat(e.url, e) + " · " + streamVodLabel(e);'));
check("fit mode persisted, prepaint and keyboard", src.includes('storageGet("m3u-fit", "contain")') && src.includes('storageSet("m3u-fit", state.fitMode)') && shellSrc.includes('localStorage.getItem("m3u-fit")') && shellSrc.includes('id="fit-btn"') && src.includes('ev.key === "z" || ev.key === "Z"') && cssSrc.includes('[data-fit="cover"] #player{object-fit:cover}') && src.includes('function applyFitMode(mode, opts)') && src.includes('applyFitMode(state.fitMode, { silent: true });'));
check("fit button label + aria sync", src.includes('els.fitBtn.textContent = state.fitMode === "cover" ? "⛶ Fill" : "⛶ Fit";') && src.includes('els.fitBtn.setAttribute("aria-pressed"'));
check("sleep helpers", sleepRemainingMs(1000, 400) === 600 && sleepRemainingMs(1000, 1200) === 0 && formatSleepLeft(45 * 60000) === "45m" && formatSleepLeft(90 * 60000) === "1h 30m" && formatSleepLeft(0) === "");
check("sleep timer persisted + select wired", src.includes('storageGet("m3u-sleep-until"') && src.includes('storageSet("m3u-sleep-until"') && src.includes('id="more-sleep"') && src.includes('elx.id === "more-sleep"') && src.includes("applySleepTimer(v)") && shellSrc.includes('id="sleep-chip"'));
check("sleep timer arms on boot and pauses at expiry", src.includes("armSleepTimer();") && src.includes('setStatus("Sleep timer ended — playback paused", true);') && src.includes('els.video.pause();'));
check("buffering spinner wired", shellSrc.includes('id="buffering"') && cssSrc.includes("#stage.loading .buffering{display:flex}") && src.includes('els.stage.classList.add("loading")') && src.includes('addEventListener("waiting"') && src.includes('addEventListener("playing", () => {\n    els.stage.classList.remove("loading");'));
check("spinner clears on playback progress even after waiting/stalled", pbBody.includes('addEventListener("timeupdate", () => {') && pbBody.includes('if (!els.video.paused && !els.video.ended) els.stage.classList.remove("loading");'));
check("volume slider in controls synced", shellSrc.includes('id="vol-slider"') && src.includes('els.volSlider.addEventListener("input"') && src.includes('els.volSlider.value = String(Math.round(vol * 100))'));
check("empty-state quick actions", ["empty-open", "empty-sample", "empty-paste"].every((id) => shellSrc.includes('id="' + id + '"')) && src.includes('emptyOpen.addEventListener("click"') && src.includes('emptySample.addEventListener("click"') && src.includes('emptyPaste.addEventListener("click"'));
// ---- Compatibility overhaul: video/iOS attributes, prefixed fullscreen, old Safari fullscreen API ----
check("video element has inline/preload attributes for iOS + data saver", /<video[^>]*\bplaysinline\b/.test(shellSrc) && /<video[^>]*\bwebkit-playsinline\b/.test(shellSrc) && /<video[^>]*\bpreload="metadata"/.test(shellSrc));
check("fullscreen CSS includes vendor-prefixed selectors + backdrop", cssSrc.includes("#stage:-webkit-full-screen") && cssSrc.includes("#stage:-moz-full-screen") && cssSrc.includes("#stage::backdrop"));
check("iPhone fullscreen falls back to both WebKit method spellings", src.includes("els.video.webkitEnterFullscreen || els.video.webkitEnterFullScreen") && src.includes("root.mozRequestFullScreen") && src.includes("doc.mozCancelFullScreen"));
check("mobile CSS guards text scaling/overscroll", cssSrc.includes("-webkit-text-size-adjust:100%") && cssSrc.includes("overscroll-behavior:none"));

// ---- DOM-stub boot smoke: run the whole app top-level headlessly, once
// in a Safari/Firefox-class browser (no navigator.mediaSession) and once
// in a Chrome-class one. Catches boot-time ReferenceErrors/typos that no
// source-level check can, and behaviorally proves resume works without
// the Media Session API. ----
function stubEl(tag) {
  const elx = {
    tagName: String(tag || "div").toUpperCase(),
    id: "", value: "", textContent: "", innerHTML: "", hidden: false, disabled: false,
    checked: false, volume: 0.7, muted: false, paused: true, currentTime: 0, duration: NaN,
    readyState: 0, style: {}, dataset: {}, files: [], options: [], selectedOptions: [],
    scrollTop: 0, scrollHeight: 0,
    classList: {
      _s: new Set(),
      toggle(c, f) { if (f === undefined) f = !this._s.has(c); if (f) this._s.add(c); else this._s.delete(c); return f; },
      add(c) { this._s.add(c); }, remove(c) { this._s.delete(c); }, contains(c) { return this._s.has(c); }
    },
    _ls: {},
    addEventListener(type, fn) { (this._ls[type] || (this._ls[type] = [])).push(fn); },
    removeEventListener() {}, dispatchEvent() { return true; },
    setAttribute() {}, getAttribute() { return null; }, removeAttribute() {}, hasAttribute() { return false; },
    appendChild() {}, remove() {}, focus() {}, blur() {}, click() {},
    querySelector() { return null; }, querySelectorAll() { return []; },
    closest() { return null; }, replaceWith() {}, insertAdjacentHTML() {},
    getBoundingClientRect() { return { top: 0, left: 0, bottom: 0, right: 0, width: 0, height: 0 }; },
    scrollIntoView() {}, play() { return Promise.resolve(); }, pause() {},
    canPlayType() { return ""; }, load() {},
    requestPictureInPicture() { return Promise.reject(new Error("stub")); }
  };
  return elx;
}
function fireStub(elx, type) {
  const ev = { type, target: elx, preventDefault() {}, stopPropagation() {} };
  for (const fn of (elx._ls[type] || [])) fn(ev);
}
function makeSandbox(withMediaSession) {
  const store = new Map();
  const byId = new Map();
  const document = {
    getElementById(id) {
      if (!byId.has(id)) {
        const elx = stubEl(id === "player" ? "video" : id.includes("input") ? "input" : id.includes("area") ? "textarea" : "div");
        elx.id = id;
        byId.set(id, elx);
      }
      return byId.get(id);
    },
    addEventListener() {}, removeEventListener() {},
    documentElement: stubEl("html"),
    body: stubEl("body"),
    createElement(tag) { return stubEl(tag); },
    activeElement: null,
    visibilityState: "visible",
    hidden: false,
    pictureInPictureEnabled: false,
    pictureInPictureElement: null,
    exitPictureInPicture() { return Promise.resolve(); },
    fullscreenElement: null,
    exitFullscreen() { return Promise.resolve(); },
    confirm() { return false; }
  };
  const nav = { userAgent: "Mozilla/5.0 (Node DOM stub)", language: "en" };
  if (withMediaSession) {
    nav.mediaSession = { metadata: null, playbackState: "none", _actions: {}, setActionHandler(a, h) { this._actions[a] = h; }, setPositionState() {} };
  }
  const win = {
    addEventListener() {},
    matchMedia() { return { matches: false, addEventListener() {}, addListener() {} }; },
    isSecureContext: false,
    confirm() { return false; }
  };
  const loc = { protocol: "https:", pathname: "/" };
  const lsStub = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  const fn = new Function("window", "document", "navigator", "location", "localStorage", "sessionStorage", "requestAnimationFrame",
    src + '\n;return { state, els, setStatus, stopWatchdog, toggleMute, applyVolume, flushLastPosition, sniffStreamUrl };');
  const api = fn(win, document, nav, loc, lsStub, lsStub, () => 0);
  return { api, nav, store };
}
let sbNoMs = null, sbNoMsErr = null;
try { sbNoMs = makeSandbox(false); } catch (e) { sbNoMsErr = e; }
if (sbNoMsErr) console.log("DOM-stub boot error (no Media Session):", sbNoMsErr && sbNoMsErr.stack || sbNoMsErr);
check("DOM-stub boot runs clean without Media Session", !sbNoMsErr && !!sbNoMs);
if (sbNoMs) {
  const api = sbNoMs.api, store = sbNoMs.store;
  check("boot smoke: state initialized", api.state && api.state.current === -1 && Array.isArray(api.state.entries));
  // Behavioral proof: breadcrumb + resume + ended-clear work without the API.
  api.state.entries = [{ name: "VOD", url: "https://x/vod.m3u8", group: "", logo: "", tvgId: "", duration: "600" }];
  api.state.current = 0;
  const v = api.els.video;
  v.currentTime = 120; v.duration = 600;
  fireStub(v, "timeupdate");
  const savedPos = JSON.parse(store.get("m3u-last-position") || "null");
  check("timeupdate saves position without Media Session", savedPos && savedPos.url === "https://x/vod.m3u8" && savedPos.pos === 120);
  v.currentTime = 0;
  api.state._pendingResume = { url: "https://x/vod.m3u8", pos: 120 };
  fireStub(v, "loadedmetadata");
  check("loadedmetadata seeks resume without Media Session", v.currentTime === 120);
  api.setStatus(""); // cancel the transient status timer so the suite exits fast
  fireStub(v, "ended");
  check("ended clears position without Media Session", store.get("m3u-last-position") === "");
  api.stopWatchdog();
  const origFetch = globalThis.fetch;
  let cancelled = false;
  try {
    globalThis.fetch = async () => ({
      ok: true, status: 200,
      headers: { get: (k) => String(k).toLowerCase() === "content-type" ? "application/vnd.apple.mpegurl" : null },
      body: { cancel: async () => { cancelled = true; } }
    });
    const probedKind = await api.sniffStreamUrl("https://x/live/user/pass/123");
    check("sniffStreamUrl classifies HLS response and cancels the body", probedKind === "hls" && cancelled);
  } finally {
    globalThis.fetch = origFetch;
  }
}
let sbMs = null, sbMsErr = null;
try { sbMs = makeSandbox(true); } catch (e) { sbMsErr = e; }
if (sbMsErr) console.log("DOM-stub boot error (with Media Session):", sbMsErr && sbMsErr.stack || sbMsErr);
check("DOM-stub boot runs clean with Media Session", !sbMsErr && !!sbMs);
if (sbMs) {
  const ms = sbMs.nav.mediaSession;
  check("mediaSession action handlers registered", ms && typeof ms._actions.play === "function" && typeof ms._actions.nexttrack === "function" && ms._actions.seekbackward === null);
}

console.log(`parse: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
