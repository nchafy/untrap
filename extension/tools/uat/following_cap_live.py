#!/usr/bin/env python3
"""Does the Following feed stay capped after the reader has scrolled the other feed?

The reported bug: posts kept arriving on `/?variant=following` with the Load
more button never pressed.

The mechanism this measures: `/` and `/?variant=following` are different feeds
on the SAME pathname. Keyed by pathname alone, the Following feed was ranked
against ranks already spent on the algorithmic feed, every one of its posts
landed above the limit, the cap stood down, and `apply.js` released the marks on
everything it had capped.

So the sequence matters. Loading Following directly does NOT reproduce it; you
have to spend ranks on `/` first, in the same document, then switch.

Run with `fixed` or `broken`. `broken` removes `viewParams` from the pack, which
is the one-line reversion that restores the old behaviour — the negative
control, without which a green result here proves nothing.

    python3 -I tools/uat/following_cap_live.py fixed
    python3 -I tools/uat/following_cap_live.py broken
"""
import json
import os
import subprocess
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
EXT = HERE.parent.parent
sys.path.insert(0, str(HERE))

MODE = (sys.argv[1] if len(sys.argv) > 1 else "fixed").lower()
if MODE not in ("fixed", "broken"):
    sys.exit("usage: following_cap_live.py [fixed|broken]")

PACK = EXT / "rules/instagram.json"
SCROLLS = 6


def build_rules():
    subprocess.run(["bash", "tools/build-rules.sh"], cwd=EXT,
                   capture_output=True, text=True, check=True)


def set_mode(mode):
    """Return the pack text as found, after writing the mode's version."""
    original = PACK.read_text(encoding="utf-8")
    if mode == "broken":
        marker = '  "viewParams": ["variant"],\n'
        if original.count(marker) != 1:
            sys.exit(f"viewParams marker matched {original.count(marker)} times")
        PACK.write_text(original.replace(marker, "", 1), encoding="utf-8")
    build_rules()
    return original


def relaunch():
    subprocess.run(["pkill", "-f", "launch-with-extension"], capture_output=True)
    time.sleep(2)
    log = open(HERE / "following_cap_live.launch.log", "w")
    subprocess.Popen([sys.executable, "-I", "tools/launch-with-extension.py"],
                     cwd=EXT, stdout=log, stderr=subprocess.STDOUT,
                     start_new_session=True)
    started = time.time()
    for _ in range(90):
        time.sleep(1)
        try:
            import uta  # noqa: F401
            t = uta.Tab("about:blank")
            t.close()
            return started
        except Exception:
            continue
    sys.exit("the browser never came up")


def prove_build_live(started):
    """A stale browser is the worst outcome available: it reports clean."""
    watched = ["src/content/apply.js", "src/shared/engine.js",
               "rules/instagram.json", "rules/bundle.js"]
    late = [(f, time.ctime(os.path.getmtime(EXT / f)))
            for f in watched if os.path.getmtime(EXT / f) > started]
    print(f"  launcher started {time.ctime(started)}")
    for f in watched:
        print(f"    {f}  mtime {time.ctime(os.path.getmtime(EXT / f))}")
    if late:
        sys.exit(f"STALE BUILD: edited after the launcher started: {late}")
    print("  build on disk predates the launcher: OK")


def wake_worker(uta, tries=4):
    """An MV3 worker idles out. Opening the options page starts it again."""
    ext_id = Path.home().joinpath(".uta-chrome-profile/.uta-ext-id").read_text().strip()
    last = None
    for _ in range(tries):
        try:
            return uta.SW()
        except Exception as err:
            last = err
            page = uta.Tab(f"chrome-extension://{ext_id}/src/options/options.html")
            page.activate()
            time.sleep(2.5)
            page.close()
            time.sleep(1)
    raise SystemExit(f"the service worker never started: {last}")


