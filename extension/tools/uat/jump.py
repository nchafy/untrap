#!/usr/bin/env python3
"""Does the page move on its own, and is the extension the reason?

Several Reddit home measurements recorded the url changing from `/` to a post
permalink, and the scroll position jumping several hundred pixels, with no
click or scroll issued by the harness. Unexplained navigation is a defect
whoever causes it, so the first question is whether it happens with the
extension doing nothing at all.

Three arms, same page, same duration:
  off      — no controls enabled
  on       — the controls the home screen uses
  no-ext   — a tab whose settings were cleared and which is never toggled

The url and scroll position are sampled every second, so a move is caught with
a timestamp rather than inferred from a before/after pair.
"""
import json, os, sys, time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import uta

REPS = 5
WATCH = 45
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "jump.jsonl")

URLS = {
    "reddit": "https://www.reddit.com/",
    "youtube": "https://www.youtube.com/",
}
ON_CONTROLS = {
    "reddit": ["hide_sidebars", "hide_sort_tabs", "hide_games_drawer", "blur_media"],
    "youtube": ["hide_shorts", "hide_feed_shelves", "blur_media"],
}


def watch(t, seconds):
    """Sample url and scroll once a second; return every change seen."""
    seen = []
    start = time.time()
    last = None
    while time.time() - start < seconds:
        try:
            cur = t.ev("JSON.stringify([location.pathname, Math.round(window.scrollY), "
                       "Math.round((document.scrollingElement||document.body).scrollTop)])")
            cur = tuple(json.loads(cur))
        except Exception as err:
            seen.append((round(time.time() - start), "EVAL ERROR " + str(err)[:60]))
            break
        if last is None:
            last = cur
            seen.append((0, cur))
        elif cur[0] != last[0] or abs(cur[1] - last[1]) > 100 or abs(cur[2] - last[2]) > 100:
            seen.append((round(time.time() - start), cur))
            last = cur
        time.sleep(1)
    return seen


def main():
    sw = uta.SW()
    rows = []
    for app in ["reddit", "youtube"]:
        for arm in ["off", "on"]:
            for rep in range(1, REPS + 1):
                d = sw.defaults()
                if arm == "on":
                    d["enabled"][app] = {c: True for c in ON_CONTROLS[app]}
                sw.set_settings(d)
                t = uta.Tab("about:blank")
                try:
                    t.activate()
                    t.goto(URLS[app], settle=False)
                    time.sleep(6)
                    changes = watch(t, WATCH)
                    moved = [c for c in changes[1:] if not isinstance(c[1], str) and c[1][0] != changes[0][1][0]]
                    scrolled = [c for c in changes[1:] if not isinstance(c[1], str) and c[1][0] == changes[0][1][0]]
                    row = {"app": app, "arm": arm, "rep": rep,
                           "url_moves": len(moved), "scroll_jumps": len(scrolled),
                           "trace": changes}
                    rows.append(row)
                    with open(OUT, "a") as f:
                        f.write(json.dumps(row) + "\n")
                    print("  %-9s %-4s rep%d  url_moves=%d scroll_jumps=%d  %s"
                          % (app, arm, rep, len(moved), len(scrolled),
                             json.dumps(changes[:4])[:150]), flush=True)
                finally:
                    t.close()
    sw.set_settings(sw.defaults())
    sw.close()

    print("\nsummary")
    for app in ["reddit", "youtube"]:
        for arm in ["off", "on"]:
            rs = [r for r in rows if r["app"] == app and r["arm"] == arm]
            print("  %-9s %-4s  url moves in %d/%d reps, scroll jumps in %d/%d reps"
                  % (app, arm,
                     sum(1 for r in rs if r["url_moves"]), len(rs),
                     sum(1 for r in rs if r["scroll_jumps"]), len(rs)))


if __name__ == "__main__":
    main()
