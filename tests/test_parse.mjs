import assert from "node:assert";
import { readFileSync } from "node:fs";

// Extract the pure functions from js/app.js without running DOM code.
const src = readFileSync(new URL("../js/app.js", import.meta.url), "utf8");
const cut = src.indexOf("// ---------- state ----------");
if (cut < 0) throw new Error("parse section not found");
const code = src.slice(0, cut);
const fn = new Function(code + "\nreturn { parseM3U, parseExtinf, guessName, groupEntries, exportM3U, isDashUrl, isHlsUrl, proxyChain, isIpLiteralUrl, resolveUrl, safeLogoSrc };");
const { parseM3U, parseExtinf, guessName, groupEntries, exportM3U, isDashUrl, isHlsUrl, proxyChain, isIpLiteralUrl, resolveUrl, safeLogoSrc } = fn();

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
check("history dedupes by url", src.includes("h.url !== clean"));
check("history capped fetch", src.includes("MAX_PLAYLIST_BYTES") && src.includes("20 * 1024 * 1024"));

// DASH / mixed-content / IP detection
check("dash non-mpd", isDashUrl("http://x/stream.m3u8") === false);
check("proxy chain first is cors.dev", proxyChain("http://136.239.173.2:6610/a.mpd")[0].startsWith("https://proxy.cors.dev/http://136.239.173.2:6610/a.mpd"));
check("proxy chain strips fragment", !proxyChain("https://x/a.m3u8?tok=1#frag")[0].includes("#frag"));
check("proxy chain has no codetabs", proxyChain("https://x/a.m3u8").every((u) => !u.includes("codetabs")));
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
check("recent strip wired", src.includes('els.recent.addEventListener("click", handleChanClick)'));
check("hls loader rewrites segments", src.includes("extends BaseLoader") && src.includes("context.url = segProxy("));
check("dash interceptor registered before initialize", src.indexOf("addRequestInterceptor") < src.indexOf("dashPlayer.initialize(els.video, url, true)"));
check("dash pinned, not latest", !src.includes("cdn.dashjs.org/latest") && readFileSync(new URL("../index.html", import.meta.url), "utf8").includes("dashjs@5.3.0"));
check("hls pinned current", readFileSync(new URL("../index.html", import.meta.url), "utf8").includes("hls.js@1.7.5"));
check("media session pos state VOD-gated", src.includes("if (!isFinite(d) || !(d > 0)) return;"));
check("storage arrays guarded", src.includes("function asArray") && src.includes("asArray(parseJsonSafe"));
check("fetch timeout present", src.includes("AbortSignal.timeout(15000)"));
check("paste debounced", src.includes("setTimeout") && src.includes("pasteTimer"));
check("keyboard guard covers select", src.includes('t.tagName === "SELECT"'));
check("wide char safe search fold", src.includes('normalize("NFD")'));

console.log(`parse: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
