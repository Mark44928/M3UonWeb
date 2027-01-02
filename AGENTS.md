# AGENTS.md — M3UonWeb

## Project

Static HTML/CSS/JS IPTV player: M3U/M3U8 playlists (file, drag & drop, paste, URL fetch), HLS via hls.js (native HLS only when Safari has ManagedMediaSource or hls.js is unsupported), DASH via dash.js, MPEG-TS/FLV via mpegts.js, direct media via `<video>`. No build tooling, no framework, no bundler — `index.html` is the shipped artifact with CSS/JS inlined by `make sync`. CDNs are pinned: hls.js 1.7.5, mpegts.js 1.8.0, dash.js 5.3.0 (jsDelivr, never `latest`). Live at https://mark44928.github.io/M3UonWeb/ (branch deploy, no Actions workflow).

## Termux Notes

- Working dir: `~/repos/M3UonWeb` (/data/data/com.termux/files/home/repos/M3UonWeb)
- No FHS paths, no sudo. Serve with `make start` (`python3 -m http.server 8080`).

## Conventions

- Edit `css/styles.css` / `js/app.js`, then `make sync` (scopes the app script block by its `"use strict"` head; the pre-paint restore script in `<head>` is hand-written and must survive sync).
- No comments unless the why is not obvious from the code; match existing style (dense one-liners, no emojis in code except existing UI glyphs).
- Themes are CSS custom properties under `[data-theme="..."]` in `css/styles.css` + an `<option>` in `index.html`. `tests/check_themes.py` guards CSS/HTML/JS/README agreement.
- Pure logic (parser, export, proxy helpers, logo helpers, channel-number/format/sleep helpers) lives above the `// ---------- state ----------` marker in `js/app.js`; `tests/test_parse.mjs` extracts and exercises it headlessly. Keep new pure helpers above the marker or the tests silently stop covering them. `tvg-chno`/`ch-number` parse into `entry.chno`, survive export, render as `.chan-no` (falling back to playlist position via `channelNo`), are searchable, and drive the `number` sort.
- Playback invariants: direct first, then proxy walk (`proxy.cors.dev` → `api.allorigins.win/raw?url=` encoded); the active proxy rewrites ALL HLS playlist/segment URLs through the custom loader and ALL DASH requests through `addRequestInterceptor` registered **before** `initialize()`, including https CORS-missing segments; proxied response URLs are unwrapped so relative segment/key URLs resolve against the upstream manifest. HLS prefers native playback whenever `canPlayType` reports support (Safari and Android Chrome, matching pre-overhaul behavior) unless a proxy is needed or hls.js is the only option; desktop/MSE browsers without native HLS use hls.js. On an HLS DRM/key-system error, if native HLS is supported it retries once natively with the original URL (`state._nativeDrmTried`/`_nativeFallback`) before failing, because native playback can decrypt streams hls.js has no `drmSystems` for; proxy retry clears `_nativeFallback` but not `_nativeDrmTried` so it cannot loop. AES key-load failures (`keyLoadError`) retry through the proxy and are not reported as DRM; only real EME/DRM details are. DASH DRM classification uses real dash.js protection codes plus explicit DRM/key-system/widevine/fairplay/playready text — never a bare `license` substring in a URL/message. MPEG-TS/FLV goes through mpegts.js; direct media through `<video>`; missing MediaSource / libraries fail with a status message instead of hanging. `isMpegtsUrl`/`isFlvUrl`/`isDirectMediaUrl`/`unwrapProxiedUrl` keep format detection working on proxied URLs. Every async callback is generation-guarded (`state._gen`). `failCurrent` is idempotent per generation. Quality pin is `manualLevel`, never `currentLevel`. `#stage.loading` drives the buffering spinner (`waiting`/`stalled` add it; `playing`/`canplay`/`pause`/`error`/`emptied`/teardown remove it). Fit/Fill is persistent `m3u-fit` (`data-fit` on `<html>`, `applyFitMode`, `Z`/long-press) rather than a timed inline override.
- Persistence: every toggle/option round-trips through `m3u-*` localStorage keys and syncs its visible control on boot (`syncShuffleBtn`, `syncAutoskipBtn`, proxy sync block, volume slider, fit button). Theme/view/sidebar/fit also restore pre-paint from the `<head>` script. Sleep timer stores `m3u-sleep-until` + `m3u-sleep-min`, re-arms on boot only when the deadline is still in the future, and pauses at expiry; its interval is never started when off. New settings need read-at-boot + write-on-change + boot sync, or they reset to defaults.
- Channel search is a plain live filter. Playlist history (recent URLs) lives only on the header URL bar combobox. There is no sidebar history block and no Recent-channels strip — do not re-add either.
- VOD resume: playback position persists per stream URL (`m3u-last-position`; 5s-throttled timeupdate writes, forced flush in `play()` before `state.current` moves and on pagehide). The seek happens only in `maybeResumePosition` (loadedmetadata/durationchange, URL-guarded, finite duration only — live never resumes); `ended` clears it. Never seek on a guessed duration. Position persistence + stall watchdog + wake lock live in `setupPlaybackEvents` and must stay OUTSIDE the `setupMediaSession` guard (Safari/Firefox lack `navigator.mediaSession`).
- Bump `CACHE_NAME` in `sw.js` on every shell change (currently `m3uonweb-v35`), or returning devices keep serving the stale shell.

## Tasks

- Theme: add `[data-theme="name"]` block with all CSS vars, `<option value="name">`, register in `THEMES` in `js/app.js`.
- Parser change: edit the pure section, add a case to `tests/test_parse.mjs`, run `make sync && make check`.
- Playback change: keep generation guards + stale-closure checks (`myHls !== hls`, `myGen !== state._gen`) on every new handler/timer.

## Verification

- `make check` — `node --check` (app + SW), manifest JSON, inline CSS/JS sync assertions, `tests/check_themes.py`, `node tests/test_parse.mjs` (365 assertions).
- `make sync-size` / `make sync-js` — re-inline `css/styles.css` / `js/app.js` into `index.html`.
- Manual smoke test in browser: load the Sample playlist, zap a few channels, press F for fullscreen, open More and switch quality/audio, hide/show sidebar (Ctrl+B), restart and confirm settings + last playlist/channel (and VOD position) resume.
