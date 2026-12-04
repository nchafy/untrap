#!/usr/bin/env python3
"""Does the window the extension opens actually contain a story composer?

Everything up to here was measured with CDP driving the browser. This asks the
EXTENSION to do it, through the same message the tile sends, and then reads the
window it opened. Nothing is uploaded and no file dialog is opened — a native
dialog would hang the browser.

The service worker must be running the code on disk. A pipe-installed
extension's worker keeps its `importScripts` snapshot pinned in the profile, and
neither a relaunch nor `registration.update()` refreshes it, so this script
REFUSES unless the worker has the handler. Load a copy from another path to get
a fresh worker:

    UTA_EXT=/some/copy python3 -I tools/launch-with-extension.py

Usage: python3 -I tools/uat/story_composer_live.py
"""
import json
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import uta  # noqa: E402

PROBE = r"""
(() => {
  const inputs = [...document.querySelectorAll('input[type="file"]')]
    .map((i) => i.getAttribute("accept") || "");
  const name = (el) => (el.getAttribute("aria-label") ||
    (el.innerText || "").trim()).toLowerCase();
  const yours = [...document.querySelectorAll('button,[role="button"],a[href]')]
    .filter((el) => /your story/.test(name(el)))
    .map((el) => {
      const r = el.getBoundingClientRect();
      return [Math.round(r.width), Math.round(r.height)];
    });
  return JSON.stringify({
    at: location.pathname,
    width: innerWidth,
    //: What the PAGE believes. The extension changes only the request header,
    //: so this stays the desktop string — and the composer appears anyway,
    //: which is the measurement the implementation rests on.
    navUA: navigator.userAgent.slice(0, 40),
    mediaInputs: inputs.filter((a) => /image|video/.test(a)).length,
    accepts: inputs,
    yourStory: yours,
  });
})()
"""


def wake(tries=5):
    ext_id = Path.home().joinpath(".uta-chrome-profile/.uta-ext-id").read_text().strip()
    for _ in range(tries):
        try:
            return uta.SW(), ext_id
        except Exception:
            p = uta.Tab(f"chrome-extension://{ext_id}/src/options/options.html")
            p.activate()
            time.sleep(3)
            p.close()
            time.sleep(1)
    sys.exit("the service worker never started")


