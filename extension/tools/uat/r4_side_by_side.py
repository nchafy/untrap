"""Round 4: our row against Instagram's own tray, number by number.

Both trays are read in the same browser session minutes apart with ONE query
function, so a difference cannot be a difference between two queries. The ring
is read off a screenshot of both, because the native ring is a canvas and ours
is a masked gradient: comparing the canvas's unblended `getImageData` against a
composited screenshot would compare two different things.

An unseen item AND a seen item are measured in each tray, because the ring is
the only part of the row that carries state.

Angles are the spec's own convention: 0deg is 12 o'clock, increasing clockwise
(CSS `conic-gradient`), i.e. rad = (deg - 90) * pi/180.

Usage: python3 -I tools/uat/r4_side_by_side.py   (from extension/)
"""

import json
import pathlib
import sys
from pathlib import Path
import time

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(Path(__file__).resolve().parent))
import uta  # noqa: E402

NATIVE = "https://www.instagram.com/"
INJECTED = "https://www.instagram.com/?variant=following"

#: The spec's eight angles, and the full sweep. The spec names 45deg as an
#: artefact of its own sampler rather than a stop, so it is reported but not
#: treated as a target.
SPEC_ANGLES = [0, 45, 90, 135, 180, 225, 270, 315]
SPEC_UNSEEN = {
    0: (224, 1, 171),
    90: (255, 160, 0),
    135: (255, 203, 0),
    180: (255, 162, 0),
    225: (255, 44, 67),
    270: (223, 0, 170),
    315: (211, 0, 197),
}
SPEC_SEEN = (219, 223, 228)

#: The stroke sits between r=40 and r=42.5 of the 89px box. Swept wider on both
#: sides so half a pixel of grid offset cannot push the stroke out of the
#: window; a FIXED radius reads the page's white behind the antialiased edge.
RING_FROM, RING_TO = 38.0, 45.0
CLIP_HALF = 56

