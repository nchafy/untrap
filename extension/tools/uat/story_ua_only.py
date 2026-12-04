#!/usr/bin/env python3
"""Is the mobile User-Agent enough on its own, or is the viewport needed too?

The earlier round measured desktop/desktop, phone/desktop and phone/mobile, and
never mobile-UA-with-a-desktop-viewport. That gap decides the implementation: if
the composer appears at a full-width window, a plain tab is enough; if it needs
a narrow viewport, the tile has to open a window sized like a phone, which an
extension can only do as a popup window.

Usage: python3 -I tools/uat/story_ua_only.py
"""
import json
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import uta  # noqa: E402

MOBILE_UA = ("Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) "
             "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 "
             "Mobile/15E148 Safari/604.1")

PROBE = r"""
(() => {
  const inputs = [...document.querySelectorAll('input[type="file"]')]
    .map((i) => i.getAttribute("accept") || "");
  const name = (el) => (el.getAttribute("aria-label") ||
    (el.innerText || "").trim()).toLowerCase();
  const yours = [...document.querySelectorAll('button,[role="button"],a[href]')]
    .filter((el) => /your story/.test(name(el)))
    .map((el) => {
      const r = el.getBoundingClientRect();
      return { box: [Math.round(r.width), Math.round(r.height)],
               onScreen: r.top >= 0 && r.top < innerHeight };
    });
  return JSON.stringify({
    width: innerWidth,
    dpr: devicePixelRatio,
    //: A profile page carries one `image/jpeg` avatar input on its own, so the
    //: count alone is not a composer. Measured on the FEED, where there are
    //: none at all without the mobile UA.
    mediaInputs: inputs.filter((a) => /image|video/.test(a)).length,
    accepts: inputs,
    yourStory: yours,
    onFeed: location.pathname === "/",
  });
})()
"""

ARMS = [
    ("mobile UA, desktop viewport",
     {"width": 1512, "height": 900, "deviceScaleFactor": 2, "mobile": False}),
    ("mobile UA, phone viewport",
     {"width": 390, "height": 844, "deviceScaleFactor": 3, "mobile": True}),
    ("mobile UA, narrow but not flagged mobile",
     {"width": 430, "height": 900, "deviceScaleFactor": 2, "mobile": False}),
]


def main():
    out = {}
    for label, metrics in ARMS:
        t = uta.Tab("about:blank")
        t.activate()
        try:
            t.t.call("Emulation.setUserAgentOverride", {"userAgent": MOBILE_UA})
            t.t.call("Emulation.setDeviceMetricsOverride", metrics)
            t.goto("https://www.instagram.com/", settle=True)
            for _ in range(25):
                time.sleep(1)
                if t.ev("!!document.querySelector('main')"):
                    break
            time.sleep(5)
            r = json.loads(t.ev(PROBE))
        finally:
            try:
                t.t.call("Emulation.clearDeviceMetricsOverride", {})
                t.t.call("Emulation.setUserAgentOverride", {"userAgent": ""})
            except Exception:
                pass
            t.close()
        out[label] = r
        print(f"\n  == {label} ==")
        print(f"    width={r['width']} dpr={r['dpr']} onFeed={r['onFeed']}")
        print(f"    media inputs={r['mediaInputs']} accepts={r['accepts']}")
        print(f"    'your story' controls: {r['yourStory']}")

    print("\n  ---- what the implementation needs ----")
    wide = out.get("mobile UA, desktop viewport") or {}
    if not wide.get("onFeed"):
        print("  INCONCLUSIVE: the wide arm did not land on the feed")
        return 1
    if wide.get("mediaInputs", 0) > 0 and wide.get("yourStory"):
        print("  the UA alone is enough — a plain tab will do, no window sizing")
    else:
        narrow = out.get("mobile UA, phone viewport") or {}
        if narrow.get("mediaInputs", 0) > 0:
            print("  the UA is NOT enough — the composer needs a narrow "
                  "viewport too, so the tile must open a phone-sized popup "
                  "window rather than a tab")
        else:
            print("  neither arm produced a composer — nothing here is "
                  "settled, do not build on this run")
            return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
