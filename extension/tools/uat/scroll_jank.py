#!/usr/bin/env python3
"""Reproduce "the scroll is bugging out" on Instagram's Following feed, with numbers.

A screen recording shows the scrollbar thumb jumping and the posts on screen
changing between frames. Stills cannot say whether the page moved under the
reader or the reader moved; this does.

What is sampled, every 200ms: the scroll offset, the document height, and the
post nearest the middle of the viewport. Between samples NOTHING is scrolled, so
any change is the page moving on its own. Three things are counted as jank:

  DRIFT    the offset changed while nothing was scrolling
  SHRINK   the document got shorter, which makes the browser clamp the offset
  SWAP     the post in the middle of the viewport changed while nothing scrolled

Run with `on` or `off` for no_infinite_feed. The `off` arm is the control: if
Instagram does this by itself, the arms look the same and the cap is not the
cause.

A real wheel event is used, not `scrollTo`, because scroll anchoring behaves
differently for a programmatic jump than for a wheel.

Usage: python3 -I tools/uat/scroll_jank.py [on|off] [steps]
"""
import json
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import uta  # noqa: E402

ARM = (sys.argv[1] if len(sys.argv) > 1 else "on").lower()
STEPS = int(sys.argv[2]) if len(sys.argv) > 2 else 14
#: Which reflow strategy the cap is asked to use: off, anchor or reserve.
STEADY = sys.argv[3] if len(sys.argv) > 3 else "off"
if ARM not in ("on", "off"):
    sys.exit("usage: scroll_jank.py [on|off] [steps]")

FEED = "https://www.instagram.com/?variant=following"
WHEEL = 420          # about one trackpad flick
SETTLE_SAMPLES = 6   # 1.2s of watching after each scroll
SAMPLE_MS = 200

READ = r"""
(() => {
  const mid = innerHeight / 2;
  const arts = [...document.querySelectorAll("main article")];
  const shown = arts.filter((a) => {
    const cs = getComputedStyle(a);
    return cs.display !== "none" && cs.visibility !== "hidden"
      && a.getClientRects().length > 0;
  });
  // The post the reader is looking at: the visible one crossing the middle.
  let centre = null;
  for (const a of shown) {
    const r = a.getBoundingClientRect();
    if (r.top <= mid && r.bottom >= mid) { centre = a; break; }
  }
  const idOf = (a) => {
    if (!a) return null;
    const link = a.querySelector("a[href*='/p/'], a[href*='/reel/']");
    if (link) return link.getAttribute("href").replace(/\?.*$/, "");
    return (a.textContent || "").trim().slice(0, 24).replace(/\s+/g, " ");
  };
  return {
    y: Math.round(scrollY),
    h: document.documentElement.scrollHeight,
    vis: shown.length,
    arts: arts.length,
    centre: idOf(centre),
    capped: document.querySelectorAll("[data-uta-capped]").length,
    relaxed: document.querySelectorAll("[data-uta-relaxed]").length,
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


def wheel(tab, dy):
    tab.t.call("Input.dispatchMouseEvent", {
        "type": "mouseWheel", "x": 600, "y": 400,
        "deltaX": 0, "deltaY": dy, "pointerType": "mouse",
    })


def main():
    sw = wake(uta)
    s = sw.defaults()
    if ARM == "on":
        s["enabled"]["instagram"]["no_infinite_feed"] = True
    s["display"]["capSteady"] = STEADY
    sw.set_settings(s)
    got = sw.get_settings()["enabled"]["instagram"].get("no_infinite_feed")
    sw.close()
    back = sw_display = None
    print(f"  no_infinite_feed: {got!r} (arm {ARM}, capSteady {STEADY})")
    if (ARM == "on") != (got is True):
        sys.exit("the control is not in the state this arm needs")

    t = uta.Tab(FEED)
    t.activate()
    t.goto(FEED, settle=True)
    # Poll for the feed rather than guessing a duration: a fixed 7s settle
    # caught a load that had rendered nothing yet and the run refused, which
    # looked like a logged-out profile and was not one.
    for _ in range(30):
        time.sleep(1)
        if t.ev("document.querySelectorAll('main article').length") > 0:
            break

    # A run with no feed proves nothing, and silence reads as a pass: this
    # script first reported "0 jank events" against Instagram's LOGIN page,
    # which has 524 nodes and no articles. Refuse rather than report.
    boot = t.ev(READ)
    signedOut = t.ev(
        "(() => /log in|log into instagram/i.test("
        "(document.body.innerText || '').slice(0, 400)))()"
    )
    if signedOut or not boot["arts"]:
        t.close()
        sys.exit(
            f"  the feed did not render: articles={boot['arts']} "
            f"height={boot['h']} signed_out={bool(signedOut)}\n"
            "  this measures nothing -- sign the profile in and re-run"
        )
    print(f"  feed rendered: {boot['arts']} articles\n")

    drift = shrink = swap = 0
    worst_back = 0
    worst_shrink = 0
    start = t.ev(READ)
    print(f"  start: {json.dumps(start)}\n")

    for step in range(STEPS):
        wheel(t, WHEEL)
        time.sleep(0.35)
        after_scroll = t.ev(READ)
        base = after_scroll
        events = []
        for _ in range(SETTLE_SAMPLES):
            time.sleep(SAMPLE_MS / 1000)
            now = t.ev(READ)
            if now["y"] != base["y"]:
                drift += 1
                back = base["y"] - now["y"]
                worst_back = max(worst_back, back)
                events.append(f"DRIFT {base['y']}->{now['y']} ({-back:+d}px)")
            if now["h"] < base["h"]:
                shrink += 1
                worst_shrink = max(worst_shrink, base["h"] - now["h"])
                events.append(f"SHRINK {base['h']}->{now['h']}")
            if now["centre"] != base["centre"]:
                swap += 1
                events.append(f"SWAP {str(base['centre'])[:20]} -> "
                              f"{str(now['centre'])[:20]}")
            base = now
        print(f"    step {step + 1:>2}: y={after_scroll['y']:<6} "
              f"h={after_scroll['h']:<6} vis={after_scroll['vis']:<3} "
              f"arts={after_scroll['arts']:<3} capped={after_scroll['capped']:<3} "
              f"relaxed={after_scroll['relaxed']}")
        for e in events:
            print(f"              {e}")

    end = t.ev(READ)
    print("\n  ---- verdict ----")
    print(f"  arm: no_infinite_feed {ARM}")
    print(f"  DRIFT  (offset moved with nothing scrolling): {drift}"
          f"   worst backwards jump {worst_back}px")
    print(f"  SHRINK (document got shorter):                {shrink}"
          f"   worst {worst_shrink}px")
    print(f"  SWAP   (post under the middle changed):       {swap}")
    print(f"  end: {json.dumps(end)}")
    print(f"\n[{ARM}] jank events: {drift + shrink + swap}")
    t.close()


if __name__ == "__main__":
    main()
