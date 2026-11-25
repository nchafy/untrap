#!/usr/bin/env python3
"""How smooth is the scroll, in frames rather than in positions?

`scroll_jank.py` measures the page moving under the reader: offset drift,
document shrink, the post under the viewport changing. By that measure
`capSteady: reserve` matched a feed with no cap at all. The reader reports the
scroll is still "real jank" under all three strategies, which means the thing
they feel is not the thing that measured.

Jank in the sense a reader feels it is dropped frames. This measures that: the
page is scrolled continuously with real wheel events while an in-page observer
records every frame interval and every long task. Reported per arm:

  frames        how many frames were seen in the window
  p50 / p95     frame interval in ms; 16.7 is one frame at 60Hz
  dropped       frames longer than 32ms, i.e. at least one frame missed
  stalls        frames longer than 100ms, which read as a visible hitch
  longtasks     count and total ms of tasks over 50ms on the main thread

The control is the cap off. If the cap is making frames expensive, its arms show
more dropped frames than the control even where position was steady.

Usage: python3 -I tools/uat/frame_jank.py [on|off] [capSteady] [seconds]
"""
import json
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import uta  # noqa: E402

ARM = (sys.argv[1] if len(sys.argv) > 1 else "on").lower()
STEADY = sys.argv[2] if len(sys.argv) > 2 else "off"
SECONDS = int(sys.argv[3]) if len(sys.argv) > 3 else 12
FEED = "https://www.instagram.com/?variant=following"
WHEEL = 120          # a small notch, repeated: continuous scrolling, not jumps
WHEEL_EVERY = 0.05

INSTALL = r"""
(() => {
  const w = window;
  if (w.__utaFrames) w.__utaFrames.stop();
  const state = { gaps: [], long: [], last: performance.now(), on: true };
  const tick = (now) => {
    if (!state.on) return;
    state.gaps.push(now - state.last);
    state.last = now;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  let po = null;
  try {
    po = new PerformanceObserver((list) => {
      for (const e of list.getEntries()) state.long.push(Math.round(e.duration));
    });
    po.observe({ entryTypes: ["longtask"] });
  } catch {}
  w.__utaFrames = {
    stop() { state.on = false; if (po) po.disconnect(); },
    read() {
      const g = state.gaps.slice().sort((a, b) => a - b);
      const at = (p) => (g.length ? Math.round(g[Math.floor(g.length * p)] * 10) / 10 : null);
      return {
        frames: g.length,
        p50: at(0.5), p95: at(0.95), worst: g.length ? Math.round(g[g.length - 1]) : null,
        dropped: state.gaps.filter((x) => x > 32).length,
        stalls: state.gaps.filter((x) => x > 100).length,
        longtasks: state.long.length,
        longtaskMs: state.long.reduce((a, b) => a + b, 0),
        worstLongtask: state.long.length ? Math.max(...state.long) : 0,
      };
    },
  };
  return "installed";
})()
"""

FEED_READY = r"""
(() => {
  const arts = document.querySelectorAll("main article").length;
  const signedOut = /log in|log into instagram/i.test(
    (document.body.innerText || "").slice(0, 400));
  return { arts, signedOut };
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
    if ARM == "on":
        s["enabled"]["instagram"]["no_infinite_feed"] = True
    s["display"]["capSteady"] = STEADY
    sw.set_settings(s)
    back = sw.get_settings()
    got = back["enabled"]["instagram"].get("no_infinite_feed")
    gotSteady = back["display"].get("capSteady")
    sw.close()
    print(f"  cap {got!r}, capSteady {gotSteady!r} (arm {ARM}/{STEADY})")
    if (ARM == "on") != (got is True) or gotSteady != STEADY:
        sys.exit("the settings are not what this arm needs")

    t = uta.Tab(FEED)
    t.activate()
    t.goto(FEED, settle=True)
    for _ in range(30):
        time.sleep(1)
        ready = t.ev(FEED_READY)
        if ready["arts"]:
            break
    if ready["signedOut"] or not ready["arts"]:
        t.close()
        sys.exit(f"  the feed did not render: {json.dumps(ready)} — this measures nothing")
    print(f"  feed rendered: {ready['arts']} articles")

    t.ev(INSTALL)
    # Scroll continuously, the way a reader does, rather than in jumps.
    end = time.time() + SECONDS
    while time.time() < end:
        t.t.call("Input.dispatchMouseEvent", {
            "type": "mouseWheel", "x": 600, "y": 400,
            "deltaX": 0, "deltaY": WHEEL, "pointerType": "mouse",
        })
        time.sleep(WHEEL_EVERY)
    out = t.ev("window.__utaFrames.read()")
    t.ev("window.__utaFrames.stop()")
    tail = t.ev(r"""
    (() => ({
      arts: document.querySelectorAll("main article").length,
      capped: document.querySelectorAll("[data-uta-capped]").length,
      h: document.documentElement.scrollHeight,
      y: Math.round(scrollY),
    }))()
    """)
    t.close()

    print(f"  frames {out['frames']}  p50 {out['p50']}ms  p95 {out['p95']}ms  "
          f"worst {out['worst']}ms")
    print(f"  dropped (>32ms) {out['dropped']}   stalls (>100ms) {out['stalls']}")
    print(f"  longtasks {out['longtasks']} totalling {out['longtaskMs']}ms, "
          f"worst {out['worstLongtask']}ms")
    print(f"  end state {json.dumps(tail)}")
    print(f"\n[{ARM}/{STEADY}] dropped={out['dropped']} stalls={out['stalls']} "
          f"p95={out['p95']} longtaskMs={out['longtaskMs']}")


if __name__ == "__main__":
    main()
