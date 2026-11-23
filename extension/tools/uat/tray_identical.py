#!/usr/bin/env python3
"""Is the injected row identical to Instagram's own tray? Measured, not eyeballed.

Both trays are measured the same way in the same browser minutes apart: the
geometry off `getComputedStyle` and `getBoundingClientRect`, and the ring off a
screenshot of the pixels as composited, sampled at 24 angles on the stroke's own
radius. The native ring is a canvas and the injected one is a masked gradient,
so comparing the canvas's own `getImageData` against a screenshot would compare
an unblended alpha against a blended one; a screenshot of both is the only
comparison that means anything.

Requires tools/launch-with-extension.py to be running, signed in.
Usage: python3 -I tools/uat/tray_identical.py   (from extension/)
"""

import json
import pathlib
import sys
import time

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import uta  # noqa: E402

NATIVE = "https://www.instagram.com/"
INJECTED = "https://www.instagram.com/?variant=following"

#: The native tray's own item and ring, and ours. One query, so a difference
#: cannot be a difference between two queries.
GEOM_JS = r"""
((itemSel, ringSel, nameSel, containerSel) => {
  const container = document.querySelector(containerSel);
  const items = [...document.querySelectorAll(itemSel)];
  if (!container || !items.length) {
    return { error: "nothing to measure", container: !!container, items: items.length,
             nodes: document.getElementsByTagName("*").length };
  }
  const cs = (el, props) => {
    const s = getComputedStyle(el); const o = {};
    for (const p of props) o[p] = s[p];
    return o;
  };
  const box = (el) => {
    const r = el.getBoundingClientRect();
    return { w: Math.round(r.width * 10) / 10, h: Math.round(r.height * 10) / 10,
             left: r.left, top: r.top };
  };
  const item = items[0];
  const ring = item.querySelector(ringSel) || item.parentElement.querySelector(ringSel);
  const img = item.querySelector("img");
  /* The deepest element in the item that holds its own text. The native
   * tray's name carries no attribute of ours, and `querySelector("div,span")`
   * takes the item's own wrapper, whose text is empty and whose box is the
   * item's — which is how the first run of this reported the native name as
   * 90x86 and 14px. */
  const nameEl = nameSel.startsWith("[")
    ? item.querySelector(nameSel)
    : [...item.querySelectorAll(nameSel)]
        .filter((e) => e.children.length === 0 && e.textContent.trim()).pop();
  return {
    nodes: document.getElementsByTagName("*").length,
    items: items.length,
    labels: items.slice(0, 3).map((e) => e.getAttribute("aria-label")),
    container: Object.assign(box(container),
      cs(container, ["display", "padding", "margin", "backgroundColor", "overflowX"])),
    item: Object.assign(box(item),
      cs(item, ["display", "flexDirection", "alignItems", "margin", "padding"])),
    ring: ring ? Object.assign(box(ring), {
      scrollLeft: 0,
      centre: (() => {
        const r = ring.getBoundingClientRect();
        return [r.left + r.width / 2 + scrollX, r.top + r.height / 2 + scrollY];
      })(),
      cssWidth: ring.getBoundingClientRect().width,
    }) : null,
    img: img ? Object.assign(box(img),
      cs(img, ["objectFit", "borderRadius"]), {
        loaded: img.complete && img.naturalWidth > 0,
        host: (() => { try { return new URL(img.src).host; } catch { return null; } })(),
        parent: cs(img.parentElement, ["borderRadius", "overflow"]),
      }) : null,
    name: nameEl ? Object.assign(box(nameEl), { text: nameEl.textContent },
      cs(nameEl, ["fontSize", "lineHeight", "fontWeight", "color", "overflow",
                "textOverflow", "whiteSpace", "marginTop", "fontFamily"])) : null,
  };
})(%s, %s, %s, %s)
"""

