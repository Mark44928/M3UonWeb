import assert from "node:assert";
import { readFileSync } from "node:fs";

// Extract the pure functions from js/app.js without running DOM code.
const src = readFileSync(new URL("../js/app.js", import.meta.url), "utf8");
const cut = src.indexOf("// ---------- state ----------");
if (cut < 0) throw new Error("parse section not found");
const code = src.slice(0, cut);
const fn = new Function(code + "\nreturn { parseM3U, parseExtinf, guessName, groupEntries, exportM3U, isDashUrl, isMixedContent, proxify, isIpLiteralUrl };");
const { parseM3U, parseExtinf, guessName, groupEntries, exportM3U, isDashUrl, isMixedContent, proxify, isIpLiteralUrl } = fn();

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

// DASH / mixed-content detection
check("dash mpd", isDashUrl("http://x/manifest.mpd?token=1") === true);
check("dash non-mpd", isDashUrl("http://x/stream.m3u8") === false);
check("proxy prefix", proxify("http://136.239.173.2:6610/a.mpd").startsWith("https://proxy.cors.dev/http://136.239.173.2:6610/a.mpd"));
check("ip literal detected", isIpLiteralUrl("http://136.239.173.2:6610/a.mpd") === true);
check("domain not ip literal", isIpLiteralUrl("https://example.com/a.m3u8") === false);
check("ipv6 literal", isIpLiteralUrl("http://[2001:db8::1]/a.m3u8") === true);

// export round-trip
const exported = exportM3U(entries);
const reparsed = parseM3U(exported);
check("export round-trip count", reparsed.length === entries.length);
check("export keeps group", reparsed[0].group === "News");
check("export keeps logo", reparsed[0].logo === "https://x/logo.png");
check("export header", exported.startsWith("#EXTM3U\n"));

console.log(`parse: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
