"""Round 4: the spacing between items, both trays.

The spec gives the item box (90x102, margin 0, padding 0) but not the pitch
from one item to the next, and the native ul's scrollWidth (2184 for 12 items
= 182 each) does not agree with a 90px item laid end to end. Either the native
tray spaces its items apart, or its scroller holds something besides the items.
Measured off the items' own left edges either way.

Usage: python3 -I tools/uat/r4_pitch.py   (from extension/)
"""

import json
import sys
from pathlib import Path
import time

sys.path.insert(0, str(Path(__file__).resolve().parent))
import uta  # noqa: E402

JS = r"""
((itemSel) => {
  const items = [...document.querySelectorAll(itemSel)];
  if (items.length < 2) return { error: "fewer than two items",
                                 items: items.length };
  const lefts = items.map((e) => e.getBoundingClientRect().left + scrollX);
  const pitches = [];
  for (let i = 1; i < lefts.length; i++)
    pitches.push(Math.round((lefts[i] - lefts[i - 1]) * 100) / 100);
  /* the gap between one item's right edge and the next item's left edge */
  const gaps = [];
  for (let i = 1; i < items.length; i++) {
    const a = items[i - 1].getBoundingClientRect();
    const b = items[i].getBoundingClientRect();
    gaps.push(Math.round((b.left - a.right) * 100) / 100);
  }
  /* what the items' own parent is, and whether it spaces them */
  const p = items[0].parentElement;
  const pp = p && p.parentElement;
  const cs = (el, ps) => { if (!el) return null;
    const s = getComputedStyle(el); const o = {};
    for (const q of ps) o[q] = s[q]; return o; };
  return {
    items: items.length,
    pitches: [...new Set(pitches)],
    gaps: [...new Set(gaps)],
    parent: p ? Object.assign({ tag: p.tagName.toLowerCase() },
      cs(p, ["display", "gap", "columnGap", "margin", "padding", "width"]),
      { w: Math.round(p.getBoundingClientRect().width * 100) / 100 }) : null,
    grandparent: pp ? Object.assign({ tag: pp.tagName.toLowerCase() },
      cs(pp, ["display", "gap", "columnGap", "overflowX"]),
      { w: Math.round(pp.getBoundingClientRect().width * 100) / 100,
        scrollWidth: pp.scrollWidth, childCount: pp.children.length }) : null,
    firstLeftInParent: Math.round(
      (items[0].getBoundingClientRect().left -
       p.getBoundingClientRect().left) * 100) / 100,
  };
})(%s)
"""


def measure(url, sel, settle):
    t = uta.Tab("about:blank")
    try:
        t.activate()
        t.goto(url, settle=True)
        time.sleep(settle)
        return t.ev(JS % json.dumps(sel))
    finally:
        t.close()


n = measure("https://www.instagram.com/", "div[aria-label^='Story by ']", 14)
o = measure("https://www.instagram.com/?variant=following", "[data-uta-story]", 16)
for k, g in (("native", n), ("ours", o)):
    print("==", k)
    print(json.dumps(g, indent=1))