GEOM_JS = r"""
((containerSel, itemSel, ringSel, nameSel) => {
  const container = document.querySelector(containerSel);
  const items = [...document.querySelectorAll(itemSel)];
  if (!container || !items.length) {
    return { error: "nothing to measure", container: !!container,
             items: items.length,
             nodes: document.getElementsByTagName("*").length };
  }
  const cs = (el, props) => {
    const s = getComputedStyle(el); const o = {};
    for (const p of props) o[p] = s[p];
    return o;
  };
  const box = (el) => {
    const r = el.getBoundingClientRect();
    return { w: Math.round(r.width * 100) / 100,
             h: Math.round(r.height * 100) / 100 };
  };
  const centreOf = (el) => {
    const r = el.getBoundingClientRect();
    return [r.left + r.width / 2 + scrollX, r.top + r.height / 2 + scrollY];
  };
  /* The deepest node in the item that holds its own text. An item wrapper's
   * textContent is the same string but its box is the item's. */
  const nameOf = (item) => nameSel.startsWith("[")
    ? item.querySelector(nameSel)
    : [...item.querySelectorAll(nameSel)]
        .filter((e) => e.children.length === 0 && e.textContent.trim()).pop();
  const ringOf = (item) =>
    item.querySelector(ringSel) ||
    (item.parentElement && item.parentElement.querySelector(ringSel));

  /* `/(?<!not)\s*seen$/` matched ", not seen" — \s* takes zero characters and
   * the lookbehind then reads "ot " — so the seen arm returned the same item
   * as the unseen arm and every per-state difference read as zero. Tested on
   * the whole suffix instead. */
  const byState = (wantUnseen) => items.find((e) => {
    const l = (e.getAttribute("aria-label") || "");
    return wantUnseen ? l.endsWith(", not seen")
                      : l.endsWith(", seen") && !l.endsWith(", not seen");
  });

  const detail = (item) => {
    if (!item) return null;
    const ring = ringOf(item), img = item.querySelector("img");
    const nameEl = nameOf(item);
    return {
      label: item.getAttribute("aria-label"),
      tag: item.tagName.toLowerCase(),
      item: Object.assign(box(item),
        cs(item, ["display", "flexDirection", "alignItems", "margin",
                  "padding", "justifyContent"])),
      ring: ring ? Object.assign(box(ring),
        { centre: centreOf(ring), cssWidth: ring.getBoundingClientRect().width,
          tag: ring.tagName.toLowerCase(),
          /* Viewport-relative, so the sampler can tell that its clip falls
           * outside the viewport. Both trays sort every unseen account ahead
           * of every seen one, so the first seen item sits near x=624 and is
           * off-viewport on a 470px column. */
          vcentre: (() => { const r = ring.getBoundingClientRect();
            return [r.left + r.width / 2, r.top + r.height / 2]; })(),
          /* And being inside the viewport is not enough either: an item past
           * the 470px post column is clipped by the scroller, so the clip
           * samples the page behind the row. Hit-test the stroke's four
           * sides. */
          hitAll: (() => {
            const r = ring.getBoundingClientRect();
            const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
            return [[0, 0], [41, 0], [-41, 0], [0, 41], [0, -41]].every(
              ([dx, dy]) => { const e = document.elementFromPoint(cx + dx, cy + dy);
                return !!e && (item.contains(e) || e.contains(item) || e === ring); });
          })(),
          vw: innerWidth, vh: innerHeight }) : null,
      img: img ? Object.assign(box(img),
        cs(img, ["objectFit", "borderRadius"]), {
          loaded: img.complete && img.naturalWidth > 0,
          host: (() => { try { return new URL(img.src).host; }
                         catch (e) { return null; } })(),
          parent: cs(img.parentElement, ["borderRadius", "overflow"]),
        }) : null,
      name: nameEl ? Object.assign(box(nameEl), { text: nameEl.textContent },
        cs(nameEl, ["fontSize", "lineHeight", "fontWeight", "color", "overflow",
                    "textOverflow", "whiteSpace", "marginTop", "maxWidth",
                    "textAlign", "fontFamily"])) : null,
    };
  };

  return {
    nodes: document.getElementsByTagName("*").length,
    items: items.length,
    labels: items.map((e) => e.getAttribute("aria-label")),
    container: Object.assign(box(container),
      cs(container, ["display", "padding", "margin", "backgroundColor",
                     "overflowX", "overflowY"])),
    scroller: (() => {
      const s = container.querySelector("ul") || container;
      const r = s.getBoundingClientRect();
      return { tag: s.tagName.toLowerCase(), scrollWidth: s.scrollWidth,
               clientWidth: s.clientWidth, scrollHeight: s.scrollHeight,
               clientHeight: s.clientHeight, offsetHeight: s.offsetHeight,
               h: Math.round(r.height * 100) / 100,
               overflowX: getComputedStyle(s).overflowX,
               overflowY: getComputedStyle(s).overflowY,
               scrollbarWidth: getComputedStyle(s).scrollbarWidth };
    })(),
    unseen: detail(byState(true)),
    seen: detail(byState(false)),
  };
})(%s, %s, %s, %s)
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
  /* Distance from the white the ring is drawn on. Taking the pixel furthest
   * from white along each ray reads the stroke rather than its antialiased
   * edge or the page behind it. */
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

CLIP_HALF_PX = CLIP_HALF


def sample_ring(tab, ring):
    """Sample the stroke, or refuse.

    `captureBeyondViewport:false` returns WHITE for a clip outside the layout
    viewport, and white-against-white reads as two rings agreeing. The seen
    ring was reported identical that way. Use tools/uat/r5_ring_seen.py, which
    scrolls the item into view, for the seen state.
    """
    centre, vc = ring["centre"], ring["vcentre"]
    if not (CLIP_HALF_PX <= vc[0] <= ring["vw"] - CLIP_HALF_PX
            and CLIP_HALF_PX <= vc[1] <= ring["vh"] - CLIP_HALF_PX):
        return {"error": "ring window outside the viewport -- refusing to "
                         "sample; run r5_ring_seen.py",
                "vcentre": vc, "vw": ring["vw"], "vh": ring["vh"]}
    if not ring.get("hitAll"):
        return {"error": "the item is not what paints at the ring's own "
                         "coordinates (clipped or covered) -- refusing to "
                         "sample; run r5_ring_seen.py, which scrolls it in",
                "vcentre": vc}
    shot = tab.t.call("Page.captureScreenshot", {
        "format": "png",
        "clip": {"x": centre[0] - CLIP_HALF_PX, "y": centre[1] - CLIP_HALF_PX,
                 "width": CLIP_HALF_PX * 2, "height": CLIP_HALF_PX * 2,
                 "scale": 1},
        "captureBeyondViewport": False,
    })
    out = tab.ev(SAMPLE_JS % (json.dumps(shot["data"]), CLIP_HALF_PX * 2,
                              RING_FROM, RING_TO))
    out["darkest"] = max(max(255 - v for v in out["ring"][str(d)][:3])
                         for d in range(0, 360, 15))
    if out["darkest"] < 8:
        out["error"] = ("window holds nothing but white (darkest %d/255) -- "
                        "no stroke in the sampled ring" % out["darkest"])
    return out


def measure(url, sels, settle):
    t = uta.Tab("about:blank")
    try:
        t.activate()
        t.goto(url, settle=True)
        time.sleep(settle)
        geom = t.ev(GEOM_JS % tuple(json.dumps(s) for s in sels))
        if geom.get("error"):
            return geom
        for state in ("unseen", "seen"):
            d = geom.get(state)
            if d and d.get("ring"):
                d["ringPx"] = sample_ring(t, d["ring"])
        return geom
    finally:
        t.close()


def main():
    sw = uta.SW()
    sw.set_settings(sw.defaults())
    print("settings == defaults:", sw.get_settings() == sw.defaults())
    sw.close()

    native = measure(NATIVE, ["div[data-pagelet='story_tray']",
                              "div[aria-label^='Story by ']", "canvas",
                              "div,span"], 14)
    ours = measure(INJECTED, ["[data-uta-stories]", "[data-uta-story]",
                              "[data-uta-story-ring]",
                              "[data-uta-story-name]"], 16)
    out = {"native": native, "ours": ours,
           "spec": {"unseen": SPEC_UNSEEN, "seen": SPEC_SEEN}}
    p = pathlib.Path("/tmp/r4_side_by_side.json")
    p.write_text(json.dumps(out, indent=1))
    print("written", p)
    for name, g in (("native", native), ("ours", ours)):
        print("--", name, "nodes", g.get("nodes"), "items", g.get("items"),
              "error", g.get("error"))


main()
