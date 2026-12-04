"""Round 4: where the username's glyphs actually land, in both trays.

Why this exists. The seen ring sampled 209/255 apart at 180deg between the two
trays. That is NOT the ring: 180deg in this convention is straight down, and at
r=40-42.5 a ray straight down from the ring's centre leaves the stroke and
enters the name box, so the sample read a glyph in one tray and the gap between
two glyphs in the other. The seen stroke is only ~36/255 from the white it sits
on, so "the pixel furthest from white along the ray" -- the estimator that is
correct for the unseen ring -- picks any darker neighbour instead: the name's
ink, or the next item's ring, which sits r=45.5 away.

So the real question behind that number is whether the glyphs land in the same
place, and `Range.getBoundingClientRect()` answers it directly. The two trays
declare the name differently (native: shrink-to-fit, text-align start; ours:
width 66px, text-align center), which can only show up on a name long enough to
ellipsise.

Usage: python3 -I tools/uat/r4_name_run.py   (from extension/)
"""

import json
import pathlib
import sys
from pathlib import Path
import time

sys.path.insert(0, str(Path(__file__).resolve().parent))
import uta  # noqa: E402

JS = r"""
((itemSel, nameSel) => {
  const items = [...document.querySelectorAll(itemSel)];
  const nameOf = (item) => nameSel.startsWith("[")
    ? item.querySelector(nameSel)
    : [...item.querySelectorAll(nameSel)]
        .filter((e) => e.children.length === 0 && e.textContent.trim()).pop();
  return items.map((e) => {
    const n = nameOf(e);
    if (!n || !n.firstChild) return null;
    const r = document.createRange();
    r.selectNodeContents(n);
    const tb = r.getBoundingClientRect();   /* the inline run itself */
    const nb = n.getBoundingClientRect();   /* the name box */
    const ib = e.getBoundingClientRect();   /* the item */
    const s = getComputedStyle(n);
    return {
      text: n.textContent,
      ellipsised: n.scrollWidth > n.clientWidth,
      /* the run's left and right edge, measured from the ITEM's left edge, so
       * the two trays are comparable despite sitting at different x */
      runLeftInItem: Math.round((tb.left - ib.left) * 100) / 100,
      runRightInItem: Math.round((tb.right - ib.left) * 100) / 100,
      runW: Math.round(tb.width * 100) / 100,
      runTopInItem: Math.round((tb.top - ib.top) * 100) / 100,
      boxLeftInItem: Math.round((nb.left - ib.left) * 100) / 100,
      boxW: Math.round(nb.width * 100) / 100,
      textAlign: s.textAlign, width: s.width, maxWidth: s.maxWidth,
    };
  }).filter(Boolean);
})(%s, %s)
"""


def measure(url, sels, settle):
    t = uta.Tab("about:blank")
    try:
        t.activate()
        t.goto(url, settle=True)
        time.sleep(settle)
        return t.ev(JS % tuple(json.dumps(s) for s in sels))
    finally:
        t.close()


def main():
    n = measure("https://www.instagram.com/",
                ["div[aria-label^='Story by ']", "div,span"], 14)
    o = measure("https://www.instagram.com/?variant=following",
                ["[data-uta-story]", "[data-uta-story-name]"], 16)
    pathlib.Path("/tmp/r4_name_run.json").write_text(
        json.dumps({"native": n, "ours": o}, indent=1))
    nb = {r["text"]: r for r in n}
    ob = {r["text"]: r for r in o}
    shared = [k for k in nb if k in ob]
    print("names rendered in both trays: %s of native %s / ours %s"
          % (len(shared), len(n), len(o)))
    print()
    print("%-20s %-10s %-26s %-26s %s"
          % ("name", "ellips", "native run L..R (in item)", "ours run L..R (in item)",
             "dL / dR"))
    worst = 0
    for k in shared:
        a, b = nb[k], ob[k]
        dl = round(b["runLeftInItem"] - a["runLeftInItem"], 2)
        dr = round(b["runRightInItem"] - a["runRightInItem"], 2)
        worst = max(worst, abs(dl), abs(dr))
        print("%-20s %-10s %-26s %-26s %s / %s"
              % (k[:20], a["ellipsised"],
                 "%s .. %s (w %s)" % (a["runLeftInItem"], a["runRightInItem"], a["runW"]),
                 "%s .. %s (w %s)" % (b["runLeftInItem"], b["runRightInItem"], b["runW"]),
                 dl, dr))
    print()
    print("worst glyph-run edge difference: %s css px" % worst)
    print("native declares: textAlign=%s width=%s maxWidth=%s"
          % (n[0]["textAlign"], n[0]["width"], n[0]["maxWidth"]))
    print("ours   declares: textAlign=%s width=%s maxWidth=%s"
          % (o[0]["textAlign"], o[0]["width"], o[0]["maxWidth"]))
    print("vertical: native run top in item %s ; ours %s"
          % (sorted(set(r["runTopInItem"] for r in n)),
             sorted(set(r["runTopInItem"] for r in o))))


main()
