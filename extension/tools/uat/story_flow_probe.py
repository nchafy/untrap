#!/usr/bin/env python3
"""What does Instagram's own "Your story" tile DO, so the flow can be started directly?

The tile the extension adds opens mobile Instagram, where the composer exists,
but the reader still has to find and press Instagram's own "Your story". This
measures what that press does, because the way to skip it differs entirely by
mechanism:

  a route change      navigate straight there and the step is gone
  a file input click  the flow IS the file dialog; click the input instead
  a modal in place    the tile has to be pressed; find and press it

No native file dialog is ever opened: `HTMLInputElement.prototype.click` is
replaced with a recorder that does NOT call through. A real dialog would hang
the browser and take the measurement with it.

Usage: python3 -I tools/uat/story_flow_probe.py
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

#: Installed before the press. Records every way the page could move or ask for
#: a file, and swallows the one that would open a dialog.
WATCH = r"""
(() => {
  const log = [];
  window.__utaFlow = log;
  const ps = history.pushState.bind(history);
  const rs = history.replaceState.bind(history);
  history.pushState = function (...a) { log.push({ how: "pushState", to: String(a[2]) }); return ps(...a); };
  history.replaceState = function (...a) { log.push({ how: "replaceState", to: String(a[2]) }); return rs(...a); };
  //: The dialog is NOT opened. Clicking a file input would block the browser
  //: on a native picker and the run would never come back.
  const realClick = HTMLInputElement.prototype.click;
  HTMLInputElement.prototype.click = function () {
    log.push({ how: "file-input-click", accept: this.getAttribute("accept") || "",
               multiple: !!this.multiple });
    //: deliberately not calling through
  };
  window.__utaRealInputClick = realClick;
  const open = HTMLInputElement.prototype.showPicker;
  if (open) {
    HTMLInputElement.prototype.showPicker = function () {
      log.push({ how: "showPicker", accept: this.getAttribute("accept") || "" });
    };
  }
  return "watching";
})()
"""

FIND = r"""
(() => {
  const name = (el) => (el.getAttribute("aria-label") ||
    (el.innerText || "").trim()).toLowerCase();
  const el = [...document.querySelectorAll('button,[role="button"],a[href],div[role="menuitem"]')]
    .find((e) => /your story/.test(name(e)));
  if (!el) return JSON.stringify({ error: "no 'Your story' control on this page" });
  const r = el.getBoundingClientRect();
  return JSON.stringify({
    tag: el.tagName,
    href: el.getAttribute("href"),
    box: [Math.round(r.width), Math.round(r.height)],
    top: Math.round(r.top),
    onScreen: r.top >= 0 && r.top < window.innerHeight,
  });
})()
"""

AFTER = r"""
(() => {
  const inputs = [...document.querySelectorAll('input[type="file"]')]
    .map((i) => i.getAttribute("accept") || "");
  //: Anything that looks like a composer took over the screen.
  const dlg = document.querySelector('[role="dialog"]');
  const text = ((dlg || document.body).innerText || "").replace(/\s+/g, " ").slice(0, 300);
  return JSON.stringify({
    at: location.pathname + location.search,
    log: window.__utaFlow || [],
    dialog: !!dlg,
    inputs,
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
        t.goto("https://www.instagram.com/", settle=True)
        for _ in range(30):
            time.sleep(1)
            if t.ev("!!document.querySelector('main')"):
                break
        time.sleep(6)

        found = json.loads(t.ev(FIND))
        print(f"  Instagram's own tile: {found}")
        if found.get("error"):
            return [found["error"]]

        print(f"  {t.ev(WATCH)}")
        before = t.ev("location.pathname + location.search")

        #: Pressed through the DOM rather than at a point: the tile may be
        #: anywhere in the tray's scroller, and a hit test would need a scroll.
        t.ev("""(() => {
          const name = (el) => (el.getAttribute("aria-label") ||
            (el.innerText || "").trim()).toLowerCase();
          const el = [...document.querySelectorAll('button,[role="button"],a[href]')]
            .find((e) => /your story/.test(name(e)));
          if (el) el.click();
          return !!el;
        })()""")
        time.sleep(5)
        after = json.loads(t.ev(AFTER))
    finally:
        try:
            t.t.call("Emulation.clearDeviceMetricsOverride", {})
            t.t.call("Emulation.setUserAgentOverride", {"userAgent": ""})
        except Exception:
            pass
        t.close()

    print(f"\n  url: {before}  ->  {after['at']}")
    print(f"  a dialog took the screen: {after['dialog']}")
    print(f"  file inputs now: {after['inputs']}")
    print(f"  what the press did:")
    for e in after["log"]:
        print(f"      {e}")
    if not after["log"]:
        print("      nothing recorded")
    print(f"  screen text: {after['text'][:160]!r}")

    print("\n  ---- how to start the flow directly ----")
    routes = [e["to"] for e in after["log"] if e["how"] in ("pushState", "replaceState")]
    files = [e for e in after["log"] if e["how"] in ("file-input-click", "showPicker")]
    if routes:
        print(f"  a route change: {sorted(set(routes))} — navigate straight there")
    if files:
        print(f"  a file dialog: {files} — the flow IS the picker, so click the "
              f"input instead of the tile")
    if not routes and not files:
        print("  neither. The tile builds the composer in place, so the tile "
              "itself has to be pressed in that window.")
    return []


if __name__ == "__main__":
    out = main()
    if out:
        for b in out:
            print(f"  BAD: {b}")
    sys.exit(1 if out else 0)
