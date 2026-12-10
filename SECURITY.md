# Security policy

<!-- Project: Mark44928/M3UonWeb -->
This project runs locally in the browser: playlists are parsed and played on the user's device, nothing is uploaded, and no credentials are stored. Playlist URLs (which may contain tokens) are kept in `localStorage` on the device and are included in exported playlists — treat exported `.m3u` files like the secrets they may contain.

To report a vulnerability (e.g., an XSS via a crafted playlist channel name/group/logo, an unsafe URL handling issue, a service-worker cache problem):

1. Preferred: open a [GitHub Security Advisory](https://github.com/Mark44928/M3UonWeb/security/advisories/new) on this repository (private disclosure).
2. Or email the maintainer at the address listed on the owner profile.

Include: platform + version, steps to reproduce (a minimal crafted playlist helps), and impact if you can. We will acknowledge, fix, and credit (or keep anonymous, your choice) — usually quickly for a solo-maintained hobby project.

Do not disclose publicly until a fix is available.
