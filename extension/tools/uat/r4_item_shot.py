"""Round 4: a 6x screenshot of one item from each tray, side by side.

The vertical-stack measurement (r4_vstack.py) says our name box sits 6px higher
than Instagram's and our 89px ring therefore overlaps it. A picture is not the
evidence -- the numbers are -- but a reader asked for "identical", and the
overlap either shows or it does not.

Usage: python3 -I tools/uat/r4_item_shot.py   (from extension/)
Writes /tmp/r4_native_item.png and /tmp/r4_ours_item.png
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
  const it = items.find((e) => /, not seen$/.test(e.getAttribute("aria-label") || ""))
             || items[0];
  if (!it) return { error: "no item" };
  it.scrollIntoView({ block: "center", inline: "center" });
  const r = it.getBoundingClientRect();
  return { label: it.getAttribute("aria-label"),
           x: r.left + scrollX, y: r.top + scrollY,
           w: r.width, h: r.height };
})(%s)
"""


def grab(url, itemSel, out, settle):
    t = uta.Tab("about:blank")
    try:
        t.activate()
        t.goto(url, settle=True)
        time.sleep(settle)
        b = t.ev(BOX_JS % json.dumps(itemSel))
        if b.get("error"):
            print(out, "ERROR", b)
            return None
        time.sleep(1.0)
        b2 = t.ev(BOX_JS % json.dumps(itemSel))
        shot = t.t.call("Page.captureScreenshot", {
            "format": "png",
            "clip": {"x": b2["x"] - 3, "y": b2["y"] - 3,
                     "width": b2["w"] + 6, "height": b2["h"] + 6, "scale": 6},
            "captureBeyondViewport": False})
        pathlib.Path(out).write_bytes(base64.b64decode(shot["data"]))
        print(out, b2["label"], "%sx%s" % (b2["w"], b2["h"]))
        return b2
    finally:
        t.close()


grab("https://www.instagram.com/", "div[aria-label^='Story by ']",
     "/tmp/r4_native_item.png", 14)
grab("https://www.instagram.com/?variant=following", "[data-uta-story]",
     "/tmp/r4_ours_item.png", 16)
