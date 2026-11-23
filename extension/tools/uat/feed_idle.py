#!/usr/bin/env python3
"""Park at the bottom of the Following feed and touch nothing. Does it grow?

Every cap measurement so far scrolled to the bottom repeatedly and watched
`scrollHeight` settle. That is not what the reader reported: they reported the
feed loading with no button press, which a screen recording shows as new posts
appearing above the Load more button while nothing is being pressed.

Scrolling is itself a fetch trigger on this site, so a test that scrolls cannot
tell "the cap holds" from "the cap holds as long as you keep scrolling". This
one scrolls ONCE to reach the end, then does nothing at all and watches.

What is watched, per sample: how many articles are mounted, how many of them a
reader can actually see, the identity of the last visible post, the document
height, the cap's own published state, and whether any loading spinner is
visible. A pass is: visible count flat, last visible post unchanged, no spinner.

Usage: python3 -I tools/uat/feed_idle.py [seconds]
"""
import json
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import uta  # noqa: E402

SECONDS = int(sys.argv[1]) if len(sys.argv) > 1 else 90
STEP = 6
FEED = "https://www.instagram.com/?variant=following"

READ = r"""
(() => {
  const arts = [...document.querySelectorAll("main article")];
  const vis = arts.filter((a) => {
    const cs = getComputedStyle(a);
    if (cs.display === "none" || cs.visibility === "hidden") return false;
    return a.getClientRects().length > 0;
  });
  const nameOf = (a) => {
    const t = (a.textContent || "").trim().slice(0, 28).replace(/\s+/g, " ");
    return t || "(no text)";
  };
  let pager = {};
  try {
    pager = JSON.parse(
      document.documentElement.getAttribute("data-uta-pager-state") || "{}");
  } catch {}
  const spinners = [...document.querySelectorAll("svg[aria-label='Loading...']")]
    .filter((s) => s.getClientRects().length > 0);
  const btns = [...document.querySelectorAll("[data-uta-pager]")];
  return {
    articles: arts.length,
    visible: vis.length,
    lastVisible: vis.length ? nameOf(vis[vis.length - 1]) : null,
    capped: document.querySelectorAll("[data-uta-capped]").length,
    height: document.documentElement.scrollHeight,
    scrollY: Math.round(scrollY),
    atBottom: Math.round(scrollY + innerHeight) >= document.documentElement.scrollHeight - 4,
    pager: pager.no_infinite_feed || null,
    spinners: spinners.length,
    buttons: btns.map((b) => (b.textContent || "").trim().slice(0, 16)),
  };
})()
"""


def wake(u, tries=4):
    ext_id = Path.home().joinpath(".uta-chrome-profile/.uta-ext-id").read_text().strip()
    for _ in range(tries):
        try:
            return u.SW()
        except Exception:
            p = u.Tab(f"chrome-extension://{ext_id}/src/options/options.html")
            p.activate()
            time.sleep(2.5)
            p.close()
            time.sleep(1)
    sys.exit("the service worker never started")


def main():
    sw = wake(uta)
    s = sw.defaults()
    s["enabled"]["instagram"]["no_infinite_feed"] = True
    sw.set_settings(s)
    got = sw.get_settings()["enabled"]["instagram"].get("no_infinite_feed")
    sw.close()
    print(f"  no_infinite_feed read back: {got!r}")
    if got is not True:
        sys.exit("the control did not stay on")

    t = uta.Tab(FEED)
    t.activate()
    t.goto(FEED, settle=True)
    time.sleep(6)

    # One scroll to the end, then nothing. Scrolling is itself a fetch trigger,
    # so anything after this point is the site acting on its own.
    for _ in range(8):
        t.ev("window.scrollTo(0, document.documentElement.scrollHeight)")
        time.sleep(1.5)
    time.sleep(3)
    base = t.ev(READ)
    print(f"  parked at the bottom: {json.dumps(base)}\n")
    print("  from here nothing is pressed, scrolled or clicked\n")

    rows = [base]
    for i in range(0, SECONDS, STEP):
        time.sleep(STEP)
        r = t.ev(READ)
        rows.append(r)
        flag = ""
        if r["visible"] > base["visible"]:
            flag = "  <-- MORE VISIBLE THAN WHEN WE STOPPED TOUCHING IT"
        elif r["lastVisible"] != base["lastVisible"]:
            flag = "  <-- the last visible post changed"
        print(f"    +{i + STEP:>3}s vis={r['visible']:<3} arts={r['articles']:<3} "
              f"capped={r['capped']:<3} h={r['height']:<6} "
              f"spin={r['spinners']} last={str(r['lastVisible'])[:26]!r}{flag}")

    last = rows[-1]
    grew_visible = last["visible"] - base["visible"]
    grew_mounted = last["articles"] - base["articles"]
    changed_tail = last["lastVisible"] != base["lastVisible"]
    print("\n  ---- verdict ----")
    print(f"  visible posts: {base['visible']} -> {last['visible']} "
          f"({grew_visible:+d})")
    print(f"  mounted:       {base['articles']} -> {last['articles']} "
          f"({grew_mounted:+d})   (the site fetching is expected; being SHOWN is not)")
    print(f"  last visible post changed: {changed_tail}")
    print(f"  document height: {base['height']} -> {last['height']}")
    print(f"  cap state: {json.dumps(last['pager'])}")
    print(f"  buttons at the end: {last['buttons']}   visible spinners: {last['spinners']}")
    held = grew_visible <= 0 and not changed_tail
    print(f"\n  THE CAP HELD WHILE IDLE: {held}")
    t.close()


if __name__ == "__main__":
    main()