READ = r"""
(() => {
  const arts = [...document.querySelectorAll('main article')];
  const vis = arts.filter((a) => a.getClientRects().length > 0);
  let pager = {};
  try {
    pager = JSON.parse(document.documentElement.getAttribute('data-uta-pager-state') || '{}');
  } catch {}
  const btn = [...document.querySelectorAll('[data-uta-pager]')];
  const spinners = [...document.querySelectorAll('svg[aria-label="Loading..."]')]
    .filter((s) => s.getClientRects().length > 0);
  return {
    url: location.pathname + location.search,
    articles: arts.length,
    visible: vis.length,
    capped: document.querySelectorAll('[data-uta-capped]').length,
    scrollHeight: document.documentElement.scrollHeight,
    pager: pager.no_infinite_feed || null,
    buttons: btn.map((b) => (b.textContent || '').trim().slice(0, 20)),
    spinners: spinners.length,
  };
})()
"""


def main():
    original = set_mode(MODE)
    try:
        started = relaunch()
        import uta
        prove_build_live(started)

        sw = wake_worker(uta)
        settings = sw.defaults()
        settings["enabled"]["instagram"]["no_infinite_feed"] = True
        sw.set_settings(settings)
        back = sw.get_settings()
        on = back["enabled"]["instagram"].get("no_infinite_feed")
        print(f"  no_infinite_feed read back: {on}")
        if on is not True:
            sys.exit("the control did not stay on")
        sw.close()

        t = uta.Tab("https://www.instagram.com/")
        t.activate()
        t.goto("https://www.instagram.com/", settle=True)
        time.sleep(4)
        first = t.ev(READ)
        print(f"\n  [1] algorithmic feed as loaded: {json.dumps(first)}")
        if first["articles"] == 0:
            sys.exit("no articles on `/` — logged out or not rendered")

        # Spend ranks on the OTHER feed. This is the half that makes the bug.
        for i in range(SCROLLS):
            t.ev("window.scrollTo(0, document.documentElement.scrollHeight)")
            time.sleep(1.6)
        spent = t.ev(READ)
        print(f"  [2] after {SCROLLS} scrolls on `/`:        {json.dumps(spent)}")
        ranked_other = (spent.get("pager") or {}).get("ranked")

        # Switch feeds WITHOUT a document load: same pathname, query only.
        t.ev("history.pushState({}, '', '/?variant=following')")
        time.sleep(3.5)
        t.ev("window.scrollTo(0, 0)")
        time.sleep(2.5)
        arrived = t.ev(READ)
        print(f"  [3] switched to Following in-page:   {json.dumps(arrived)}")

        heights = []
        for i in range(SCROLLS):
            t.ev("window.scrollTo(0, document.documentElement.scrollHeight)")
            time.sleep(2.0)
            r = t.ev(READ)
            heights.append(r["scrollHeight"])
            print(f"      scroll {i + 1}: visible={r['visible']:<3} "
                  f"articles={r['articles']:<3} capped={r['capped']:<3} "
                  f"h={r['scrollHeight']:<6} spinners={r['spinners']} "
                  f"pager={json.dumps(r['pager'])}")
        end = t.ev(READ)
        t.close()

        pager = end.get("pager") or {}
        limit = pager.get("limit")
        visible = end["visible"]
        grew = heights[-1] > heights[len(heights) // 2]
        print("\n  ---- verdict ----")
        print(f"  ranks spent on the other feed: {ranked_other}")
        print(f"  limit {limit}   visible at the end {visible}   "
              f"capped {end['capped']}")
        print(f"  heights: {heights}  still growing: {grew}")
        print(f"  buttons: {end['buttons']}   visible spinners: {end['spinners']}")
        bounded = (
            limit is not None and visible <= limit and end["capped"] > 0 and not grew
        )
        print(f"  BOUNDED: {bounded}")
        return bounded
    finally:
        PACK.write_text(original, encoding="utf-8")
        build_rules()


if __name__ == "__main__":
    ok = main()
    print(f"\n[{MODE}] bounded={ok}")
