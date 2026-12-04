"""Round 4, pass two: the seen ring, the name box, and ring concentricity.

Pass one (r4_side_by_side.py) had a defect of its own: the "seen" item was
selected with /(?<!not)\\s*seen$/, which MATCHES "not seen" -- the engine
retries the match at the "seen" offset where the lookbehind sees "not " rather
than "not". It measured the unseen item twice and reported it as both states.
Here the state is read off the end of the label as a plain string.

Also measured, because pass one showed the name box differs: every item's name
width and whether it is actually ellipsised. A fixed 66px name clips a long
username earlier than a name that may grow to the item's 90px.

Usage: python3 -I tools/uat/r4_side2.py   (from extension/)
"""

import json
import pathlib
import sys
from pathlib import Path
import time

sys.path.insert(0, str(Path(__file__).resolve().parent))
import uta  # noqa: E402

NATIVE = "https://www.instagram.com/"
INJECTED = "https://www.instagram.com/?variant=following"
RING_FROM, RING_TO = 38.0, 45.0
CLIP_HALF = 56

JS = r"""
((itemSel, ringSel, nameSel) => {
  const items = [...document.querySelectorAll(itemSel)];
  if (!items.length) return { error: "no items",
      nodes: document.getElementsByTagName("*").length };
  const nameOf = (item) => nameSel.startsWith("[")
    ? item.querySelector(nameSel)
    : [...item.querySelectorAll(nameSel)]
        .filter((e) => e.children.length === 0 && e.textContent.trim()).pop();
  const ringOf = (item) => item.querySelector(ringSel) ||
    (item.parentElement && item.parentElement.querySelector(ringSel));
  const state = (e) => {
    const l = e.getAttribute("aria-label") || "";
    if (l.endsWith(", not seen")) return "unseen";
    if (l.endsWith(", seen")) return "seen";
    return "unknown:" + l;
  };
  const rows = items.map((e) => {
    const n = nameOf(e), ring = ringOf(e), img = e.querySelector("img");
    const nb = n && n.getBoundingClientRect();
    const ib = e.getBoundingClientRect();
    const rb = ring && ring.getBoundingClientRect();
    const ab = img && img.getBoundingClientRect();
    return {
      state: state(e), label: e.getAttribute("aria-label"),
      text: n ? n.textContent : null,
      nameW: nb ? Math.round(nb.width * 100) / 100 : null,
      nameScrollW: n ? n.scrollWidth : null,
      nameClientW: n ? n.clientWidth : null,
      ellipsised: n ? n.scrollWidth > n.clientWidth : null,
      itemW: Math.round(ib.width * 100) / 100,
      ringBox: rb ? [Math.round(rb.width * 100) / 100,
                     Math.round(rb.height * 100) / 100] : null,
      /* concentricity: ring centre minus avatar centre, in css px */
      ringOffset: (rb && ab) ? [
        Math.round(((rb.left + rb.width / 2) - (ab.left + ab.width / 2)) * 100) / 100,
        Math.round(((rb.top + rb.height / 2) - (ab.top + ab.height / 2)) * 100) / 100,
      ] : null,
      ringCentre: rb ? [rb.left + rb.width / 2 + scrollX,
                        rb.top + rb.height / 2 + scrollY] : null,
      ringCssW: rb ? rb.width : null,
      title: e.getAttribute("title"),
      href: e.getAttribute("href"),
    };
  });
  return { nodes: document.getElementsByTagName("*").length, rows: rows,
           counts: rows.reduce((a, r) => (a[r.state] = (a[r.state] || 0) + 1, a), {}) };
})(%s, %s, %s)
"""

SAMPLE_JS = r"""
(async (b64, cssWidth, rFrom, rTo) => {
  const img = new Image();
  img.src = "data:image/png;base64," + b64;
  await img.decode();
  const scale = img.width / cssWidth;
  const c = new OffscreenCanvas(img.width, img.height);
  const ctx = c.getContext("2d");
  ctx.drawImage(img, 0, 0);
  const d = ctx.getImageData(0, 0, img.width, img.height).data;
  const px = (x, y) => {
    const i = (Math.round(y) * img.width + Math.round(x)) * 4;
    return [d[i], d[i + 1], d[i + 2], d[i + 3]];
  };
  const far = (p) => Math.max(255 - p[0], 255 - p[1], 255 - p[2]);
  const cx = img.width / 2, cy = img.height / 2;
  const out = {};
  for (let deg = 0; deg < 360; deg += 15) {
    const rad = (deg - 90) * Math.PI / 180;
    let best = [255, 255, 255, 255], bestR = null;
    for (let r = rFrom; r <= rTo; r += 0.25) {
      const p = px(cx + r * scale * Math.cos(rad), cy + r * scale * Math.sin(rad));
      if (far(p) > far(best)) { best = p; bestR = r; }
    }
    out[deg] = best; out[deg + "r"] = bestR;
  }
  return out;
})(%s, %s, %s, %s)
"""


def shot(t, centre, w):
    s = t.t.call("Page.captureScreenshot", {
        "format": "png",
        "clip": {"x": centre[0] - CLIP_HALF, "y": centre[1] - CLIP_HALF,
                 "width": CLIP_HALF * 2, "height": CLIP_HALF * 2, "scale": 1},
        "captureBeyondViewport": False})
    return t.ev(SAMPLE_JS % (json.dumps(s["data"]), CLIP_HALF * 2,
                             RING_FROM, RING_TO))


def measure(url, sels, settle):
    t = uta.Tab("about:blank")
    try:
        t.activate()
        t.goto(url, settle=True)
        time.sleep(settle)
        g = t.ev(JS % tuple(json.dumps(s) for s in sels))
        if g.get("error"):
            return g
        for want in ("unseen", "seen"):
            r = next((x for x in g["rows"] if x["state"] == want), None)
            if r and r["ringCentre"]:
                g[want + "Ring"] = shot(t, r["ringCentre"], r["ringCssW"])
                g[want + "Label"] = r["label"]
        return g
    finally:
        t.close()


def main():
    n = measure(NATIVE, ["div[aria-label^='Story by ']", "canvas", "div,span"], 14)
    o = measure(INJECTED, ["[data-uta-story]", "[data-uta-story-ring]",
                           "[data-uta-story-name]"], 16)
    pathlib.Path("/tmp/r4_side2.json").write_text(
        json.dumps({"native": n, "ours": o}, indent=1))
    for k, g in (("native", n), ("ours", o)):
        print(k, "nodes", g.get("nodes"), "counts", g.get("counts"),
              "err", g.get("error"))


main()
