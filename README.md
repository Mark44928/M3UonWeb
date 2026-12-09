# M3UonWeb

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

**Play M3U / M3U8 playlists on the web — open a file, drag & drop, paste, or fetch a URL. Nothing leaves your device.**

Static, dependency-free PWA in the style of [CalculaHTML](../CalculaHTML): one `index.html` with inline CSS/JS (synced from `css/` and `js/`), a service worker for offline use, and HLS playback via hls.js from CDN when the browser lacks native HLS.

## Features

- Load playlists four ways: file picker, drag & drop, clipboard paste, or URL fetch
- Full `#EXTINF` parsing: channel name, `group-title`, `tvg-logo`, `tvg-id`
- Grouped channel list with search and group filter, logos, favorites (★ persisted in `localStorage`)
- Playback: native HLS where available (Safari), hls.js otherwise; direct files (`.ts`, `.mp4`) play natively
- Prev / next / shuffle, keyboard: `←` `→` step, `Space` play-pause
- Sample button loads two public test streams so you can try it instantly

## Run it

```bash
make start        # python3 -m http.server 8080
# then open http://localhost:8080
```

Or just open `index.html` directly — file loading and drag & drop work from `file://`, though URL fetch and the service worker need http(s).

## Notes

- **CORS:** many IPTV providers block cross-origin fetches and stream playback. The playlist still loads when opened as a file; streams that refuse CORS will show a playback error. Use a provider/relay that sends `Access-Control-Allow-Origin`, or a same-origin proxy.
- **Privacy:** playlists and favorites stay in `localStorage` on this device. No analytics, no account.
- **Installable:** manifest + service worker (stale-while-revalidate shell, like CalculaHTML). Bump `CACHE_NAME` in `sw.js` when shell files change.

## Develop

```bash
make check        # node --check + inline-sync assertions + parser tests
make sync         # re-inline css/styles.css and js/app.js into index.html
make sync-js      # only the JS half
make sync-size    # only the CSS half
```

`index.html` is the artifact; edit `css/styles.css` / `js/app.js` and run `make sync`.

## License

MIT
