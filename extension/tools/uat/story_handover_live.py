#!/usr/bin/env python3
"""The whole chain, through the extension: does the editor open on the photo?

Everything up to here measured one link at a time with CDP driving the browser.
This asks the EXTENSION to do all of it — open the window, tell it its screen is
portrait, hand over a photo — and then reads the window to see whether
Instagram's story editor is on screen with that image.

The service worker must be running the code on disk. Its `importScripts`
snapshot is pinned in the profile, so this REFUSES unless the handler it needs
is present. Load a copy from another path to get a fresh worker:

    UTA_EXT=/some/copy python3 -I tools/launch-with-extension.py

Nothing is posted. 'Add to your story' is looked for, never pressed.

Usage: python3 -I tools/uat/story_handover_live.py
"""
import base64
import json
import sys
import time
import zlib
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import uta  # noqa: E402

EXT_ID = Path.home().joinpath(".uta-chrome-profile/.uta-ext-id")


def tiny_png(width=1080, height=1920):
    """A valid PNG of story proportions, built here so nothing is read off disk."""
    def chunk(tag, data):
        return (len(data).to_bytes(4, "big") + tag + data +
                (zlib.crc32(tag + data) & 0xFFFFFFFF).to_bytes(4, "big"))

    ihdr = (width.to_bytes(4, "big") + height.to_bytes(4, "big") +
            bytes([8, 2, 0, 0, 0]))  # 8-bit truecolour
    row = b"\x00" + bytes([43, 108, 176]) * width
    raw = row * height
    png = (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) +
           chunk(b"IDAT", zlib.compress(raw, 6)) + chunk(b"IEND", b""))
    return png


READ = r"""
(() => {
  const text = (document.body.innerText || "").replace(/\s+/g, " ").slice(0, 280);
  const buttons = [...document.querySelectorAll('button,[role="button"]')]
    .map((b) => (b.getAttribute("aria-label") || b.innerText || "").trim())
    .filter((s) => s && s.length < 30).slice(0, 10);
  //: The image the editor is working on, if it drew one.
  const big = [...document.querySelectorAll("img,canvas")]
    .map((e) => { const r = e.getBoundingClientRect();
                  return { tag: e.tagName, w: Math.round(r.width),
                           h: Math.round(r.height) }; })
    .filter((x) => x.w > 120 && x.h > 160);
  return JSON.stringify({
    at: location.pathname,
    orientation: (screen.orientation || {}).type || null,
    screen: [screen.width, screen.height],
    viewport: [innerWidth, innerHeight],
    rotate: /rotate your device/i.test(text),
    canPost: buttons.some((b) => /add to (your )?story/i.test(b)),
    buttons,
    bigVisuals: big.slice(0, 4),
    text,
  });
})()
"""


def wake(tries=6):
    ext = EXT_ID.read_text().strip()
    for _ in range(tries):
        try:
            return uta.SW(), ext
        except Exception:
            try:
                p = uta.Tab(f"chrome-extension://{ext}/src/options/options.html")
                p.activate()
                time.sleep(3)
                p.close()
            except Exception:
                pass
            time.sleep(2)
    sys.exit("the service worker never started")


def main():
    sw, ext = wake()
    ver = sw.ev("chrome.runtime.getManifest().version")
    has = sw.ev("typeof openStoryComposer")
    furnish = sw.ev("typeof furnishStoryWindow")
    print(f"  extension {ext} at {ver}")
    print(f"  openStoryComposer={has!r} furnishStoryWindow={furnish!r}")
    if has != "function" or furnish != "function":
        sw.close()
        sys.exit("  STALE WORKER: the loaded worker lacks the handover, so "
                 "nothing here would be about the code on disk. Load a copy "
                 "with UTA_EXT=<copy>.")

    b64 = base64.b64encode(tiny_png()).decode()
    print(f"  handing over a {len(b64)}-char base64 PNG (1080x1920)")

    opened = json.loads(sw.ev(
        "openStoryComposer(" + json.dumps(
            {"name": "story.png", "type": "image/png", "b64": b64}) + ")"
        ".then((r) => JSON.stringify({ ok: true, ...r }))"
        ".catch((e) => JSON.stringify({ ok: false, error: String(e) }))",
        timeout=60,
    ))
    print(f"  the worker answered: "
          f"{ {k: v for k, v in opened.items() if k != 'b64'} }")
    if not opened.get("ok"):
        sw.close()
        return [f"the composer did not open: {opened.get('error')}"]

    #: The window has to load, be told what it is, and be given the photo, and
    #: then Instagram has to build the editor.
    time.sleep(22)
    #: MAIN world. In the isolated one, `screen.orientation` reads the
    #: browser's value however the page has redefined it — measured: the probe
    #: said landscape while the page saw portrait, and the orientation patch
    #: was deleted on that reading before the editor stopped drawing.
    r = json.loads(sw.ev(
        "chrome.scripting.executeScript({ target: { tabId: "
        + str(opened["tabId"]) + " }, world: 'MAIN', func: "
        + READ.strip()[1:-3] + " })"
        ".then((res) => (res && res[0] && res[0].result) ||"
        " JSON.stringify({ error: 'no result from the window' }))"
        ".catch((e) => JSON.stringify({ error: String(e) }))",
        timeout=60,
    ))

    bad = []
    if r.get("error"):
        bad.append(f"could not read the window: {r['error']}")
    else:
        print(f"\n  in the window:")
        print(f"    at={r['at']!r}  screen.orientation={r['orientation']!r}  "
              f"screen={r['screen']} viewport={r['viewport']}")
        print(f"    rotate prompt: {r['rotate']}")
        print(f"    can post: {r['canPost']}")
        print(f"    buttons: {r['buttons']}")
        print(f"    big visuals: {r['bigVisuals']}")
        print(f"    text: {r['text'][:150]!r}")

        if r["viewport"][0] >= r["viewport"][1]:
            bad.append(f"the window is not portrait ({r['viewport']})")
        #: Read in the page's own world, which is the only place the patch
        #: exists. The isolated world reports the browser's landscape whatever
        #: the page believes.
        if r["orientation"] != "portrait-primary":
            bad.append(f"the page sees {r['orientation']!r}; without portrait "
                       f"the editor shows the rotate prompt and offers no way "
                       f"to post")
        if r["rotate"]:
            bad.append("the window shows the rotate prompt, so no editor")
        if not r["at"].startswith("/create/story"):
            bad.append(f"the window is at {r['at']!r}, not the story composer")
        if not r["canPost"]:
            bad.append("no 'Add to your story' — the editor did not open on "
                       "the photo")

    #: Leave nothing behind either way.
    try:
        sw.ev(f"chrome.tabs.remove({opened['tabId']})")
        time.sleep(2)
        left = json.loads(sw.ev(
            "chrome.declarativeNetRequest.getSessionRules()"
            ".then((x) => JSON.stringify(x.map((y) => y.id)))"))
        print(f"\n  session rules after closing: {left}")
    except Exception as e:
        print(f"\n  (could not close the window: {e!r})")
    sw.close()
    return bad


if __name__ == "__main__":
    out = main()
    print("\n  ---- verdict ----")
    if out:
        for b in out:
            print(f"  BAD: {b}")
    else:
        print("  the extension opened the story editor on a photo it handed "
              "over — nothing left for the reader but to press Add to your story")
    sys.exit(1 if out else 0)
