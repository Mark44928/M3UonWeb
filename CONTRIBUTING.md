# Contributing to M3UonWeb

Thanks for improving M3UonWeb! It is a dependency-free static IPTV player:
plain HTML/CSS/JS, no frameworks, no build step. Playlists are parsed and
played entirely on the user's device.

## Ground rules

1. **No frameworks, no npm dependencies, no build tooling.** Everything
   ships as `index.html` (the artifact), `css/styles.css`, `js/app.js`,
   `sw.js`, and `manifest.webmanifest`. The only external scripts are the
   pinned CDN libraries: hls.js 1.7.5 and dash.js 5.3.0 on jsDelivr.
   Never `latest`.
2. **Edit the sources, then sync.** Change `css/styles.css` / `js/app.js`
   and run `make sync` to re-inline them into `index.html`. The
   pre-paint restore script in `<head>` is hand-written; `make sync`
   scopes the app block by its `"use strict"` head so it survives.
3. **Pure logic stays pure.** Parser, exporter, proxy helpers, and logo
   helpers live above the `// ---------- state ----------` marker in
   `js/app.js` so `tests/test_parse.mjs` can extract and test them
   without a DOM.
4. **Playback invariants.** Direct playback first, then the proxy walk
   (cors.dev → allorigins raw), including HLS/DASH segment requests.
   Every async callback is generation-guarded (`state._gen`). The
   quality pin is `manualLevel`, never `currentLevel`.
5. **Settings persist.** Every toggle/option reads its `m3u-*` key at
   boot, writes on change, and syncs its visible control. Theme, view,
   and sidebar also restore pre-paint so nothing flashes defaults.
6. **Two searches, kept separate.** Channel search is a plain live
   filter. Playlist history (recent URLs) lives only on the header URL
   bar. Do not add a sidebar history block or a Recent-channels strip.
7. **Bump the service-worker cache** (`CACHE_NAME` in `sw.js`) whenever
   shell files change, or returning devices keep the stale shell.
8. **Style**: match the surrounding code. No comments unless the why is
   not obvious.

## Getting started

1. Fork and clone the repository.
2. Serve it: `make start` (or open `index.html` directly; file loading
   works from `file://`, while URL fetch, the service worker, and PiP
   need http(s) or localhost).
3. Make your change in `css/styles.css` / `js/app.js`.
4. Sync and verify:

   ```bash
   make sync
   make check   # syntax + manifest + inline-sync + theme drift + 365 tests
   ```

5. Smoke-test in a browser: load the Sample playlist, zap channels,
   switch quality/audio in More, try fullscreen (F), hide the
   sidebar (Ctrl+B), restart, and confirm your settings, the last
   playlist, and the last channel are still there.

## Themes

Add a `[data-theme="name"]` block of CSS custom properties in
`css/styles.css`, register `<option value="name">` in `index.html`, and
add `"name"` to `THEMES` in `js/app.js`. `tests/check_themes.py` guards
that all three (plus the README list) agree.