#: A screenshot, sampled along each ray rather than at one radius.
#:
#: Both rings are ~2.5px of antialiased stroke, and a screenshot's pixel grid is
#: aligned to the page rather than to the ring: a clip origin rounded by half a
#: pixel moves a fixed-radius sample off the stroke and reads the page's white
#: behind it. The first run of this comparison did exactly that and reported a
#: 157/255 difference at one angle and 4/255 at the next, which is a measurement
#: of the sampler. Walking r across the stroke and taking the pixel furthest
#: from the white it sits on reads the ring's colour at that angle and nothing
#: else.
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
    out[deg + "r"] = bestR;
  }
  return { imgW: img.width, scale, ring: out };
})(%s, %s, %s, %s)
"""

#: The stroke sits between r=40 and r=42.5 of the 89px box, measured by a radial
#: alpha sweep of the native canvas (tools/uat/native_tray_geom.py). The window
#: is wider than that on both sides so a half-pixel of grid offset cannot push
#: the whole stroke out of it.
RING_FROM, RING_TO = 38.0, 45.0
#: Captured wider than the ring so a ray near the diagonal stays inside the
#: image.
CLIP_HALF = 56


def sample_ring(tab, centre, css_width):
    """Screenshot the ring's own box and read its colour at 24 angles."""
    shot = tab.t.call("Page.captureScreenshot", {
        "format": "png",
        "clip": {"x": centre[0] - CLIP_HALF, "y": centre[1] - CLIP_HALF,
                 "width": CLIP_HALF * 2, "height": CLIP_HALF * 2, "scale": 1},
        "captureBeyondViewport": False,
    })
    return tab.ev(SAMPLE_JS % (json.dumps(shot["data"]), CLIP_HALF * 2,
                               RING_FROM, RING_TO))


def measure(url, selectors, settle=14):
    t = uta.Tab("about:blank")
    try:
        t.activate()
        t.goto(url, settle=True)
        time.sleep(settle)
        geom = t.ev(GEOM_JS % tuple(json.dumps(s) for s in selectors))
        if geom.get("error"):
            return geom, None
        ring = sample_ring(t, geom["ring"]["centre"], geom["ring"]["cssWidth"])
        return geom, ring
    finally:
        t.close()


def main():
    s = uta.SW()
    s.set_settings(s.defaults())
    s.close()
    print("settings: defaults, so the row is on because it ships on\n")

    print("— Instagram's own tray, on /")
    native, native_ring = measure(NATIVE, [
        'div[data-pagelet="story_tray"] div[aria-label^="Story by "]',
        "canvas",
        "div,span",
        'div[data-pagelet="story_tray"]',
    ])
    print(" ", json.dumps({k: native[k] for k in ("nodes", "items", "labels")}))
    print("  container", json.dumps(native.get("container")))
    print("  item     ", json.dumps(native.get("item")))
    print("  img      ", json.dumps(native.get("img")))
    print("  name     ", json.dumps(native.get("name")))

    print("\n— the injected row, on /?variant=following")
    ours, ours_ring = measure(INJECTED, [
        "[data-uta-stories] [data-uta-story]",
        "[data-uta-story-ring]",
        "[data-uta-story-name]",
        "[data-uta-stories]",
    ])
    print(" ", json.dumps({k: ours.get(k) for k in ("nodes", "items", "labels")}))
    print("  container", json.dumps(ours.get("container")))
    print("  item     ", json.dumps(ours.get("item")))
    print("  img      ", json.dumps(ours.get("img")))
    print("  name     ", json.dumps(ours.get("name")))

    if not native_ring or not ours_ring:
        print("\nno ring to compare; nothing below is measured")
        return 1

    print("\n— the ring, 24 angles, both off a screenshot")
    worst = 0
    worst_at = None
    angles = sorted((k for k in native_ring["ring"] if not k.endswith("r")), key=int)
    for deg in angles:
        a = native_ring["ring"][deg]
        b = ours_ring["ring"][deg]
        delta = max(abs(a[i] - b[i]) for i in range(3))
        if delta > worst:
            worst, worst_at = delta, deg
        print(f"  {deg:>3}deg  native {a[0]:>3},{a[1]:>3},{a[2]:>3} @r"
              f"{native_ring['ring'][deg + 'r']}   "
              f"ours {b[0]:>3},{b[1]:>3},{b[2]:>3} @r{ours_ring['ring'][deg + 'r']}   Δ{delta}")
    print(f"\n  worst channel difference {worst} at {worst_at}deg "
          f"(scale native {native_ring['scale']}, ours {ours_ring['scale']})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
