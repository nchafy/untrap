"""Round 4: the item's vertical stack, both trays, every edge.

r4_name_run.py found the glyph run 6px higher in our item than in Instagram's,
with the item, avatar, ring and name boxes all the sizes the spec gives. A
difference of 6px with every box the right size means the 12px of slack in a
102px item (74 avatar + 16 name) is distributed differently. This reads every
edge relative to the item's own top so the distribution is visible rather than
inferred.

Usage: python3 -I tools/uat/r4_vstack.py   (from extension/)
"""

import json
import pathlib
import sys
from pathlib import Path
import time

sys.path.insert(0, str(Path(__file__).resolve().parent))
import uta  # noqa: E402

JS = r"""
((itemSel, ringSel, nameSel) => {
  const item = document.querySelector(itemSel);
  if (!item) return { error: "no item" };
  const ib = item.getBoundingClientRect();
  const rel = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { top: Math.round((r.top - ib.top) * 100) / 100,
             bottom: Math.round((r.bottom - ib.top) * 100) / 100,
             h: Math.round(r.height * 100) / 100 };
  };
  const nameOf = nameSel.startsWith("[")
    ? item.querySelector(nameSel)
    : [...item.querySelectorAll(nameSel)]
        .filter((e) => e.children.length === 0 && e.textContent.trim()).pop();
  const img = item.querySelector("img");
  const ring = item.querySelector(ringSel) ||
    (item.parentElement && item.parentElement.querySelector(ringSel));
  const run = (() => {
    if (!nameOf || !nameOf.firstChild) return null;
    const r = document.createRange(); r.selectNodeContents(nameOf);
    const b = r.getBoundingClientRect();
    return { top: Math.round((b.top - ib.top) * 100) / 100,
             bottom: Math.round((b.bottom - ib.top) * 100) / 100,
             h: Math.round(b.height * 100) / 100 };
  })();
  const cs = (el, ps) => { if (!el) return null;
    const s = getComputedStyle(el); const o = {};
    for (const p of ps) o[p] = s[p]; return o; };
  return {
    label: item.getAttribute("aria-label"),
    itemH: Math.round(ib.height * 100) / 100,
    avatar: rel(img), avatarClip: rel(img && img.parentElement),
    ring: rel(ring), nameBox: rel(nameOf), run: run,
    itemStyle: cs(item, ["justifyContent", "rowGap", "gap", "paddingTop",
                         "paddingBottom", "lineHeight"]),
    clipStyle: cs(img && img.parentElement,
                  ["marginTop", "marginBottom", "position", "flex"]),
    nameStyle: cs(nameOf, ["marginTop", "marginBottom", "lineHeight",
                           "height", "display", "flex", "paddingTop"]),
    /* every flex child of the item, in order, with its own box */
    children: [...item.children].map((c) => Object.assign(
      { tag: c.tagName.toLowerCase() }, rel(c),
      cs(c, ["marginTop", "marginBottom", "position"]))),
  };
})(%s, %s, %s)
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
                ["div[aria-label^='Story by ']", "canvas", "div,span"], 14)
    o = measure("https://www.instagram.com/?variant=following",
                ["[data-uta-story]", "[data-uta-story-ring]",
                 "[data-uta-story-name]"], 16)
    pathlib.Path("/tmp/r4_vstack.json").write_text(
        json.dumps({"native": n, "ours": o}, indent=1))
    if n.get("error") or o.get("error"):
        print("native", n.get("error"), "ours", o.get("error"))
        return
    print("native label %r   ours label %r" % (n["label"], o["label"]))
    print("item height native %s ours %s" % (n["itemH"], o["itemH"]))
    print()
    print("%-14s %-24s %-24s %s" % ("edge", "native top..bottom (h)",
                                    "ours top..bottom (h)", "delta top"))
    for k in ("avatar", "avatarClip", "ring", "nameBox", "run"):
        a, b = n.get(k), o.get(k)
        if not a or not b:
            print("%-14s %-24s %-24s" % (k, a, b))
            continue
        print("%-14s %-24s %-24s %s"
              % (k, "%s .. %s (%s)" % (a["top"], a["bottom"], a["h"]),
                 "%s .. %s (%s)" % (b["top"], b["bottom"], b["h"]),
                 round(b["top"] - a["top"], 2)))
    print()
    print("native item style", n["itemStyle"])
    print("ours   item style", o["itemStyle"])
    print("native clip style", n["clipStyle"])
    print("ours   clip style", o["clipStyle"])
    print("native name style", n["nameStyle"])
    print("ours   name style", o["nameStyle"])
    print()
    print("native flex children:")
    for c in n["children"]:
        print("   ", c)
    print("ours flex children:")
    for c in o["children"]:
        print("   ", c)


main()
