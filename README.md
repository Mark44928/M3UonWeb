# M3UonWeb

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

Open an M3U or M3U8 playlist in the browser: pick a file, drag and drop it, paste the text, or fetch a URL. Parsing and playback run on the device, and nothing gets uploaded.

It is a static PWA. One `index.html` holds the CSS and JS inline (synced from `css/` and `js/`), a service worker makes it work offline, and hls.js loads from a CDN when the browser has no native HLS. Same shape as [CalculaHTML](../CalculaHTML).

<!-- screenshots -->

## Screenshots

![M3UonWeb player (live site)](docs/screenshot-web.png)
![M3UonWeb with the sample playlist loaded](docs/screenshot-loaded.png)

## Features

- Four ways in: file picker, drag and drop, clipboard paste, or a URL fetch
- Full `#EXTINF` parsing: channel name (with `tvg-name` fallback), `group-title`, `tvg-logo`, `tvg-id`, `tvg-chno`/`ch-number`, plus `#EXTVLCOPT`/`#KODIPROP` options and `#EXTGRP` wherever they appear around the tag. Channel numbers appear on every row, are searchable, and can drive the **Channel number** sort (groups and channels ordered by their lowest assigned number)
- Channels grouped into collapsible categories (collapsed by default, remembered per group), with search, a group filter, and logos that fall back to initials. Favorites (★) persist in `localStorage`; channels and groups can be hidden from the ⋮ More panel
- Recent playlists live in the URL bar dropdown (focus or type to filter, ↑/↓ plus Enter, × per item, Clear all). Channel search stays a plain live filter with a clear button
- Playback picks an engine per stream: hls.js first on MSE browsers (Chrome, Edge, Firefox, Samsung Internet, Android — including Chrome 142+ where native HLS is advertised but not always reliable), native HLS on Apple WebKit/TV browsers with hls.js fallback, DASH (`.mpd`) through dash.js, MPEG-TS (`.ts`, `.m2ts`, `.mts`) and `.flv` through mpegts.js, and plain media (`.mp4`, `.webm`, audio) through the native `<video>`. Extensionless provider URLs (Xtream `/live/...`, `.php`, query-only streams) are identified from the response with a tiny cancelled probe (HLS manifest, DASH MPD, raw MPEG-TS, FLV, MP4/WebM) or from `#KODIPROP`/query hints, and raw TS URLs prefer mpegts.js. `#KODIPROP` `manifest_type`, trusted path extensions and query hints share one classifier with path extensions winning over misleading query strings
- Recovers from bad streams: codec-probed rendition start (MSE or ManagedMediaSource), hls.js media-error recovery with level step-down, native HLS fallback before reporting DRM on Apple/TV browsers, conservative DASH DRM classification, a 12s stall watchdog with a recovery ladder, a proxy walk for blocked streams (manifest plus every segment request, including https segments that lack CORS headers), and auto-skip for dead channels (toggleable, one pass only)
- iOS/Safari/TV comfort: `playsinline`/`webkit-playsinline` inline playback, prefixed fullscreen APIs and both WebKit video-fullscreen spellings, ManagedMediaSource handling on iOS 17.1+, safe-area + `100dvh` layout with overscroll disabled, and a manual timeout fallback for older browsers without `AbortSignal.timeout/any`
- Overhauled TV-first interface: gradient header, card-style channel rows with number pills, a stage glow and buffering spinner, a format/VOD-LIVE badge in the control bar, quick-action buttons on the empty state, a volume slider in the controls, and polished More/help panels across all five themes
- Built for Android: Media Session (notification and headset controls), Screen Wake Lock while playing, Picture-in-Picture, persistent Fit/Fill (`Z` or long-press the video), muted autoplay with tap-to-unmute, swipe gestures for channel/volume/double-tap/zoom, a Sleep timer (Off / 15 / 30 / 60 / 90 min from More options) that pauses playback and survives reloads, a hideable sidebar (rail on desktop, drawer or sheet on phones and tablets), and screen-reader announcements on channel change
- Prev / next / shuffle and a visible mute toggle in the control bar. Keyboard: `Space` play-pause, `←`/`→` or `J`/`K` step channels, `↑`/`↓` volume, `M` mute, `F` fullscreen, `P` PiP, `Z` Fit/Fill, `Ctrl/Cmd+B` sidebar, `?` help
- Everything persists across restarts: theme, view (grid/list), sort, sidebar, logos, gestures, proxy, auto-skip, shuffle, volume/mute, fit mode, sleep timer deadline, favorites, hidden and collapsed groups, playlist history. The last fetched playlist reloads on its own and resumes at its last channel, plus the playback position for VOD
- Five themes: Default, Greenit, Bluney, Yellen, Mono. The choice persists, and a drift test guards the theme list the same way CalculaHTML does
- Export the loaded playlist back to `.m3u`
- The Sample button loads two public single-rendition test streams, so there is something to try right away

