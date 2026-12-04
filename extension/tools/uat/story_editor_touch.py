#!/usr/bin/env python3
"""Does the story editor show more tools to a touch device?

Measured in tools/uat/story_editor_caps.py: the editor the extension opens
offers exactly three controls — Close, Add AI label, Add to your story — with no
text, sticker, draw, crop or add-photo affordance and no file input left on the
page. The reader cannot move the photo or add a second one.

The page also believes there is no finger: `maxTouchPoints` 0, `ontouchstart`
absent, `(pointer: coarse)` false. Instagram may be withholding the editing
tools for that reason, which would be worth passing — an extension can redefine
those properties in the page's own world.

So: the same flow, driven by CDP, with and without touch emulation. If the
touch arm offers more controls, the gap is ours to close. If both arms offer the
same three, the mobile web editor is simply that bare and nothing here can add
to it.

Usage: python3 -I tools/uat/story_editor_touch.py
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
  return JSON.stringify({ ok: true });
})()
"""

READ = r"""
(() => {
  const name = (el) =>
    (el.getAttribute("aria-label") || (el.innerText || "").trim()).slice(0, 36);
  const controls = [...document.querySelectorAll(
    'button,[role="button"],[role="menuitem"],[role="tab"],svg[aria-label]'
  )].map(name).filter(Boolean);
  const inputs = [...document.querySelectorAll('input[type="file"]')]
    .map((i) => ({ accept: i.getAttribute("accept") || "", multiple: !!i.multiple }));
  return JSON.stringify({
    at: location.pathname,
    maxTouchPoints: navigator.maxTouchPoints,
    hasOnTouchStart: "ontouchstart" in window,
    coarse: matchMedia("(pointer: coarse)").matches,
    controls: [...new Set(controls)],
    fileInputs: inputs,
    text: (document.body.innerText || "").replace(/\s+/g, " ").slice(0, 200),
  });
})()
"""

ARMS = [
    ("no touch (what the reader has today)", False),
    ("touch emulated", True),
]


def run(touch):
    t = uta.Tab("about:blank")
    t.activate()
    try:
        t.t.call("Emulation.setUserAgentOverride", {"userAgent": MOBILE_UA})
        t.t.call("Emulation.setDeviceMetricsOverride", {
            "width": 430, "height": 900, "deviceScaleFactor": 2, "mobile": True,
            "screenOrientation": {"type": "portraitPrimary", "angle": 0},
        })
        if touch:
            t.t.call("Emulation.setTouchEmulationEnabled",
                     {"enabled": True, "maxTouchPoints": 5})
            try:
                t.t.call("Emulation.setEmitTouchEventsForMouse",
                         {"enabled": True, "configuration": "mobile"})
            except Exception:
                pass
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
        time.sleep(9)
        return json.loads(t.ev(READ))
    finally:
        for call, args in (
            ("Page.setInterceptFileChooserDialog", {"enabled": False}),
            ("Emulation.setTouchEmulationEnabled", {"enabled": False}),
            ("Emulation.clearDeviceMetricsOverride", {}),
            ("Emulation.setUserAgentOverride", {"userAgent": ""}),
        ):
            try:
                t.t.call(call, args)
            except Exception:
                pass
        t.close()


def main():
    out = {}
    for label, touch in ARMS:
        r = run(touch)
        out[label] = r
        print(f"\n  == {label} ==")
        if r.get("error"):
            print(f"    {r['error']}")
            continue
        print(f"    at={r['at']!r}  maxTouchPoints={r['maxTouchPoints']} "
              f"ontouchstart={r['hasOnTouchStart']} coarse={r['coarse']}")
        print(f"    controls ({len(r['controls'])}): {r['controls']}")
        print(f"    file inputs still on the page: {r['fileInputs']}")
        print(f"    text: {r['text'][:120]!r}")

    a = out[ARMS[0][0]]
    b = out[ARMS[1][0]]
    print("\n  ---- does touch unlock anything? ----")
    if a.get("error") or b.get("error"):
        print("  INCONCLUSIVE: an arm produced no reading")
        return 1
    extra = sorted(set(b["controls"]) - set(a["controls"]))
    gone = sorted(set(a["controls"]) - set(b["controls"]))
    if extra:
        print(f"  YES — with touch the editor also offers: {extra}")
        print("  That is worth passing: an extension can redefine "
              "`navigator.maxTouchPoints` and `ontouchstart` in the page's own "
              "world.")
    else:
        print("  NO — the same controls either way "
              f"({len(a['controls'])} of them). The mobile web editor is this "
              f"bare, and no property the extension can set will add tools to "
              f"it.")
    if gone:
        print(f"  (and touch REMOVED: {gone})")
    if not b["fileInputs"]:
        print("  Neither arm leaves a file input on the page, so there is "
              "nothing to add a second photo through.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
