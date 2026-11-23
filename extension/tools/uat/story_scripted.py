#!/usr/bin/env python3
"""Does a SCRIPTED click on Instagram's own tray chain, or only a trusted one?

Established so far:
  - A native tray click boots the viewer with the whole tray in context and
    advances account to account on its own (story_chain.py: artemer ->
    prattfinearts, with Next and Previous controls).
  - A url navigation gives a 362-node stub; a pushState + popstate boots the
    viewer but with ONE account in context, and no Next control appears even
    after 20s of hovering, because there is nothing to go next to.

So chaining is not a property of the viewer, it is a property of how it was
entered. If a scripted click on the native tray enters it the same way, then the
row needs no viewer of its own and no private doc_id: it can hop through the
feed that has the tray. If only a trusted click does, that route is closed too.

A content script cannot forge a trusted event, so this is the question that
decides between the hop and building a viewer.

Usage: python3 -I tools/uat/story_scripted.py [username]
"""
import json
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import uta  # noqa: E402

WANT = sys.argv[1] if len(sys.argv) > 1 else None
HOME = "https://www.instagram.com/"
WATCH = 30
STEP = 3

STATE_JS = r"""
(() => {
  const m = location.pathname.match(/^\/stories\/([^\/]+)/);
  const labelled = [...document.querySelectorAll("[aria-label]")]
    .map((e) => e.getAttribute("aria-label")).filter(Boolean);
  return {
    url: location.pathname,
    account: m ? m[1] : null,
    videos: document.querySelectorAll("video").length,
    bars: document.querySelectorAll('div[role="progressbar"]').length,
    arrows: labelled.filter((l) => /^(next|previous)$/i.test(l)),
    nodes: document.querySelectorAll("*").length,
  };
})()
"""

#: Dispatch the same event sequence a real pointer produces, on the element the
#: tray puts the handler on. React listens for bubbling synthetic events at the
#: document root, so an untrusted click often reaches the same handler; what it
#: cannot do is satisfy anything gated on `isTrusted`.
SCRIPTED_JS = r"""
((want) => {
  const items = [...document.querySelectorAll(
    "div[data-pagelet='story_tray'] div[aria-label^='Story by ']")];
  if (!items.length) return { error: "no native story items" };
  const pick = want
    ? items.find((e) => (e.getAttribute("aria-label") || "").includes(want))
    : items.find((e) => (e.getAttribute("aria-label") || "").endsWith(", not seen"))
      || items[0];
  if (!pick) return { error: "no item matched", labels: items.map((e) => e.getAttribute("aria-label")) };
  pick.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
  const target = pick.querySelector("img") || pick;
  const r = target.getBoundingClientRect();
  const x = r.left + r.width / 2;
  const y = r.top + r.height / 2;
  const opts = { bubbles: true, cancelable: true, view: window, button: 0,
                 clientX: x, clientY: y };
  const fire = (type, C) => target.dispatchEvent(new C(type, opts));
  fire("pointerdown", PointerEvent);
  fire("mousedown", MouseEvent);
  fire("pointerup", PointerEvent);
  fire("mouseup", MouseEvent);
  const ev = new MouseEvent("click", opts);
  target.dispatchEvent(ev);
  return { label: pick.getAttribute("aria-label"),
           tag: target.tagName,
           defaultPrevented: ev.defaultPrevented };
})(%s)
"""


def watch(t, note):
    seen = []
    print(f"  watching {WATCH}s ({note})")
    for i in range(0, WATCH, STEP):
        s = t.ev(STATE_JS)
        seen.append(s["account"])
        print(f"    +{i:>2}s url={s['url']:<42} videos={s['videos']} "
              f"bars={s['bars']} arrows={s['arrows']} nodes={s['nodes']}")
        time.sleep(STEP)
    order = [a for i, a in enumerate(seen) if a and (i == 0 or a != seen[i - 1])]
    accounts = list(dict.fromkeys(x for x in seen if x))
    print(f"\n  accounts in order: {order}")
    print(f"  BOOTED a viewer: {any(x for x in seen if x)}")
    print(f"  CHAINED across accounts: {len(accounts) > 1}")
    return accounts


def main():
    t = uta.Tab(HOME)
    t.activate()
    t.goto(HOME, settle=True)
    time.sleep(6)
    before = t.ev(STATE_JS)
    print(f"  on the feed: url={before['url']} nodes={before['nodes']}")
    res = t.ev(SCRIPTED_JS % json.dumps(WANT))
    if res.get("error"):
        print(f"  {res['error']}")
        t.close()
        return
    print(f"  scripted click on {res['label']!r} (target {res['tag']}), "
          f"defaultPrevented={res['defaultPrevented']}")
    time.sleep(5)
    after = t.ev(STATE_JS)
    if after["account"] is None:
        print(f"  the url did not move to a story: {after['url']} "
              f"— a scripted click did not open the viewer")
        t.close()
        return
    watch(t, "scripted native tray click")
    t.close()


if __name__ == "__main__":
    main()