def main():
    sw, ext_id = wake()
    ver = sw.ev("chrome.runtime.getManifest().version")
    has = sw.ev("typeof openStoryComposer")
    print(f"  extension {ext_id} at {ver}, openStoryComposer={has!r}")
    if has != "function":
        sw.close()
        sys.exit(
            "  STALE WORKER: the loaded worker does not have the handler, so "
            "nothing measured here would be about the code on disk. Load a copy "
            "from another path with UTA_EXT=<copy>."
        )

    before = json.loads(sw.ev(
        "chrome.declarativeNetRequest.getSessionRules()"
        ".then((r) => JSON.stringify(r.map((x) => x.id)))"
    ))
    print(f"  session rules before: {before}")

    #: The handler itself, called in the worker. NOT through
    #: `chrome.runtime.sendMessage`: a worker cannot message its own listener,
    #: and the attempt answered "Receiving end does not exist" — a probe bug
    #: that read as the composer failing. The listener's wiring is covered in
    #: test/sw.test.js, including that the rule lands before the navigation;
    #: what cannot be covered there is what Instagram serves.
    opened = json.loads(sw.ev(
        "openStoryComposer()"
        ".then((r) => JSON.stringify({ ok: true, ...r }))"
        ".catch((e) => JSON.stringify({ ok: false, error: String(e) }))"
    ))
    print(f"  the worker answered: {opened}")
    if not opened.get("ok"):
        sw.close()
        sys.exit(f"  the composer did not open: {opened.get('error')}")

    rules = json.loads(sw.ev(
        "chrome.declarativeNetRequest.getSessionRules()"
        ".then((r) => JSON.stringify(r))"
    ))
    print(f"  session rules after: {[r['id'] for r in rules]}")
    mine = [r for r in rules if r["id"] not in before]
    for r in mine:
        hdr = r["action"]["requestHeaders"][0]
        print(f"    rule {r['id']}: {hdr['header']}={hdr['value'][:32]!r}... "
              f"tabIds={r['condition'].get('tabIds')} "
              f"domains={r['condition'].get('requestDomains')}")

    bad = []
    if len(mine) != 1:
        bad.append(f"{len(mine)} rules were added, expected 1")

    #: Give the window its navigation, then read it.
    time.sleep(10)
    tabs = json.loads(sw.ev(
        "chrome.tabs.query({}).then((t) => JSON.stringify("
        "t.map((x) => ({ id: x.id, url: x.url, w: x.width }))))"
    ))
    target = next((t for t in tabs if t["id"] == opened["tabId"]), None)
    print(f"  the composer tab: {target}")
    if not target:
        sw.close()
        return ["the tab the worker opened is gone"]

    #: Read the page BY TAB ID, from the worker. `uta.Tab(url)` creates a
    #: target and sets a viewport on it rather than attaching to an existing
    #: one, so the first version of this measured its own 1600-wide Instagram
    #: tab and reported the feature broken. `executeScript` cannot land on the
    #: wrong tab and brings no viewport with it.
    #: The probe source is embedded as a function literal. Passing it as
    #: `new Function(...)` returned nothing: `executeScript` serialises `func`,
    #: and a function built that way did not survive the trip.
    fn = PROBE.strip()
    assert fn.startswith("(") and fn.endswith(")()"), "the probe must be an IIFE"
    fn = fn[1:-3]  # the arrow function, uncalled
    r = json.loads(sw.ev(
        "chrome.scripting.executeScript({ target: { tabId: "
        + str(opened["tabId"]) + " }, func: " + fn + " })"
        ".then((res) => (res && res[0] && res[0].result) ||"
        " JSON.stringify({ error: 'no result from the tab' }))"
        ".catch((e) => JSON.stringify({ error: String(e) }))"
    ))
    if r.get("error"):
        sw.ev(f"chrome.tabs.remove({opened['tabId']})")
        sw.close()
        return [f"could not read the composer window: {r['error']}"]

    print(f"\n  in the window the extension opened:")
    print(f"    at={r['at']!r} innerWidth={r['width']}")
    print(f"    navigator.userAgent as the page sees it: {r['navUA']!r}")
    print(f"    media file inputs={r['mediaInputs']} accepts={r['accepts']}")
    print(f"    'Your story' tiles: {r['yourStory']}")

    if r["width"] > 500:
        bad.append(f"the window is {r['width']} wide; the composer is not "
                   f"served above about 430")
    if r["mediaInputs"] == 0:
        bad.append("no media file input in the window — no composer")
    if not r["yourStory"]:
        bad.append("no 'Your story' tile in the window")
    if "video" in " ".join(r["accepts"]):
        print("    (note: a video input appeared, which earlier rounds did not "
              "see — stories from here were photo-only)")

    #: AND IT LETS GO. A rule left behind keeps asking as a phone for whatever
    #: Chrome reuses that tab id for.
    sw.ev(f"chrome.tabs.remove({opened['tabId']})")
    time.sleep(3)
    after = json.loads(sw.ev(
        "chrome.declarativeNetRequest.getSessionRules()"
        ".then((r) => JSON.stringify(r.map((x) => x.id)))"
    ))
    print(f"\n  session rules after closing the window: {after}")
    left = [r["id"] for r in mine if r["id"] in after]
    if left:
        bad.append(f"rule(s) {left} survived the window closing")
    sw.close()
    return bad


if __name__ == "__main__":
    out = main()
    print("\n  ---- verdict ----")
    if out:
        for b in out:
            print(f"  BAD: {b}")
    else:
        print("  the extension opened a window Instagram served a story "
              "composer into, and took its rule away again")
    sys.exit(1 if out else 0)
