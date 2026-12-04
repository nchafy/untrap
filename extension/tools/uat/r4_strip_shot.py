"""Round 4: a strip of four items from each tray, at 3x.

r4_pitch.py measures the native pitch at 104px with a 14px gap between items,
and ours at 90px with a 0px gap. Both are a single distinct value across every
interval, so the number is the evidence; this is the same fact where a reader
meets it.

Usage: python3 -I tools/uat/r4_strip_shot.py   (from extension/)
Writes /tmp/r4_native_strip.png and /tmp/r4_ours_strip.png
"""

import base64
import json
import pathlib
import sys
from pathlib import Path
import time

sys.path.insert(0, str(Path(__file__).resolve().parent))
import uta  # noqa: E402

BOX_JS = r"""
((itemSel) => {
  const items = [...document.querySelectorAll(itemSel)];
  if (items.length < 4) return { error: "fewer than four items",
                                 items: items.length };
  const a = items[0].getBoundingClientRect();
  const b = items[3].getBoundingClientRect();
  return { x: a.left + scrollX - 4, y: a.top + scrollY - 4,
           w: (b.right - a.left) + 8, h: a.height + 8,
           names: items.slice(0, 4).map((e) => e.getAttribute("aria-label")) };
})(%s)
"""


def grab(url, sel, out, settle):
    t = uta.Tab("about:blank")
    try:
        t.activate()
        t.goto(url, settle=True)
        time.sleep(settle)
        b = t.ev(BOX_JS % json.dumps(sel))
        if b.get("error"):
            print(out, "ERROR", b)
            return
        shot = t.t.call("Page.captureScreenshot", {
            "format": "png",
            "clip": {"x": b["x"], "y": b["y"], "width": b["w"],
                     "height": b["h"], "scale": 3},
            "captureBeyondViewport": False})
        pathlib.Path(out).write_bytes(base64.b64decode(shot["data"]))
        print(out, "%.0fx%.0f css px" % (b["w"], b["h"]))
    finally:
        t.close()


grab("https://www.instagram.com/", "div[aria-label^='Story by ']",
     "/tmp/r4_native_strip.png", 14)
grab("https://www.instagram.com/?variant=following", "[data-uta-story]",
     "/tmp/r4_ours_strip.png", 16)
