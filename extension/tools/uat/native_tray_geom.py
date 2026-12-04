#!/usr/bin/env python3
"""The native ring's geometry and colour, off Instagram's own canvas.

Radial sweep for the annulus (where alpha turns on and off along +x from the
canvas centre) and an angular sweep at the stroke's own radius, so the gradient
is read where the ring actually is rather than where a fixed radius guesses.
"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import uta  # noqa: E402

JS = r"""
(() => {
  const tray = document.querySelector("div[data-pagelet='story_tray']");
  if (!tray) return { error: "no story_tray on this page", nodes: document.getElementsByTagName("*").length };
  const items = [...tray.querySelectorAll('div[aria-label^="Story by "]')];
  const canvases = [...tray.querySelectorAll("canvas")];
  const read = (canvas) => {
    const w = canvas.width, h = canvas.height;
    const cx = w / 2, cy = h / 2;
    const ctx = canvas.getContext("2d");
    let data;
    try { data = ctx.getImageData(0, 0, w, h).data; } catch (e) { return { error: String(e) }; }
    const px = (x, y) => {
      const i = (Math.round(y) * w + Math.round(x)) * 4;
      return [data[i], data[i + 1], data[i + 2], data[i + 3]];
    };
    // Radial: alpha along +x from the centre.
    const radial = [];
    for (let r = 0; r <= cx; r += 0.5) {
      const p = px(cx + r, cy);
      radial.push([r, p[3], p[0], p[1], p[2]]);
    }
    const on = radial.filter((r) => r[1] > 200);
    const inner = on.length ? on[0][0] : null;
    const outer = on.length ? on[on.length - 1][0] : null;
    const mid = inner !== null ? (inner + outer) / 2 : null;
    // Angular, at the stroke's own radius. 0deg is up, clockwise, which is
    // conic-gradient's convention.
    const ring = {};
    if (mid !== null) {
      for (let deg = 0; deg < 360; deg += 15) {
        const rad = (deg - 90) * Math.PI / 180;
        const p = px(cx + mid * Math.cos(rad), cy + mid * Math.sin(rad));
        ring[deg] = p;
      }
    }
    return { css: canvas.getBoundingClientRect().width, w, h, inner, outer, mid, ring };
  };
  const label = (el) => el && el.getAttribute("aria-label");
  const box = (el) => { const r = el.getBoundingClientRect(); return [Math.round(r.width*10)/10, Math.round(r.height*10)/10]; };
  const cs = (el, props) => { const s = getComputedStyle(el); const o = {}; for (const p of props) o[p] = s[p]; return o; };
  const out = { items: items.length, canvases: canvases.length, rings: [] };
  out.tray = { box: box(tray), style: cs(tray, ["display","padding","margin","background","overflowX","width","height"]) };
  for (const item of items.slice(0, 4)) {
    const img = item.querySelector("img");
    const canvas = item.querySelector("canvas");
    const nameEl = [...item.querySelectorAll("div,span")].filter(
      (e) => e.children.length === 0 && e.textContent.trim()).pop();
    out.rings.push({
      label: label(item),
      itemBox: box(item),
      itemStyle: cs(item, ["display","flexDirection","alignItems","width","height","margin","padding","justifyContent"]),
      imgBox: img ? box(img) : null,
      imgStyle: img ? cs(img, ["objectFit","borderRadius","width","height"]) : null,
      imgSrcHost: img && img.src ? new URL(img.src).host : null,
      imgParentStyle: img && img.parentElement ? cs(img.parentElement, ["borderRadius","overflow","width","height"]) : null,
      canvasBox: canvas ? box(canvas) : null,
      canvasOffset: canvas && img ? (() => {
        const c = canvas.getBoundingClientRect(), i = img.getBoundingClientRect();
        return { dx: Math.round((i.left + i.width/2 - c.left - c.width/2)*10)/10,
                 dy: Math.round((i.top + i.height/2 - c.top - c.height/2)*10)/10 };
      })() : null,
      name: nameEl ? { text: nameEl.textContent, box: box(nameEl),
                       style: cs(nameEl, ["fontSize","lineHeight","fontWeight","color","maxWidth","overflow","textOverflow","whiteSpace","marginTop","fontFamily"]) } : null,
      sample: canvas ? read(canvas) : null,
    });
  }
  return out;
})()
"""


def main():
    t = uta.Tab("about:blank")
    try:
        t.activate()
        t.goto("https://www.instagram.com/", settle=True)
        nodes = t.ev("document.getElementsByTagName('*').length")
        print("nodes:", nodes)
        out = t.ev(JS)
        with open("/tmp/ring.json", "w") as f:
            json.dump(out, f)
        d = out
        print("tray", d.get("tray"), "items", d.get("items"), "canvases", d.get("canvases"))
        for r in d.get("rings", []):
            s = r["sample"]
            print()
            print(r["label"], "inner", s["inner"], "outer", s["outer"], "mid", s["mid"],
                  "canvas", r["canvasBox"], "img", r["imgBox"])
            print("  " + " ".join(
                f"{k}:{v[0]},{v[1]},{v[2]}/a{v[3]}" for k, v in s["ring"].items()))
    finally:
        t.close()


main()
