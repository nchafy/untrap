#!/usr/bin/env python3
"""Every element id a script looks up must exist in the page that loads it.

This exists because a missing id throws during setup, and the whole script dies
with it — every button on the page stops working, with no error the user can see.
The other suites cannot catch it: they exercise modules directly and never pair a
script with its HTML.
"""
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent

# page -> the scripts it loads from this extension
PAGES = {
    "src/options/options.html": ["src/options/options.js"],
    "src/popup/popup.html": ["src/popup/popup.js"],
    "src/gate/gate.html": ["src/gate/gate.js"],
}

problems = []
checked = 0

for page_rel, scripts in PAGES.items():
    page = ROOT / page_rel
    html = page.read_text()
    ids = set(re.findall(r'id="([^"]+)"', html))

    for script_rel in scripts:
        src = (ROOT / script_rel).read_text()

        # $("literal") and getElementById("literal")
        wanted = set(re.findall(r'\$\(\s*"([^"${}]+)"\s*\)', src))
        wanted |= set(re.findall(r'getElementById\(\s*"([^"${}]+)"\s*\)', src))

        for name in sorted(wanted):
            checked += 1
            if name not in ids:
                problems.append(f"{script_rel} looks up #{name}, absent from {page_rel}")

        # Templated lookups such as $(`feedPosts-${app}`) need every expansion to
        # exist. The app list is the only interpolation used, so expand it.
        for tmpl in set(re.findall(r'\$\(\s*`([^`]*\$\{[^`]*)`\s*\)', src)):
            prefix = tmpl.split("${")[0]
            if not prefix:
                continue
            matching = [i for i in ids if i.startswith(prefix)]
            checked += 1
            if not matching:
                problems.append(
                    f"{script_rel} builds ids like {prefix}… but {page_rel} has none"
                )

print(f"{checked} id lookups checked, {len(problems)} broken")
for p in problems:
    print(f"  BROKEN {p}")
sys.exit(1 if problems else 0)
