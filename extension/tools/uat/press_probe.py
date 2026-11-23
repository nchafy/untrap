#!/usr/bin/env python3
"""Why does a click at the Load more button's centre not press it?

`pages.set` is the first statement in the click handler (apply.js:854), so a
click that lands always raises `pages`. A run where `pages` does not move is a
click that missed, not a button that failed — this names which.

    python3 -I tools/uat/press_probe.py
"""
import json
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import uta  # noqa: E402

STATE = r"""
(() => {
  let p = {};
  try { p = JSON.parse(document.documentElement.getAttribute('data-uta-pager-state') || '{}'); } catch {}
  const f = p.no_infinite_feed || null;
  return { pages: f && f.pages, given: f && f.given,
           articles: document.querySelectorAll('main article').length };
})()
"""

# Read the rect AFTER the scroll has settled, and say what the browser thinks
# is at that point. A smooth scroll still animating, or posts loading in above
# the button, moves it between the rect and the click.
AIM = r"""
(() => {
  const b = document.querySelector('[data-uta-pager]');
  if (!b) return { error: 'no button' };
  const r = b.getBoundingClientRect();
  const x = Math.round(r.left + r.width / 2);
  const y = Math.round(r.top + r.height / 2);
  const at = document.elementFromPoint(x, y);
  return {
    x, y,
    rect: { top: Math.round(r.top), height: Math.round(r.height) },
    inViewport: r.top >= 0 && r.bottom <= innerHeight,
    hit: !!at && (at === b || b.contains(at)),
    hitTag: at ? at.tagName + (at.getAttribute('data-uta-pager') ? '[pager]' : '') : null,
    scrollY: Math.round(scrollY),
  };
})()
"""

t = uta.Tab("https://www.instagram.com/")
t.activate()
t.goto("https://www.instagram.com/", settle=True)
time.sleep(5)
print("  state:", json.dumps(t.ev(STATE)))

# Scroll it into view, then let layout settle before reading the rect at all.
print("  scrolling the button into view")
t.ev("""(() => {
  const b = document.querySelector('[data-uta-pager]');
  if (b) b.scrollIntoView({ block: 'center', behavior: 'instant' });
})()""")

for wait in (0.3, 1.0, 2.0, 3.0):
    time.sleep(wait)
    print(f"  +{wait}s aim: {json.dumps(t.ev(AIM))}")

aim = t.ev(AIM)
if aim.get("error") or not aim.get("hit"):
    print(f"  the point is not on the button: {json.dumps(aim)}")
else:
    before = t.ev(STATE)
    t.click_at(aim["x"], aim["y"])
    time.sleep(3)
    after = t.ev(STATE)
    print(f"\n  clicked ({aim['x']},{aim['y']}) on {aim['hitTag']}")
    print(f"  pages {before['pages']} -> {after['pages']}  "
          f"RAISED={after['pages'] > before['pages']}")
t.close()
