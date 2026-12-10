"""Theme drift guard: CSS blocks, HTML options and js list must agree."""
from __future__ import annotations

import re
import sys


def main() -> int:
    css = open("css/styles.css", encoding="utf-8").read()
    html = open("index.html", encoding="utf-8").read()
    js = open("js/app.js", encoding="utf-8").read()
    readme = open("README.md", encoding="utf-8").read()

    css_themes = set(re.findall(r'\[data-theme="([a-z]+)"\]', css))
    # Only the theme <select> counts; scope to its block so other
    # selects (sort, group filter are JS-built) don't pollute the set.
    theme_block = re.search(r'<select id="theme-sel"[^>]*>(.*?)</select>', html, re.S)
    options = set(re.findall(r'<option value="([a-z]+)">', theme_block.group(1) if theme_block else ""))
    js_match = re.search(r'const THEMES = \[([^\]]+)\]', js)
    js_themes = set(re.findall(r'"([a-z]+)"', js_match.group(1))) if js_match else set()

    # "default" is the :root styling (no [data-theme] block needed).
    if "default" not in options or "default" not in js_themes:
        print("missing default theme in options/js")
        return 1
    css_themes.add("default")
    if not (css_themes == options == js_themes):
        print(f"theme drift: css={sorted(css_themes)} html={sorted(options)} js={sorted(js_themes)}")
        return 1

    LABELS = {"oldtv": "Old TV"}
    for theme in sorted(css_themes):
        label = LABELS.get(theme, theme.capitalize())
        if label not in readme:
            print(f"README is missing the theme label: {label}")
            return 1

    print("check-themes: OK")
    return 0


if __name__ == "__main__":
    sys.exit(main())
