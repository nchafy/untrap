#!/usr/bin/env python3
"""Which route to /stories/<user>/ boots Instagram's OWN viewer, and chains?

Measured: a plain anchor navigation gives a 362-node stub with no video, no
progress bar and no arrows, where a native tray click gives 2,166 nodes and
chains to the next account on its own. So the question is not "does Instagram
chain" — it does — but which way of asking makes its router render the route
instead of the browser fetching a cold document.

Each route is tried from a warm Following feed, and judged by the same two
things: did the viewer boot (video + progress bar + a Next control), and did the
account change on its own inside the watch window.

Usage: python3 -I tools/uat/story_route.py [route]
       routes: pushstate, popstate, link-event, all
"""
import json
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import uta  # noqa: E402

WHICH = (sys.argv[1] if len(sys.argv) > 1 else "all").lower()
FEED = "https://www.instagram.com/?variant=following"
WATCH = 24
STEP = 3

VIEW_JS = r"""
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

#: The account our row would send the reader to.
PICK_JS = r"""
(() => {
  const row = document.querySelector("[data-uta-stories]");
  if (!row) return { error: "no injected row" };
  const a = row.querySelector("a[href^='/stories/']");
  if (!a) return { error: "no story link in the row" };
  return { href: a.getAttribute("href") };
})()
"""

ROUTES = {
    # A bare pushState: the url changes and nothing is told about it.
    "pushstate": "history.pushState({}, '', %s); 'done'",
    # pushState plus the event most SPA routers actually listen to.
    "popstate": ("history.pushState({}, '', %s);"
                 " dispatchEvent(new PopStateEvent('popstate', { state: {} }));"
                 " 'done'"),
    # A real anchor click, dispatched as a bubbling event the page's own
    # delegated click handler can intercept, rather than a browser navigation.
    "link-event": r"""
      (() => {
        const a = document.createElement("a");
        a.href = %s;
        document.body.appendChild(a);
        const ev = new MouseEvent("click", { bubbles: true, cancelable: true,
                                             view: window, button: 0 });
        a.dispatchEvent(ev);
        a.remove();
        return ev.defaultPrevented ? "intercepted" : "not intercepted";
      })()
    """,
}


def judge(tab, name):
    booted = None
    seen = []
    for i in range(0, WATCH, STEP):
        v = tab.ev(VIEW_JS)
        seen.append(v["account"])
        if booted is None and v["videos"] and v["bars"] and v["arrows"]:
            booted = i
        print(f"    +{i:>2}s url={v['url']:<40} videos={v['videos']} "
              f"bars={v['bars']} arrows={v['arrows']} nodes={v['nodes']}")
        time.sleep(STEP)
    distinct = [a for i, a in enumerate(seen) if a and (i == 0 or a != seen[i - 1])]
    chained = len(set(x for x in distinct if x)) > 1
    print(f"    viewer booted: {booted is not None}"
          f"{'' if booted is None else f' (by +{booted}s)'}   chained: {chained}")
    print(f"    accounts: {distinct}")
    return {"route": name, "booted": booted is not None, "chained": chained,
            "accounts": distinct}


def main():
    out = []
    for name, js in ROUTES.items():
        if WHICH not in ("all", name):
            continue
        print(f"\n== {name}")
        t = uta.Tab(FEED)
        t.activate()
        t.goto(FEED, settle=True)
        time.sleep(6)
        pick = t.ev(PICK_JS)
        if pick.get("error"):
            print(f"  {pick['error']}")
            t.close()
            continue
        href = pick["href"]
        print(f"  routing to {href}")
        res = t.ev(js % json.dumps(href))
        print(f"  dispatch said: {res!r}")
        time.sleep(4)
        out.append(judge(t, name))
        t.close()

    print("\n  ---- summary ----")
    for r in out:
        print(f"  {r['route']:<12} booted={r['booted']!s:<6} chained={r['chained']}")
    good = [r for r in out if r["booted"] and r["chained"]]
    print(f"\n  a route that boots Instagram's own viewer AND chains: "
          f"{good[0]['route'] if good else 'NONE of those tried'}")


if __name__ == "__main__":
    main()
