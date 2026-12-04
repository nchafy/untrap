#!/usr/bin/env python3
"""Which window does Instagram's story editor agree to draw in?

Measured in tools/uat/story_inject_file.py: assigning a file to the composer's
input and dispatching `change` navigates to `/create/story/` — the real story
composer route — but at 430x900 the page says only "Rotate your device to add to
your story."

So the window that is wide enough to be served the composer is not necessarily
one the EDITOR will draw in. This tries several and reports which gets an editor
rather than a rotate prompt.

Nothing is posted.

Usage: python3 -I tools/uat/story_editor_size.py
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

SIZES = [
    ("phone portrait  390x844", {"width": 390, "height": 844, "deviceScaleFactor": 2, "mobile": True}),
    ("phone portrait  430x900", {"width": 430, "height": 900, "deviceScaleFactor": 2, "mobile": False}),
    ("phone landscape 844x390", {"width": 844, "height": 390, "deviceScaleFactor": 2, "mobile": True}),
    ("wide landscape 1000x700", {"width": 1000, "height": 700, "deviceScaleFactor": 2, "mobile": False}),
    ("tablet portrait 768x1024", {"width": 768, "height": 1024, "deviceScaleFactor": 2, "mobile": False}),
]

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
  const text = (document.body.innerText || "").replace(/\s+/g, " ").slice(0, 300);
  const previews = [...document.querySelectorAll("img,canvas")]
    .filter((e) => {
      const r = e.getBoundingClientRect();
      return r.width > 120 && r.height > 160;
    })
    .map((e) => e.tagName);
  const buttons = [...document.querySelectorAll('button,[role="button"]')]
    .map((b) => (b.getAttribute("aria-label") || b.innerText || "").trim())
    .filter((s) => s && s.length < 30)
    .slice(0, 8);
  return JSON.stringify({
    at: location.pathname,
    rotate: /rotate your device/i.test(text),
    //: A real editor offers somewhere to send it.
    canShare: /add to (your )?story|share|next|post/i.test(text) ||
      buttons.some((b) => /add to story|share|next|post/i.test(b)),
    bigPreviews: previews.length,
    buttons,
    text,
  });
})()
"""


def run(label, metrics):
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
    wins = []
    for label, metrics in SIZES:
        r = run(label, metrics)
        print(f"\n  == {label} ==")
        if r.get("error"):
            print(f"    {r['error']}")
            continue
        print(f"    at={r['at']!r} rotate-prompt={r['rotate']} "
              f"share-affordance={r['canShare']} big previews={r['bigPreviews']}")
        print(f"    buttons: {r['buttons']}")
        print(f"    text: {r['text'][:120]!r}")
        if r["at"].startswith("/create/story") and not r["rotate"]:
            wins.append((label, metrics, r))

    print("\n  ---- which window gets an editor? ----")
    if not wins:
        print("  none of these. Every size that reaches /create/story/ shows the "
              "rotate prompt, so the editor wants something not tried here.")
        return 1
    for label, metrics, r in wins:
        print(f"  {label} -> {metrics['width']}x{metrics['height']}, "
              f"share affordance: {r['canShare']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
