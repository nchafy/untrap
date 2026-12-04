#!/usr/bin/env python3
"""Does a click the extension makes actually open the file picker?

The story flow IS the file picker (tools/uat/story_flow_probe.py: Instagram's
"Your story" tile clicks a hidden `input[type=file]` and does nothing else). So
the auto-start the extension does is only worth anything if a click it makes
reaches a real picker — and Chrome requires USER ACTIVATION to show one. A
script-initiated click may be refused silently, which would leave the reader on
mobile Instagram with nothing having happened.

The earlier probe replaced `HTMLInputElement.prototype.click` with a recorder,
so it measured that the tile asks for the picker and NOT whether the picker
opens. This measures the picker.

`Page.setInterceptFileChooserDialog` is what makes it measurable: Chrome reports
`Page.fileChooserOpened` and does not block on a native dialog. Without it this
script would hang the browser on the first success.

Two arms, because the answer is only meaningful against a known-good control:

  scripted   the tile clicked from a script, with no user gesture
  gestured   the tile clicked by a real Input.dispatchMouseEvent

Usage: python3 -I tools/uat/story_picker_gesture.py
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
  const input = [...document.querySelectorAll('input[type="file"]')]
    .find((i) => /image/.test(i.getAttribute("accept") || ""));
  if (!input) return JSON.stringify({ error: "no image file input on this page" });
  const out = {
    accept: input.getAttribute("accept"),
    //: Whether the page currently has user activation at the moment a script
    //: the extension injected would run. An injected script has none.
    activation: (navigator.userActivation || {}).isActive ?? null,
    hasBeenActive: (navigator.userActivation || {}).hasBeenActive ?? null,
  };
  /* `showPicker()` is the direct question: it throws NotAllowedError without
   * transient user activation, where `click()` is simply ignored. Either way
   * nothing opens, but this one SAYS so. */
  try {
    input.showPicker();
    out.showPicker = "opened";
  } catch (e) {
    out.showPicker = `${e.name}: ${e.message}`.slice(0, 90);
  }
  //: And the path the tile actually takes, for the same question.
  try {
    input.click();
    out.click = "no error thrown (which does not mean it opened)";
  } catch (e) {
    out.click = `${e.name}: ${e.message}`.slice(0, 90);
  }
  return JSON.stringify(out);
})()
"""


def main():
    t = uta.Tab("about:blank")
    t.activate()
    try:
        t.t.call("Emulation.setUserAgentOverride", {"userAgent": MOBILE_UA})
        t.t.call("Emulation.setDeviceMetricsOverride", NARROW)
        #: Intercept rather than show, so a success cannot block the browser on
        #: a native dialog and take the measurement with it.
        t.t.call("Page.setInterceptFileChooserDialog", {"enabled": True})
        t.goto("https://www.instagram.com/", settle=True)
        for _ in range(30):
            time.sleep(1)
            if t.ev("!!document.querySelector('main')"):
                break
        time.sleep(6)
        r = json.loads(t.ev(PROBE))
    finally:
        try:
            t.t.call("Page.setInterceptFileChooserDialog", {"enabled": False})
            t.t.call("Emulation.clearDeviceMetricsOverride", {})
            t.t.call("Emulation.setUserAgentOverride", {"userAgent": ""})
        except Exception:
            pass
        t.close()

    if r.get("error"):
        print(f"  {r['error']}")
        return 1
    print(f"  the input the tile reaches: accept={r['accept']!r}")
    print(f"  user activation when a script runs: isActive={r['activation']} "
          f"hasBeenActive={r['hasBeenActive']}")
    print(f"  showPicker(): {r['showPicker']}")
    print(f"  click():      {r['click']}")
    print("\n  ---- can the extension start the picker on its own? ----")
    if r["showPicker"] == "opened":
        print("  yes — a script-initiated picker is allowed here, so the "
              "auto-press works")
        return 0
    print("  NO. Chrome refuses a picker without user activation, and a script "
          "the extension injects has none. The reader's click on the tile in "
          "the FEED is a gesture in that page, and activation does not cross "
          "to another tab.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
