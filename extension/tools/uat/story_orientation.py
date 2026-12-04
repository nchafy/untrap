#!/usr/bin/env python3
"""Is "Rotate your device" about `screen.orientation` rather than the window?

Measured in tools/uat/story_editor_size.py: five viewports from 390x844 to
1000x700, portrait and landscape, all reach `/create/story/` after a file is
assigned and all show only "Rotate your device to add to your story." So the
editor is not reading the viewport.

The remaining candidate is the SCREEN: `screen.orientation.type`, which CDP sets
separately from the device metrics and which a desktop reports as
`landscape-primary` whatever shape the window is.

This matters beyond the measurement. If orientation is the gate, an extension
can still pass it — `screen.orientation` is a page-world property it can
redefine in the tab it opened — whereas a viewport it cannot fake at all.

Usage: python3 -I tools/uat/story_orientation.py
"""
import json
import re
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import uta  # noqa: E402

MOBILE_UA = ("Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) "
             "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 "
             "Mobile/15E148 Safari/604.1")

#: The same assignment the other probes make, kept in one place.
INJECT = r"""
(async () => {
  const input = [...document.querySelectorAll('input[type="file"]')]
    .find((i) => /image\/(avif|png)/.test(i.getAttribute("accept") || ""));
  if (!input) return JSON.stringify({ error: "no image input" });
  const c = document.createElement("canvas");
  c.width = 1080; c.height = 1920;
  const g = c.getContext("2d");
  g.fillStyle = "#2b6cb0"; g.fillRect(0, 0, 1080, 1920);
  const blob = await new Promise((r) => c.toBlob(r, "image/png"));
  const dt = new DataTransfer();
  dt.items.add(new File([blob], "story.png", { type: "image/png" }));
  input.files = dt.files;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
  return JSON.stringify({ ok: input.files.length === 1 });
})()
"""

READ = r"""
(() => {
  const text = (document.body.innerText || "").replace(/\s+/g, " ").slice(0, 260);
  const buttons = [...document.querySelectorAll('button,[role="button"]')]
    .map((b) => (b.getAttribute("aria-label") || b.innerText || "").trim())
    .filter((s) => s && s.length < 30).slice(0, 10);
  return JSON.stringify({
    at: location.pathname,
    orientation: (screen.orientation || {}).type || null,
    angle: (screen.orientation || {}).angle ?? null,
    screen: [screen.width, screen.height],
    viewport: [innerWidth, innerHeight],
    rotate: /rotate your device/i.test(text),
    buttons,
    text,
  });
})()
"""

ARMS = [
    ("screen reported PORTRAIT, window 430x900", {
        "width": 430, "height": 900, "deviceScaleFactor": 2, "mobile": True,
        "screenOrientation": {"type": "portraitPrimary", "angle": 0},
    }),
    ("screen reported LANDSCAPE, window 900x430", {
        "width": 900, "height": 430, "deviceScaleFactor": 2, "mobile": True,
        "screenOrientation": {"type": "landscapePrimary", "angle": 90},
    }),
]


def run(metrics):
    t = uta.Tab("about:blank")
    t.activate()
    try:
        t.t.call("Emulation.setUserAgentOverride", {"userAgent": MOBILE_UA})
        t.t.call("Emulation.setDeviceMetricsOverride", metrics)
        t.t.call("Page.setInterceptFileChooserDialog", {"enabled": True})
        t.goto("https://www.instagram.com/", settle=True)
        for _ in range(30):
            time.sleep(1)
            if t.ev("!!document.querySelector('main')"):
                break
        time.sleep(5)
        got = json.loads(t.ev(INJECT))
        if got.get("error"):
            return {"error": got["error"]}
        time.sleep(7)
        return json.loads(t.ev(READ))
    finally:
        try:
            t.t.call("Page.setInterceptFileChooserDialog", {"enabled": False})
            t.t.call("Emulation.clearDeviceMetricsOverride", {})
            t.t.call("Emulation.setUserAgentOverride", {"userAgent": ""})
        except Exception:
            pass
        t.close()


def main():
    out = {}
    for label, metrics in ARMS:
        r = run(metrics)
        out[label] = r
        print(f"\n  == {label} ==")
        if r.get("error"):
            print(f"    {r['error']}")
            continue
        print(f"    at={r['at']!r}  screen.orientation={r['orientation']!r} "
              f"angle={r['angle']}")
        print(f"    screen={r['screen']} viewport={r['viewport']}")
        print(f"    rotate prompt: {r['rotate']}")
        print(f"    buttons: {r['buttons']}")
        print(f"    text: {r['text'][:150]!r}")

    print("\n  ---- what is the gate? ----")
    got = [r for r in out.values() if not r.get("error")]
    if not got:
        print("  nothing was measured")
        return 1
    clear = [l for l, r in out.items() if not r.get("error") and not r["rotate"]]
    if clear:
        print(f"  orientation. The editor drew with: {clear}")
        print("  An extension CAN pass this: `screen.orientation` is a "
              "page-world property it can redefine in the tab it opened.")
    else:
        print("  not orientation either — both arms still show the rotate "
              "prompt, so the editor is reading something else again.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