## Run it

```bash
make start        # python3 -m http.server 8080
# then open http://localhost:8080
```

Or open `index.html` directly. File loading and drag and drop work from `file://`; URL fetch and the service worker need http(s).

## Notes

- **Mixed content and CORS:** an `https://` page cannot load `http://` streams directly. Chrome auto-upgrades domain URLs but hard-blocks IP-literal hosts, and it never upgrades `fetch()`. So the player tries direct playback first and then retries through keyless public proxies (`proxy.cors.dev`, then `api.allorigins.win/raw?url=` encoded). That walk is toggleable with the Proxy button and on by default, and it covers HLS playlist and segment requests and DASH manifest and segment requests, not just the top-level manifest. Proxied streams pass through that operator, which is fine for public streams and never for private or credentialed URLs; the player says so on screen while proxying. Streams that need a custom `User-Agent` or `Referer` (`#EXTVLCOPT`) cannot be proxied from a browser and will most likely fail, so they play direct only with a warning. The playlist itself always loads when opened as a file.
- **Libraries:** hls.js 1.7.5, mpegts.js 1.8.2 and dash.js 5.3.0 legacy UMD, all pinned on jsDelivr (no `latest`).
- **Codec limits:** MPEG-TS and FLV need H.264/H.265 with AAC and mpegts.js support (iOS 17.1+ via ManagedMediaSource; older iOS has no MSE and falls back only for native HLS and direct media). DASH and hls.js need MediaSource (hls.js also supports ManagedMediaSource on iOS 17.1+). Devices without it get an explicit status message.
- **Some channels may not work in a browser.** When one fails, it is usually either a limit of this web player or a broken channel.
- **Privacy:** playlists and favorites stay in `localStorage` on this device. No analytics, no account.
- **Installable:** manifest plus service worker (stale-while-revalidate shell, like CalculaHTML). Bump `CACHE_NAME` in `sw.js` when shell files change.

## Develop

```bash
make check        # node --check + inline-sync assertions + theme drift + 386 tests
make sync         # re-inline css/styles.css and js/app.js into index.html
make sync-js      # only the JS half
make sync-size    # only the CSS half
```

`index.html` is the artifact, so edit `css/styles.css` or `js/app.js` and run `make sync`. [AGENTS.md](AGENTS.md) has the invariants; [CONTRIBUTING.md](CONTRIBUTING.md) has the rules that keep the repo consistent.

## More from Mark44928

Built by [Mark44928](https://github.com/Mark44928), mostly small tools for Termux and Linux, with a few TUIs leaning on FTXUI or Textual.

- [GitHub profile](https://github.com/Mark44928)
- [Project hub](https://mark44928.github.io/Mark44928/)
- [TuxMorph](https://github.com/Mark44928/TuxMorph) · [SnakTUI](https://github.com/Mark44928/SnakTUI) · [Pythonator](https://github.com/Mark44928/Pythonator)

## License

MIT
