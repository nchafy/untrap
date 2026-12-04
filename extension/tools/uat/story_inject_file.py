#!/usr/bin/env python3
"""Will Instagram's composer take a photo the extension puts into its input?

This is the question the whole design turns on.

Measured already: the story flow IS the file picker (story_flow_probe.py), and
Chrome REFUSES a picker to a script — `showPicker()` raises NotAllowedError with
`navigator.userActivation.isActive === false` (story_picker_gesture.py). So the
extension cannot open the picker inside the window it opens, and an auto-press
there does nothing.

The way round it is to pick the photo where there IS a user gesture — the
reader's own click in the feed — and then hand the file to the window, setting
`input.files` through a `DataTransfer` and dispatching `change`. No picker is
needed in the window at all, so no gesture is needed there.

That only works if Instagram's composer reads `input.files` on `change` rather
than trusting its own picker callback. This measures exactly that: a small
image is made in the page with a canvas, assigned, and the page is then read for
whether the composer moved on.

Nothing is posted. The composer is opened, not completed.

Usage: python3 -I tools/uat/story_inject_file.py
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

BEFORE = r"""
(() => {
  const dlg = document.querySelector('[role="dialog"]');
  return JSON.stringify({
    at: location.pathname,
    dialog: !!dlg,
    inputs: [...document.querySelectorAll('input[type="file"]')]
      .map((i) => i.getAttribute("accept") || ""),
    text: (document.body.innerText || "").replace(/\s+/g, " ").slice(0, 140),
  });
})()
"""

INJECT = r"""
(async () => {
  const input = [...document.querySelectorAll('input[type="file"]')]
    .find((i) => /image\/(avif|png)/.test(i.getAttribute("accept") || ""));
  if (!input) return JSON.stringify({ error: "no image input to inject into" });

  //: A real image, made here, so nothing has to exist on disk. 1080x1920 is
  //: the shape a story is, in case the composer checks before it accepts.
  const c = document.createElement("canvas");
  c.width = 1080; c.height = 1920;
  const g = c.getContext("2d");
  g.fillStyle = "#2b6cb0"; g.fillRect(0, 0, 1080, 1920);
  g.fillStyle = "#fff"; g.font = "64px sans-serif";
  g.fillText("test", 80, 200);
  const blob = await new Promise((r) => c.toBlob(r, "image/png"));
  const file = new File([blob], "story.png", { type: "image/png" });

  const dt = new DataTransfer();
  dt.items.add(file);
  input.files = dt.files;
  const took = input.files.length === 1 && input.files[0].size === file.size;
  //: Both events, because a React handler may be on either.
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
  return JSON.stringify({
    accept: input.getAttribute("accept"),
    assigned: took,
    size: file.size,
    name: input.files.length ? input.files[0].name : null,
  });
})()
"""

AFTER = r"""
(() => {
  const dlg = document.querySelector('[role="dialog"]');
  const scope = dlg || document.body;
  const text = (scope.innerText || "").replace(/\s+/g, " ").slice(0, 300);
  //: Did a preview of the image appear? A blob or data url in an img or a
  //: canvas is what an editor would show.
  const blobs = [...document.querySelectorAll("img,canvas,video")]
    .map((e) => e.tagName + ":" + String(e.getAttribute("src") || "").slice(0, 18))
    .filter((s) => /blob:|data:/.test(s));
  return JSON.stringify({
    at: location.pathname,
    dialog: !!dlg,
    blobPreviews: blobs.slice(0, 6),
    //: Wording an editor or a confirmation step would carry.
    looksLikeEditor: /add to story|your story|share|next|discard|edit|sticker|text/i
      .test(text),
    text,
  });
})()
"""


def main():
    t = uta.Tab("about:blank")
    t.activate()
    try:
        t.t.call("Emulation.setUserAgentOverride", {"userAgent": MOBILE_UA})
        t.t.call("Emulation.setDeviceMetricsOverride", NARROW)
        #: So nothing can block on a native dialog if something does ask.
        t.t.call("Page.setInterceptFileChooserDialog", {"enabled": True})
        t.goto("https://www.instagram.com/", settle=True)
        for _ in range(30):
            time.sleep(1)
            if t.ev("!!document.querySelector('main')"):
                break
        time.sleep(6)

        before = json.loads(t.ev(BEFORE))
        print(f"  before: at={before['at']!r} dialog={before['dialog']} "
              f"inputs={before['inputs']}")
        if not before["inputs"]:
            return ["no file input on the page — the composer was never built, "
                    "so there is nothing to inject into"]

        got = json.loads(t.ev(INJECT))
        if got.get("error"):
            return [got["error"]]
        print(f"  injected: {got['name']!r} {got['size']}B into "
              f"accept={got['accept']!r}, input.files took it: {got['assigned']}")
        if not got["assigned"]:
            return ["the input refused the assignment, so the rest says nothing"]

        time.sleep(6)
        after = json.loads(t.ev(AFTER))
    finally:
        try:
            t.t.call("Page.setInterceptFileChooserDialog", {"enabled": False})
            t.t.call("Emulation.clearDeviceMetricsOverride", {})
            t.t.call("Emulation.setUserAgentOverride", {"userAgent": ""})
        except Exception:
            pass
        t.close()

    print(f"\n  after: at={after['at']!r} dialog={after['dialog']}")
    print(f"    blob/data previews: {after['blobPreviews']}")
    print(f"    reads like an editor: {after['looksLikeEditor']}")
    print(f"    text: {after['text'][:170]!r}")

    bad = []
    moved = (after["dialog"] and not before["dialog"]) or after["blobPreviews"] \
        or after["at"] != before["at"]
    print("\n  ---- can the photo be handed over? ----")
    if moved:
        print("  YES — the composer moved on from a file the extension assigned, "
              "so the reader can choose the photo in the feed and never touch "
              "the window's own picker.")
    else:
        bad.append("the composer did not react to an assigned file: nothing "
                   "opened, no preview appeared, and the url did not change")
        print("  NO — assigning `input.files` and dispatching change was not "
              "enough. Instagram is not reading the input, so the reader has to "
              "press its own tile in the window.")
    return bad


if __name__ == "__main__":
    out = main()
    if out:
        for b in out:
            print(f"  BAD: {b}")
    sys.exit(1 if out else 0)
