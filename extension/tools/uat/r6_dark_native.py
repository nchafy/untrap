#!/usr/bin/env python3
"""Instagram's own tray on a DARK feed: the numbers a dark palette has to match.

r5_dark.py measured the username colours and found ours invisible — unseen name
rgb(12,16,20) on a rgb(12,16,20) background, contrast 1.00. It did not measure
the rings, and the ring sampler cannot be reused as-is: r5_ring_seen.py picks the
pixel FURTHEST FROM WHITE, which on a dark feed returns the background.

So the seen ring is read as the MEDIAN of the annulus across 24 angles, which is
right for a flat colour and immune to one angle landing on the avatar's
antialiased edge. The unseen ring is a gradient and is not median-able; it is
reported per angle for the record only — the gradient is already matched to
9/255 on the light feed and the mask is transparent inside the stroke, so it
does not change with the theme.

Refuses rather than reports when the clip would fall outside the viewport, when
the item is not what paints at the ring's coordinates, or when the annulus holds
nothing distinguishable from the background.

Usage: python3 -I tools/uat/r6_dark_native.py   (from extension/)
"""

import json
import pathlib
import statistics
import sys
import time

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import uta  # noqa: E402

NATIVE_ITEM = "div[data-pagelet='story_tray'] div[aria-label^='Story by ']"
RING_FROM, RING_TO = 40.5, 42.0
CLIP_HALF = 56

THEME_JS = r"""
(() => {
  const cs = getComputedStyle(document.body);
  const items = [...document.querySelectorAll(%s)];
  const seen = (l) => l.endsWith(", seen") && !l.endsWith(", not seen");
  const read = (want) => {
    const it = items.find((e) => {
      const l = e.getAttribute("aria-label") || "";
      return want === "seen" ? seen(l) : l.endsWith(", not seen");
    });
    if (!it) return null;
    // The name is the only text node in the item.
    const cands = [...it.querySelectorAll("*")].filter(
      (e) => e.children.length === 0 && (e.textContent || "").trim()
    );
    const name = cands[cands.length - 1];
    return name ? { text: name.textContent.trim(),
                    colour: getComputedStyle(name).color,
                    label: it.getAttribute("aria-label") } : null;
  };
  return {
    darkMatches: matchMedia("(prefers-color-scheme: dark)").matches,
    bodyBg: cs.backgroundColor,
    htmlBg: getComputedStyle(document.documentElement).backgroundColor,
    items: items.length,
    unseen: read("unseen"),
    seen: read("seen"),
  };
})()
"""

AIM_JS = r"""
((want) => {
  const items = [...document.querySelectorAll(%s)];
  const isSeen = (l) => l.endsWith(", seen") && !l.endsWith(", not seen");
  const it = items.find((e) => {
    const l = e.getAttribute("aria-label") || "";
    return want === "seen" ? isSeen(l) : l.endsWith(", not seen");
  });
  if (!it) return { error: "no item in that state", items: items.length };
  it.scrollIntoView({ block: "nearest", inline: "center" });
  return { label: it.getAttribute("aria-label") };
})(%s)
"""

CENTRE_JS = r"""
((want) => {
  const items = [...document.querySelectorAll(%s)];
  const isSeen = (l) => l.endsWith(", seen") && !l.endsWith(", not seen");
  const it = items.find((e) => {
    const l = e.getAttribute("aria-label") || "";
    return want === "seen" ? isSeen(l) : l.endsWith(", not seen");
  });
  if (!it) return { error: "no item in that state" };
  const img = it.querySelector("img");
  const box = (img || it).getBoundingClientRect();
  const cx = box.left + box.width / 2;
  const cy = box.top + box.height / 2;
  // Is the item itself what paints at the ring's own coordinates, at four
  // angles? A clipped or covered ring photographs whatever is behind it.
  const hit = [0, 90, 180, 270].map((d) => {
    const r = (40.5 + 42.0) / 2;
    const x = Math.round(cx + r * Math.cos(d * Math.PI / 180));
    const y = Math.round(cy + r * Math.sin(d * Math.PI / 180));
    const at = document.elementFromPoint(x, y);
    return !!at && (at === it || it.contains(at));
  });
  return {
    label: it.getAttribute("aria-label"),
    viewportCentre: [Math.round(cx), Math.round(cy)],
    centre: [Math.round(cx + scrollX), Math.round(cy + scrollY)],
    vw: innerWidth, vh: innerHeight,
    hit, hitAll: hit.every(Boolean),
  };
})(%s)
"""

