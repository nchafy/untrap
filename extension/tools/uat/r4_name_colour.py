"""Round 4: the name's colour, per state, in both trays.

The 3x strip shots showed Instagram rendering a SEEN account's username in grey
and an UNSEEN one in black, while ours draws every name in the one ink. The
spec gave a single name colour (rgb(12,16,20)), which is the unseen one, so the
difference could not be caught by building to the spec -- and the first
side-by-side pass missed it because its "seen" selector matched "not seen".

Usage: python3 -I tools/uat/r4_name_colour.py   (from extension/)
"""

import json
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
  const state = (e) => {
    const l = e.getAttribute("aria-label") || "";
    return l.endsWith(", not seen") ? "unseen"
         : l.endsWith(", seen") ? "seen" : "unknown";
  };
  const out = {};
  for (const e of items) {
    const n = nameOf(e);
    if (!n) continue;
    const s = getComputedStyle(n);
    const key = state(e);
    (out[key] = out[key] || []).push({
      text: n.textContent, color: s.color, fontWeight: s.fontWeight,
      opacity: s.opacity, fontSize: s.fontSize });
  }
  const summary = {};
  for (const k of Object.keys(out))
    summary[k] = {
      n: out[k].length,
      colors: [...new Set(out[k].map((r) => r.color))],
      weights: [...new Set(out[k].map((r) => r.fontWeight))],
      opacities: [...new Set(out[k].map((r) => r.opacity))],
      example: out[k][0].text,
    };
  return summary;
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


n = measure("https://www.instagram.com/",
            ["div[aria-label^='Story by ']", "div,span"], 14)
o = measure("https://www.instagram.com/?variant=following",
            ["[data-uta-story]", "[data-uta-story-name]"], 16)
for k, g in (("native", n), ("ours", o)):
    print("==", k)
    print(json.dumps(g, indent=1))
print()
for st in ("unseen", "seen"):
    a = (n.get(st) or {}).get("colors")
    b = (o.get(st) or {}).get("colors")
    print("%-7s name colour  native=%s  ours=%s  %s"
          % (st, a, b, "SAME" if a == b else "DIFF"))
