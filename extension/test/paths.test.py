#!/usr/bin/env python3
"""Every path the extension references must resolve to a file that exists.

This exists because a wrong path here is invisible to the other suites: the
engine and DOM tests import sources directly, so they never exercise how the
browser resolves them. A service worker's importScripts resolves relative to the
script's own directory, which silently turned "../rules/bundle.js" in
src/background/ into src/rules/bundle.js and stopped the worker registering at all.

Root-relative paths ("/rules/bundle.js") are the fix and what this enforces.
"""
import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
problems = []
checked = 0


def resolve(ref: str, from_file: pathlib.Path) -> pathlib.Path:
    if ref.startswith("/"):
        return ROOT / ref.lstrip("/")
    return (from_file.parent / ref).resolve()


def check(ref: str, from_file: pathlib.Path, kind: str) -> None:
    global checked
    if ref.startswith(("http://", "https://", "data:", "chrome-extension://", "#")):
        return
    checked += 1
    target = resolve(ref, from_file)
    if not target.is_file():
        problems.append(
            f"{kind}: {from_file.relative_to(ROOT)} references {ref!r} -> "
            f"{target.relative_to(ROOT) if ROOT in target.parents else target} (missing)"
        )


# manifest
manifest = json.loads((ROOT / "manifest.json").read_text())
for ref in [manifest.get("background", {}).get("service_worker"),
            manifest.get("options_ui", {}).get("page"),
            manifest.get("action", {}).get("default_popup")]:
    if ref:
        check("/" + ref, ROOT / "manifest.json", "manifest")
for cs in manifest.get("content_scripts", []):
    for ref in cs.get("js", []) + cs.get("css", []):
        check("/" + ref, ROOT / "manifest.json", "content_scripts")

# importScripts in the service worker, which is the one that bit us
for js in ROOT.glob("src/**/*.js"):
    for call in re.findall(r"importScripts\(([^)]*)\)", js.read_text()):
        for ref in re.findall(r"""['"]([^'"]+)['"]""", call):
            check(ref, js, "importScripts")

# script/link references in every extension page
for page in ROOT.glob("src/**/*.html"):
    html = page.read_text()
    for ref in re.findall(r'<(?:script|link)[^>]+(?:src|href)="([^"]+)"', html):
        check(ref, page, "page asset")

print(f"{checked} path references checked, {len(problems)} broken")
for p in problems:
    print(f"  BROKEN {p}")
sys.exit(1 if problems else 0)