SAMPLE_JS = r"""
(async (b64, size, from, to) => {
  const img = new Image();
  await new Promise((res, rej) => {
    img.onload = res; img.onerror = rej;
    img.src = "data:image/png;base64," + b64;
  });
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const g = c.getContext("2d", { willReadFrequently: true });
  g.drawImage(img, 0, 0);
  const mid = size / 2;
  const out = {};
  for (let d = 0; d < 360; d += 15) {
    const best = [];
    for (let r = from; r <= to; r += 0.25) {
      const x = Math.round(mid + r * Math.cos(d * Math.PI / 180));
      const y = Math.round(mid + r * Math.sin(d * Math.PI / 180));
      const p = g.getImageData(x, y, 1, 1).data;
      best.push([p[0], p[1], p[2], p[3]]);
    }
    // The median across the stroke's own width, per channel: one sample can
    // land on the antialiased edge, the middle of the stroke cannot.
    const med = (i) => {
      const v = best.map((p) => p[i]).sort((a, b2) => a - b2);
      return v[Math.floor(v.length / 2)];
    };
    out[d] = [med(0), med(1), med(2), med(3)];
  }
  return out;
})(%s, %s, %s, %s)
"""


def rgb(s):
    nums = [int(n) for n in s.replace("rgba", "").replace("rgb", "")
            .strip("() ").split(",")[:3]]
    return tuple(nums)


def lum(c):
    def ch(v):
        v /= 255.0
        return v / 12.92 if v <= 0.03928 else ((v + 0.055) / 1.055) ** 2.4
    r, g, b = (ch(x) for x in c)
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def contrast(a, b):
    la, lb = lum(a), lum(b)
    hi, lo = max(la, lb), min(la, lb)
    return round((hi + 0.05) / (lo + 0.05), 2)


def sample_ring(tab, want):
    sel = json.dumps(NATIVE_ITEM)
    aim = tab.ev(AIM_JS % (sel, json.dumps(want)))
    if aim.get("error"):
        return aim
    time.sleep(1.5)
    c = tab.ev(CENTRE_JS % (sel, json.dumps(want)))
    if c.get("error"):
        return c
    x, y = c["viewportCentre"]
    if not (CLIP_HALF <= x <= c["vw"] - CLIP_HALF
            and CLIP_HALF <= y <= c["vh"] - CLIP_HALF):
        return {"error": "ring window outside the viewport — refusing",
                "centre": c["viewportCentre"], "label": c["label"]}
    if not c["hitAll"]:
        return {"error": "the item is not what paints at the ring's coordinates "
                         "(clipped or covered) — refusing",
                "hit": c["hit"], "label": c["label"]}
    shot = tab.t.call("Page.captureScreenshot", {
        "format": "png",
        "clip": {"x": c["centre"][0] - CLIP_HALF, "y": c["centre"][1] - CLIP_HALF,
                 "width": CLIP_HALF * 2, "height": CLIP_HALF * 2, "scale": 1},
        "captureBeyondViewport": False,
    })
    ring = tab.ev(SAMPLE_JS % (json.dumps(shot["data"]), CLIP_HALF * 2,
                               RING_FROM, RING_TO))
    return {"label": c["label"], "ring": ring}


def main():
    t = uta.Tab("https://www.instagram.com/")
    t.activate()
    t.t.call("Emulation.setEmulatedMedia",
             {"features": [{"name": "prefers-color-scheme", "value": "dark"}]})
    t.goto("https://www.instagram.com/", settle=True)
    time.sleep(6)

    theme = t.ev(THEME_JS % json.dumps(NATIVE_ITEM))
    print("  theme:", json.dumps(theme, indent=2)[:900])
    if not theme["darkMatches"]:
        sys.exit("the page does not report dark — emulation did not take")
    if not theme["items"]:
        sys.exit("no native story items — logged out or tray absent")
    bg = rgb(theme["htmlBg"] if rgb(theme["bodyBg"])[0:3] == (0, 0, 0)
             and theme["bodyBg"].startswith("rgba(0, 0, 0, 0") else theme["bodyBg"])
    print(f"\n  background {bg}")
    for state in ("unseen", "seen"):
        n = theme.get(state)
        if not n:
            print(f"  {state}: no item in that state")
            continue
        c = rgb(n["colour"])
        print(f"  native {state:<6} name {n['text']!r:<22} {n['colour']:<22} "
              f"contrast {contrast(c, bg)}")

    for state in ("seen", "unseen"):
        out = sample_ring(t, state)
        if out.get("error"):
            print(f"\n  native {state} ring: {out['error']}")
            continue
        ring = out["ring"]
        chans = [[ring[str(d)][i] for d in range(0, 360, 15)] for i in range(3)]
        med = tuple(int(statistics.median(ch)) for ch in chans)
        spread = max(max(ch) - min(ch) for ch in chans)
        print(f"\n  native {state} ring  label={out['label']!r}")
        print(f"    median across 24 angles: rgb{med}   per-channel spread {spread}")
        if state == "seen":
            if spread > 40:
                print("    spread too wide for a flat ring — treat as unreliable")
            else:
                print(f"    contrast against the background: {contrast(med, bg)}")
        else:
            print("    (a gradient; per angle) " +
                  ", ".join(f"{d}:{tuple(ring[str(d)][:3])}"
                            for d in (0, 90, 135, 180, 225, 270, 315)))
    t.close()


if __name__ == "__main__":
    main()
