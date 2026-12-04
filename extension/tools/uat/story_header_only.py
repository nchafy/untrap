#!/usr/bin/env python3
"""Is the User-Agent HEADER enough, or must `navigator.userAgent` be patched too?

This decides the hardest part of the implementation. A `declarativeNetRequest`
rule can set the request header for one tab, cleanly and before the navigation.
Patching `navigator.userAgent` in the page's own world cannot be done before the
first bytes arrive without registering a content script for every Instagram tab,
so it is racy and broad — worth avoiding if the header alone does the job.

The earlier measurements used `Emulation.setUserAgentOverride`, which sets BOTH,
so they cannot tell the two apart.

  header only     Network.setExtraHTTPHeaders — navigator.userAgent stays desktop
  both            Emulation.setUserAgentOverride — the control

The window is 430 wide in both arms, which is the width already measured as
sufficient.

Usage: python3 -I tools/uat/story_header_only.py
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
NARROW = {"width": 430, "height": 900, "deviceScaleFactor": 2, "mobile": False}

PROBE = r"""
(() => {
  const inputs = [...document.querySelectorAll('input[type="file"]')]
    .map((i) => i.getAttribute("accept") || "");
  const name = (el) => (el.getAttribute("aria-label") ||
    (el.innerText || "").trim()).toLowerCase();
  const yours = [...document.querySelectorAll('button,[role="button"],a[href]')]
    .filter((el) => /your story/.test(name(el))).length;
  return JSON.stringify({
    //: What the PAGE believes it is, as opposed to what the server was told.
    navUA: navigator.userAgent.slice(0, 40),
    width: innerWidth,
    onFeed: location.pathname === "/",
    mediaInputs: inputs.filter((a) => /image|video/.test(a)).length,
    yourStory: yours,
  });
})()
"""


def arm(label, how):
    t = uta.Tab("about:blank")
    t.activate()
    try:
        t.t.call("Emulation.setDeviceMetricsOverride", NARROW)
        if how == "header":
            t.t.call("Network.enable", {})
            t.t.call("Network.setExtraHTTPHeaders",
                     {"headers": {"User-Agent": MOBILE_UA}})
        else:
            t.t.call("Emulation.setUserAgentOverride", {"userAgent": MOBILE_UA})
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
            t.t.call("Network.setExtraHTTPHeaders", {"headers": {}})
        except Exception:
            pass
        t.close()
    print(f"\n  == {label} ==")
    print(f"    navigator.userAgent as the page sees it: {r['navUA']!r}")
    print(f"    width={r['width']} onFeed={r['onFeed']}")
    print(f"    media inputs={r['mediaInputs']}  'your story' controls={r['yourStory']}")
    return r


def main():
    both = arm("header AND navigator.userAgent (the control)", "both")
    header = arm("header only — navigator.userAgent left desktop", "header")

    print("\n  ---- what the extension has to do ----")
    if not both["onFeed"] or both["mediaInputs"] == 0:
        print("  INCONCLUSIVE: the control arm produced no composer, so the "
              "header-only result says nothing")
        return 1
    if header["mediaInputs"] > 0 and header["yourStory"] > 0:
        print("  the HEADER alone is enough — a declarativeNetRequest session "
              "rule scoped to the tab does it, and no page-world patch is "
              "needed")
        return 0
    print("  the header is NOT enough — the page branches on "
          "`navigator.userAgent`, so it has to be patched in the page's own "
          "world as well")
    return 0


if __name__ == "__main__":
    sys.exit(main())
