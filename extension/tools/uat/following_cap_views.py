#!/usr/bin/env python3
"""Does `/?variant=following` get its own page one, or inherit `/`'s?

`ranked` cannot answer this: the two feeds share most permalinks, so a shared
rank table and a fresh one both show a number that drifts upward. `pages` can.
It is the reader's own Load-more progress, it is published in
`data-uta-pager-state`, and it has exactly one correct value per view:

    fixed   press Load more on `/`, switch feeds -> Following starts at pages 1
    broken  the same sequence                    -> Following inherits `/`'s pages

A view that inherits 3 shows the reader thirty posts it should have made them
ask for, which is the reported bug in its most direct form.

    python3 -I tools/uat/following_cap_views.py fixed
    python3 -I tools/uat/following_cap_views.py broken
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
    sys.exit("usage: following_cap_views.py [fixed|broken]")

PACK = EXT / "rules/instagram.json"
PRESSES = 1  # one press is enough: pages 2 vs 1 discriminates


def build_rules():
    subprocess.run(["bash", "tools/build-rules.sh"], cwd=EXT,
                   capture_output=True, text=True, check=True)


def set_mode(mode):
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
    log = open(HERE / "following_cap_views.launch.log", "w")
    subprocess.Popen([sys.executable, "-I", "tools/launch-with-extension.py"],
                     cwd=EXT, stdout=log, stderr=subprocess.STDOUT,
                     start_new_session=True)
    started = time.time()
    for _ in range(90):
        time.sleep(1)
        try:
            import uta
            t = uta.Tab("about:blank")
            t.close()
            return started
        except Exception:
            continue
    sys.exit("the browser never came up")


def prove_build_live(started):
    watched = ["src/content/apply.js", "src/shared/engine.js",
               "rules/instagram.json", "rules/bundle.js"]
    late = [f for f in watched if os.path.getmtime(EXT / f) > started]
    if late:
        sys.exit(f"STALE BUILD: edited after the launcher started: {late}")
    print(f"  build predates the launcher ({time.ctime(started)}): OK")


def wake_worker(uta, tries=4):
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


STATE = r"""
(() => {
  let p = {};
  try {
    p = JSON.parse(document.documentElement.getAttribute('data-uta-pager-state') || '{}');
  } catch {}
  const f = p.no_infinite_feed || null;
  const arts = [...document.querySelectorAll('main article')];
  return {
    url: location.pathname + location.search,
    pages: f && f.pages, limit: f && f.limit, ranked: f && f.ranked,
    visible: f && f.visible, unkeyed: f && f.unkeyed, given: f && f.given,
    articles: arts.length,
    capped: document.querySelectorAll('[data-uta-capped]').length,
    scrollHeight: document.documentElement.scrollHeight,
  };
})()
"""

AIM = r"""
(() => {
  const b = document.querySelector('[data-uta-pager]');
  if (!b) return null;
  const r = b.getBoundingClientRect();
  const x = Math.round(r.left + r.width / 2);
  const y = Math.round(r.top + r.height / 2);
  const at = document.elementFromPoint(x, y);
  return { x, y, text: (b.textContent || '').trim().slice(0, 24),
           hit: !!at && (at === b || b.contains(at)) };
})()
"""

SCROLL_TO_BUTTON = r"""
(() => {
  const b = document.querySelector('[data-uta-pager]');
  if (!b) return false;
  b.scrollIntoView({ block: 'center', behavior: 'instant' });
  return true;
})()
"""


def press(t, tab_state):
    """Press Load more once, and say whether `pages` moved.

    The button MOVES between reading its rect and clicking it: measured at
    2,756px in under a second while scrollY did not change, because Instagram
    injects posts ABOVE it (tools/uat/press_probe.py). So the aim is hit-tested
    with elementFromPoint and the click follows with no sleep in between; a
    pause there is what made four straight presses miss and read as a broken
    button.
    """
    before = t.ev(tab_state)
    want = (before["pages"] or 1) + 1
    for _ in range(6):
        if not t.ev(SCROLL_TO_BUTTON):
            time.sleep(1.0)
            continue
        time.sleep(0.4)
        aim = t.ev(AIM)
        if not aim or not aim["hit"]:
            continue
        t.click_at(aim["x"], aim["y"])   # trusted, immediately after the aim
        time.sleep(6.0)
        after = t.ev(tab_state)
        if (after["pages"] or 1) >= want:
            return after, True
    return t.ev(tab_state), False


def main():
    original = set_mode(MODE)
    try:
        started = relaunch()
        import uta
        prove_build_live(started)

        sw = wake_worker(uta)
        s = sw.defaults()
        s["enabled"]["instagram"]["no_infinite_feed"] = True
        sw.set_settings(s)
        assert sw.get_settings()["enabled"]["instagram"]["no_infinite_feed"] is True
        sw.close()
        print("  no_infinite_feed on, everything else default")

        # The press is retried across fresh loads: the button is a moving
        # target while the site injects posts above it, and a press that does
        # not raise `pages` must not be reported as anything.
        t = None
        st = None
        pressed = False
        for load in range(5):
            if t:
                t.close()
                t = None
            t = uta.Tab("https://www.instagram.com/")
            t.activate()
            t.goto("https://www.instagram.com/", settle=True)
            time.sleep(5)
            st = t.ev(STATE)
            if not st["articles"]:
                sys.exit("no articles on `/` — logged out or not rendered")
            st, pressed = press(t, STATE)
            print(f"  [1] `/` load {load + 1}: pages={st['pages']} "
                  f"limit={st['limit']} given={st['given']} pressed={pressed}")
            if pressed:
                break
        if not pressed:
            sys.exit("could not raise pages on `/` — the measurement cannot "
                     "discriminate, so it proves nothing")

        pages_other = st["pages"]
        if pages_other < 2:
            sys.exit("pages never rose above 1; a fresh view is indistinguishable")

        # Switch feeds with no document load: same pathname, query only.
        t.ev("history.pushState({}, '', '/?variant=following')")
        time.sleep(4.0)
        t.ev("window.scrollTo(0, 0)")
        time.sleep(3.0)
        after = t.ev(STATE)
        print(f"  [2] switched in-page      pages={after['pages']} {json.dumps(after)}")
        t.close()

        print("\n  ---- verdict ----")
        print(f"  `/` ended at pages={pages_other}")
        print(f"  `/?variant=following` starts at pages={after['pages']}")
        fresh = after["url"].endswith("variant=following") and after["pages"] == 1
        print(f"  OWN PAGE ONE: {fresh}")
        return fresh
    finally:
        PACK.write_text(original, encoding="utf-8")
        build_rules()


if __name__ == "__main__":
    print(f"[{MODE}] own page one = {main()}")
