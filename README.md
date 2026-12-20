# M3UonWeb

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

**Play M3U / M3U8 playlists on the web — open a file, drag & drop, paste, or fetch a URL. Nothing leaves your device.**

Static PWA with a CDN-external hls.js fallback, in the style of [CalculaHTML](../CalculaHTML): one `index.html` with inline CSS/JS (synced from `css/` and `js/`), a service worker for offline use, and HLS playback via hls.js from CDN when the browser lacks native HLS.

<!-- screenshots -->

## Screenshots

![M3UonWeb player (live site)](docs/screenshot-web.png)
![M3UonWeb with the sample playlist loaded](docs/screenshot-loaded.png)

## Features

- Load playlists four ways: file picker, drag & drop, clipboard paste, or URL fetch
- Full `#EXTINF` parsing: channel name (with `tvg-name` fallback), `group-title`, `tvg-logo`, `tvg-id`; `#EXTVLCOPT`/`#KODIPROP` options and `#EXTGRP` handled wherever they appear around the tag
- Grouped channel list with collapsible categories (collapsed by default, remembered per group), search and group filter, logos with initials fallback, favorites (★ persisted in `localStorage`), and hide channel/group from the ⋮ More panel
- Recent playlists in the URL bar dropdown (focus or type to filter, ↑/↓ + Enter, × per item, Clear all) — channel search stays a plain live filter with a clear button
- Playback: native HLS on browsers that report HLS support (Safari, Android Chrome) unless a proxy is needed or hls.js is the only option; hls.js otherwise on MSE/ManagedMediaSource browsers; **DASH (`.mpd`) via dash.js**; **MPEG-TS `.ts`/`.m2ts`/`.mts` and `.flv` via mpegts.js**; direct media (`.mp4`, `.webm`, audio) via native `<video>`; unsupported browsers get a clear message instead of a hang
- Resilient playback: codec-probed rendition start, hls.js media-error recovery and level step-down, DASH error handling by code, 12s stall watchdog with recovery ladder, proxy walk for blocked streams (manifest + all segment requests, including https CORS-missing segments), and **auto-skip** of dead channels (toggleable, bounded to one pass)
- Android-friendly: Media Session (notification + headset controls), Screen Wake Lock while playing, Picture-in-Picture, muted-autoplay fallback with tap-to-unmute, swipe gestures (channel/volume/double-tap), hideable sidebar (rail on desktop, drawer/sheet on phones and tablets), screen-reader live announcements for channel changes
- Prev / next / shuffle plus a visible mute toggle in the control bar; keyboard: `Space` play-pause, `←`/`→` or `J`/`K` step channels, `↑`/`↓` volume, `M` mute, `F` fullscreen, `P` PiP, `Ctrl/Cmd+B` sidebar, `?` help
- **Everything persists across restarts**: theme, view (grid/list), sort, sidebar, logos, gestures, proxy, auto-skip, shuffle, volume/mute, favorites, hidden/collapsed groups, playlist history — and the last fetched playlist reloads automatically, resuming its last channel and (for VOD) the playback position
- Five themes — Default, Greenit, Bluney, Yellen, Mono (persisted; guarded by a drift test like CalculaHTML)
- Export the loaded playlist back to `.m3u`
- Sample button loads two public single-rendition test streams so you can try it instantly

## Run it

```bash
make start        # python3 -m http.server 8080
# then open http://localhost:8080
```

Or just open `index.html` directly — file loading and drag & drop work from `file://`, though URL fetch and the service worker need http(s).

## Notes

- **Mixed content / CORS:** an `https://` page cannot load `http://` streams directly (Chrome auto-upgrades domain URLs but hard-blocks IP-literal hosts, and never upgrades `fetch()`). The player tries direct playback first, then automatically retries through keyless public proxies (`proxy.cors.dev` → `api.allorigins.win/raw?url=` encoded, toggleable with the **Proxy** button, on by default) — including HLS playlist/segment requests and DASH manifest/segment requests, not just the top-level manifest. Proxied streams pass through that operator — fine for public streams, never for private/credentialed URLs, and the player says so on screen when proxying. Streams that need a custom `User-Agent`/`Referer` (`#EXTVLCOPT`) cannot be proxied in a browser and will likely fail; they are played direct-only with a warning. The playlist itself always loads when opened as a file.
- **Libraries:** hls.js 1.7.5, mpegts.js 1.8.0 and dash.js 5.3.0, all pinned on jsDelivr (no `latest`).
- **Codec limits:** MPEG-TS/FLV needs H.264/H.265 + AAC and mpegts.js support (iOS 17.1+ via ManagedMediaSource; older iOS has no MSE and falls back only for native HLS/direct media). DASH and hls.js need MediaSource; unsupported devices get an explicit status message.
- **Note:** some channels may not work in a browser. If a channel didn't work, it might be a limitation of this web player or a broken channel.
- **Privacy:** playlists and favorites stay in `localStorage` on this device. No analytics, no account.
- **Installable:** manifest + service worker (stale-while-revalidate shell, like CalculaHTML). Bump `CACHE_NAME` in `sw.js` when shell files change.

## Develop

```bash
make check        # node --check + inline-sync assertions + theme drift + 327 tests
make sync         # re-inline css/styles.css and js/app.js into index.html
make sync-js      # only the JS half
make sync-size    # only the CSS half
```

`index.html` is the artifact; edit `css/styles.css` / `js/app.js` and run `make sync`. See [AGENTS.md](AGENTS.md) for invariants and [CONTRIBUTING.md](CONTRIBUTING.md) for the rules that keep this repo consistent.

## More from Mark44928

Built by [Mark44928](https://github.com/Mark44928) — mostly small tools for Termux and Linux; a few TUIs lean on FTXUI or Textual.

- [GitHub profile](https://github.com/Mark44928)
- [Project hub](https://mark44928.github.io/Mark44928/)
- [TuxMorph](https://github.com/Mark44928/TuxMorph) · [SnakTUI](https://github.com/Mark44928/SnakTUI) · [Pythonator](https://github.com/Mark44928/Pythonator)

## License

MIT
