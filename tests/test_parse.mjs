import assert from "node:assert";
import { readFileSync } from "node:fs";

// Extract the pure functions from js/app.js without running DOM code.
const src = readFileSync(new URL("../js/app.js", import.meta.url), "utf8");
const cut = src.indexOf("// ---------- state ----------");
if (cut < 0) throw new Error("parse section not found");
const code = src.slice(0, cut);
const fn = new Function(code + "\nreturn { parseM3U, parseExtinf, guessName, groupEntries, exportM3U, isDashUrl, isHlsUrl, proxyChain, isIpLiteralUrl, resolveUrl, safeLogoSrc, logoInitials, qualitySelection, qualityOptionLabel };");
const { parseM3U, parseExtinf, guessName, groupEntries, exportM3U, isDashUrl, isHlsUrl, proxyChain, isIpLiteralUrl, resolveUrl, safeLogoSrc, logoInitials, qualitySelection, qualityOptionLabel } = fn();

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
check("hls loader rewrites segments", src.includes("extends BaseLoader") && src.includes("context.url = segProxy("));
check("dash interceptor registered before initialize", src.indexOf("addRequestInterceptor") < src.indexOf("dashPlayer.initialize(els.video, url, true)"));
check("dash pinned, not latest", !src.includes("cdn.dashjs.org/latest") && readFileSync(new URL("../index.html", import.meta.url), "utf8").includes("dashjs@5.3.0"));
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
check("dash segment failures classified", src.includes("DOWNLOAD_ERROR_ID_SEGMENT_CODE") && src.includes("FRAGMENT_LOADER_LOADING_FAILURE_ERROR_CODE"));
check("load race token present", src.includes("const token = ++state._loadToken;") && src.includes("if (token !== state._loadToken) return;"));
check("load abort signal wired", src.includes("state._loadAbort.abort()") && src.includes("AbortSignal.any"));
check("file size cap on file/drop paths", src.includes("f.size > MAX_PLAYLIST_BYTES"));
check("stopPlayback cannot throw", src.includes("try { hls.destroy(); } catch (e)") && src.includes("try { els.video.pause(); } catch (e)"));
check("wakelock pending guard", src.includes("wakeLockPending") && src.includes("wakeLockPending = true") && src.includes("wakeLockPending = false"));
check("sw reload loop-guarded", src.includes('sessionStorage.getItem("m3u-sw-reload")') && src.includes('sessionStorage.setItem("m3u-sw-reload", location.pathname)'));
check("sw waiting asked to activate", src.includes('waiting.postMessage({ type: "SKIP_WAITING" })') && swSrc.includes('event.data.type === "SKIP_WAITING"'));
check("sw periodic update check", src.includes("reg.update().catch"));
check("sw cache bumped v4+", /"m3uonweb-v[4-9]"/.test(swSrc) || /"m3uonweb-v\d\d+"/.test(swSrc));
check("export url revoked once", src.includes("if (exportUrl === url)"));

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
check("volume persisted + slider", src.includes('storageGet("m3u-volume"') && src.includes('id="more-volume"') && src.includes("function applyVolume(v)"));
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
check("boot applies all persisted options", src.includes("applyViewMode(state.viewMode);") && src.includes("applyVolume(state.volume);") && src.includes("applySidebarHidden(state.sidebarHidden, { silent: true });") && src.includes("applyTheme(storageGet(\"m3u-theme\""));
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
check("sw cache bumped v23", swSrc.includes('"m3uonweb-v23"') || swSrc.includes('"m3uonweb-v24"') || swSrc.includes('"m3uonweb-v25"') || swSrc.includes('"m3uonweb-v26"') || swSrc.includes('"m3uonweb-v27"'));
check("sw cache bumped v24", swSrc.includes('"m3uonweb-v24"') || swSrc.includes('"m3uonweb-v25"') || swSrc.includes('"m3uonweb-v26"') || swSrc.includes('"m3uonweb-v27"'));
check("browser channel note shown", src.includes("some channels may not work in a browser. If a channel didn't work, it might be a limitation of this web player or a broken channel.") && shellSrc.includes("limitation of this web player or a broken channel"));
check("sw cache bumped v25", swSrc.includes('"m3uonweb-v25"') || swSrc.includes('"m3uonweb-v26"') || swSrc.includes('"m3uonweb-v27"'));
check("sw cache bumped v26", swSrc.includes('"m3uonweb-v26"') || swSrc.includes('"m3uonweb-v27"'));
check("seo json-ld present", shellSrc.includes("application/ld+json") && shellSrc.includes("WebApplication"));
check("sw cache bumped v27", swSrc.includes('"m3uonweb-v27"'));

console.log(`parse: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
