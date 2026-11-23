"""Round 5: the SEEN ring's pixels, both trays, at the same 24 angles.

Why this is separate from r4_side_by_side.py: both trays sort every unseen
account ahead of every seen one, so the first seen item sits at x ~= 624 and
is outside the layout viewport. `Page.captureScreenshot` with
captureBeyondViewport:false returns white for a clip that falls outside it, so
r4_side_by_side.py reported the seen ring as pure white in BOTH trays and the
diff as 0 -- a window that contained no stroke, read as agreement. The item is
scrolled into view first here, and the run REFUSES to report when the window it
sampled holds nothing darker than near-white.

Usage: python3 -I tools/uat/r5_ring_seen.py   (from extension/)
"""

import json
import os
import pathlib
import sys
import time

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import uta  # noqa: E402

#: Default window is the spec's 38..45, wide enough that half a pixel of grid
#: offset cannot push the stroke out of it. On a SEEN item the stroke is only
#: rgb(219,223,228), lighter than the avatar photo's antialiased edge at r~38,
#: so "furthest from white" returns the photo on any angle where the face is
#: dark. Pass a narrow window (e.g. 40.5 42) to read the stroke alone.
RING_FROM = float(sys.argv[1]) if len(sys.argv) > 2 else 38.0
RING_TO = float(sys.argv[2]) if len(sys.argv) > 2 else 45.0
CLIP_HALF = 56

AIM_JS = r"""
((itemSel, ringSel, wantSeen, noScroll) => {
  const items = [...document.querySelectorAll(itemSel)];
  const seen = (l) => l.endsWith(", seen") && !l.endsWith(", not seen");
  const item = items.find((e) => {
    const l = e.getAttribute("aria-label") || "";
    return wantSeen ? seen(l) : l.endsWith(", not seen");
  });
  if (!item) return { error: "no item in that state", items: items.length };
  if (!noScroll) item.scrollIntoView({ block: "nearest", inline: "center" });
  return { label: item.getAttribute("aria-label"), scrolled: !noScroll };
})(%s, %s, %s, %s)
"""

#: Read AFTER the scroll and immediately before the capture: the feed injects
#: posts above the row, so a centre read any earlier is aimed at where the ring
#: used to be.
CENTRE_JS = r"""
((itemSel, ringSel, wantSeen) => {
  const items = [...document.querySelectorAll(itemSel)];
  const seen = (l) => l.endsWith(", seen") && !l.endsWith(", not seen");
  const item = items.find((e) => {
    const l = e.getAttribute("aria-label") || "";
    return wantSeen ? seen(l) : l.endsWith(", not seen");
  });
  if (!item) return { error: "no item in that state" };
  const ring = item.querySelector(ringSel) ||
    (item.parentElement && item.parentElement.querySelector(ringSel));
  if (!ring) return { error: "no ring" };
  const r = ring.getBoundingClientRect();
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  /* Being inside the layout viewport is not enough: an item past the 470px
   * post column is clipped away by the scroller's own overflow, and the clip
   * then samples the page behind the row -- white in our tray, the suggestions
   * sidebar's faces in Instagram's. Hit-test the stroke on all four sides. */
  const hit = [[0, 0], [41, 0], [-41, 0], [0, 41], [0, -41]].map(([dx, dy]) => {
    const e = document.elementFromPoint(cx + dx, cy + dy);
    return !!e && (item.contains(e) || e.contains(item) || e === ring);
  });
  return {
    label: item.getAttribute("aria-label"),
    cssWidth: r.width,
    centre: [cx + scrollX, cy + scrollY],
    viewportCentre: [cx, cy],
    hit: hit, hitAll: hit.every(Boolean),
    vw: innerWidth, vh: innerHeight,
  };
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
    out[deg] = best;
  }
  return { imgW: img.width, scale, ring: out };
})(%s, %s, %s, %s)
"""


#: Negative control: UTA_NO_SCROLL=1 leaves the seen item where it is, past
#: the end of the post column, and the hit test must then refuse.
NO_SCROLL = bool(os.environ.get("UTA_NO_SCROLL"))


def sample(tab, sels, want_seen):
    args = tuple(json.dumps(x) for x in (sels[0], sels[1], want_seen))
    aim = tab.ev(AIM_JS % (args + (json.dumps(NO_SCROLL),)))
    if aim.get("error"):
        return aim
    time.sleep(1.5)
    c = tab.ev(CENTRE_JS % args)
    if c.get("error"):
        return c
    x, y = c["viewportCentre"]
    #: A clip that falls outside the layout viewport comes back white, which is
    #: indistinguishable from "the two rings agree".
    if not (CLIP_HALF <= x <= c["vw"] - CLIP_HALF
            and CLIP_HALF <= y <= c["vh"] - CLIP_HALF):
        return {"error": "ring window outside the viewport -- refusing",
                "viewportCentre": [x, y], "vw": c["vw"], "vh": c["vh"],
                "label": c["label"]}
    if not c["hitAll"]:
        return {"error": "the item is not what paints at the ring's own "
                         "coordinates (clipped or covered) -- refusing",
                "hit": c["hit"], "viewportCentre": [x, y], "label": c["label"]}
    shot = tab.t.call("Page.captureScreenshot", {
        "format": "png",
        "clip": {"x": c["centre"][0] - CLIP_HALF, "y": c["centre"][1] - CLIP_HALF,
                 "width": CLIP_HALF * 2, "height": CLIP_HALF * 2, "scale": 1},
        "captureBeyondViewport": False,
    })
    out = tab.ev(SAMPLE_JS % (json.dumps(shot["data"]), CLIP_HALF * 2,
                              RING_FROM, RING_TO))
    out["label"] = c["label"]
    darkest = max(max(255 - v for v in out["ring"][str(d)][:3])
                  for d in range(0, 360, 15))
    out["darkest"] = darkest
    if darkest < 8:
        out["error"] = ("window holds nothing but white (darkest %d/255) -- "
                        "the stroke was not in the sampled ring" % darkest)
    return out


def measure(url, sels, settle):
    t = uta.Tab("about:blank")
    try:
        t.activate()
        t.goto(url, settle=True)
        time.sleep(settle)
        return {"seen": sample(t, sels, True), "unseen": sample(t, sels, False)}
    finally:
        t.close()


def main():
    native = measure("https://www.instagram.com/",
                     ["div[aria-label^='Story by ']", "canvas"], 14)
    ours = measure("https://www.instagram.com/?variant=following",
                   ["[data-uta-story]", "[data-uta-story-ring]"], 16)
    pathlib.Path("/tmp/r5_ring_seen.json").write_text(
        json.dumps({"native": native, "ours": ours}, indent=1))
    for state in ("unseen", "seen"):
        a, b = native[state], ours[state]
        print("==", state, "native", a.get("label"), "| ours", b.get("label"))
        if a.get("error") or b.get("error"):
            print("   native error:", a.get("error"))
            print("   ours   error:", b.get("error"))
            continue
        worst, wdeg = 0, None
        for deg in range(0, 360, 15):
            pa, pb = a["ring"][str(deg)][:3], b["ring"][str(deg)][:3]
            m = max(abs(x - y) for x, y in zip(pa, pb))
            if m > worst:
                worst, wdeg = m, deg
            print("   %3d  %-18s %-18s %d" % (deg, tuple(pa), tuple(pb), m))
        print("   darkest native %d ours %d" % (a["darkest"], b["darkest"]))
        print("   WORST channel diff %d at %sdeg" % (worst, wdeg))


main()
