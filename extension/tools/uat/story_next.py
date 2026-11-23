#!/usr/bin/env python3
"""Entered by popstate, does the viewer's Next arrow cross into the next account?

`story_route.py` established that a `history.pushState` followed by a `popstate`
event makes Instagram render its OWN story viewer client-side — 1,706 nodes,
video, progress bar, and both arrows — where an anchor navigation gives a
362-node stub. It did not auto-advance to another account in the watch window.

That leaves the question this answers: pressing Next repeatedly, does the reader
reach a DIFFERENT account, or does the viewer end at this one? The two answers
need different work, so it is measured rather than assumed.

Each press is a trusted click, re-aimed immediately before it, because the
arrow moves as the viewer re-renders.

Usage: python3 -I tools/uat/story_next.py [presses]
"""
import json
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import uta  # noqa: E402

PRESSES = int(sys.argv[1]) if len(sys.argv) > 1 else 12
FEED = "https://www.instagram.com/?variant=following"

PICK_JS = r"""
(() => {
  const row = document.querySelector("[data-uta-stories]");
  if (!row) return { error: "no injected row" };
  const links = [...row.querySelectorAll("a[href^='/stories/']")];
  if (!links.length) return { error: "no story links in the row" };
  return { href: links[0].getAttribute("href"),
           order: links.slice(0, 5).map((a) => a.getAttribute("href")) };
})()
"""

ROUTE_JS = (
    "history.pushState({}, '', %s);"
    " dispatchEvent(new PopStateEvent('popstate', { state: {} }));"
    " 'done'"
)

STATE_JS = r"""
(() => {
  const m = location.pathname.match(/^\/stories\/([^\/]+)(?:\/(\d+))?/);
  const labelled = [...document.querySelectorAll("[aria-label]")];
  const next = labelled.find((e) => /^next$/i.test(e.getAttribute("aria-label")));
  let aim = null;
  if (next) {
    const r = next.getBoundingClientRect();
    const x = Math.round(r.left + r.width / 2);
    const y = Math.round(r.top + r.height / 2);
    const at = document.elementFromPoint(x, y);
    aim = { x, y, hit: !!at && (at === next || next.contains(at) || next.contains(at.parentElement)) };
  }
  return {
    url: location.pathname,
    account: m ? m[1] : null,
    media: m && m[2] ? m[2] : null,
    videos: document.querySelectorAll("video").length,
    bars: document.querySelectorAll('div[role="progressbar"]').length,
    hasNext: !!next,
    aim,
    nodes: document.querySelectorAll("*").length,
  };
})()
"""


def main():
    t = uta.Tab(FEED)
    t.activate()
    t.goto(FEED, settle=True)
    time.sleep(6)
    pick = t.ev(PICK_JS)
    if pick.get("error"):
        sys.exit(f"  {pick['error']}")
    print(f"  our row's order: {pick['order']}")
    print(f"  entering at {pick['href']}")
    t.ev(ROUTE_JS % json.dumps(pick["href"]))
    time.sleep(5)

    # The arrows are hover-revealed: one read right after the route found them
    # once and missed them on the next run with the viewer otherwise identical
    # (videos 3, bars 1, 1,651 nodes). So the pointer is parked over the viewer
    # and the control is polled for, rather than read once and declared absent.
    def hover_and_read(seconds=20):
        last = None
        for _ in range(seconds):
            last = t.ev(STATE_JS)
            if last["hasNext"]:
                return last
            try:
                t.t.call("Input.dispatchMouseEvent",
                         {"type": "mouseMoved", "x": 640, "y": 400, "buttons": 0})
            except Exception:
                pass
            time.sleep(1.0)
        return last

    s = hover_and_read()
    print(f"  booted: videos={s['videos']} bars={s['bars']} next={s['hasNext']} "
          f"nodes={s['nodes']}")
    if not s["hasNext"]:
        sys.exit("  no Next control after 20s of hovering — nothing to press")

    seen = [s["account"]]
    for i in range(PRESSES):
        s = hover_and_read(6)
        if not s["hasNext"] or not s["aim"]:
            print(f"    press {i + 1}: the Next control is gone "
                  f"(url={s['url']}) — the viewer ended here")
            break
        if not s["aim"]["hit"]:
            print(f"    press {i + 1}: the point is not on the arrow — "
                  f"re-aiming once")
            time.sleep(1.0)
            s = t.ev(STATE_JS)
            if not s["aim"] or not s["aim"]["hit"]:
                print("    still not on it; refusing to click blind")
                break
        t.click_at(s["aim"]["x"], s["aim"]["y"])   # trusted
        time.sleep(2.5)
        after = t.ev(STATE_JS)
        moved = after["url"] != s["url"]
        crossed = after["account"] != s["account"]
        seen.append(after["account"])
        print(f"    press {i + 1}: {s['account']}"
              f"{'/' + s['media'] if s['media'] else ''} -> "
              f"{after['account']}{'/' + after['media'] if after['media'] else ''}"
              f"   moved={moved} crossed_account={crossed}")
        if after["account"] is None:
            print("    the viewer left the stories route — it closed")
            break

    distinct = [a for i, a in enumerate(seen) if a and (i == 0 or a != seen[i - 1])]
    accounts = [a for a in dict.fromkeys(x for x in seen if x)]
    print(f"\n  accounts reached, in order: {distinct}")
    print(f"  distinct accounts: {len(accounts)}")
    print(f"  NEXT CROSSES ACCOUNTS: {len(accounts) > 1}")
    t.close()


if __name__ == "__main__":
    main()
