#!/usr/bin/env python3
"""Can a story be posted from the web, and what does it take?

Asked 2026-12-04: posting stories from the web view, believed to need the mobile
site fetched instead. Before anything is built, this measures which of three
states actually offers the affordance, because they cost wildly different
things:

  desktop as-is          nothing to build if it is already there
  mobile viewport only   a window size, no spoofing at all
  mobile UA + viewport   a User-Agent override, which is the expensive one

What is counted is the upload affordance Instagram's own UI exposes: a file
input that accepts images or video, and any control whose accessible name names
a story or a new post. The DOM is reported rather than judged — an affordance
that exists but is not reachable would be a false positive, so the control's
box and whether it hit-tests are reported too.

Nothing is uploaded and nothing is posted. This only looks.

Usage: python3 -I tools/uat/story_upload_probe.py [desktop|viewport|mobile|all]
"""
import json
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import uta  # noqa: E402

ARM = (sys.argv[1] if len(sys.argv) > 1 else "all").lower()

#: A current iOS Safari string. Instagram's web app branches on this for layout
#: and for which composer it offers.
MOBILE_UA = ("Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) "
             "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 "
             "Mobile/15E148 Safari/604.1")
PHONE = {"width": 390, "height": 844, "deviceScaleFactor": 3, "mobile": True}
DESKTOP = {"width": 1512, "height": 900, "deviceScaleFactor": 2, "mobile": False}

PROBE = r"""
(() => {
  const name = (el) => (
    el.getAttribute("aria-label") || el.getAttribute("title") ||
    (el.innerText || "").trim().slice(0, 40)
  ).toLowerCase();

  //: Every file input the page has built, and what it will take. A story
  //: composer needs one that accepts media.
  const inputs = [...document.querySelectorAll('input[type="file"]')].map((i) => ({
    accept: i.getAttribute("accept") || "",
    multiple: i.multiple,
    hidden: i.offsetParent === null,
  }));

  //: Controls whose accessible name points at creating something. Reported
  //: with geometry, because an affordance nothing can reach is not one.
  const wanted = /story|new post|create|add to story|post to story/;
  const controls = [...document.querySelectorAll(
    'a[href], button, [role="button"], [role="link"], [role="menuitem"]'
  )]
    .filter((el) => wanted.test(name(el)))
    .slice(0, 12)
    .map((el) => {
      const r = el.getBoundingClientRect();
      const hit = (r.width > 0 && r.height > 0 && r.top >= 0 && r.top < innerHeight)
        ? document.elementFromPoint(
            Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2))
        : null;
      return {
        name: name(el),
        href: el.getAttribute("href") || null,
        box: [Math.round(r.width), Math.round(r.height)],
        onScreen: r.top >= 0 && r.top < innerHeight,
        reachable: !!hit && (hit === el || el.contains(hit) || hit.contains(el)),
      };
    });

  const text = (document.body.innerText || "").slice(0, 400).toLowerCase();
  return JSON.stringify({
    ua: navigator.userAgent.slice(0, 48),
    width: innerWidth,
    signedOut: /log in|sign up/.test(text) && !document.querySelector("main"),
    hasMain: !!document.querySelector("main"),
    fileInputs: inputs,
    mediaInputs: inputs.filter((i) => /image|video/.test(i.accept)).length,
    controls,
  });
})()
"""


def run(label, ua, metrics):
    t = uta.Tab("about:blank")
    t.activate()
    try:
        if ua:
            #: Both the header and `navigator.userAgent`. The page branches on
            #: the property, so a header-only override changes what the server
            #: sends and not what the app decides.
            t.t.call("Emulation.setUserAgentOverride", {"userAgent": ua})
        t.t.call("Emulation.setDeviceMetricsOverride", metrics)
        if metrics.get("mobile"):
            try:
                t.t.call("Emulation.setTouchEmulationEnabled",
                         {"enabled": True, "maxTouchPoints": 5})
            except Exception:
                pass
        t.goto("https://www.instagram.com/", settle=True)
        for _ in range(30):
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

    print(f"\n  == {label} ==")
    print(f"    ua={r['ua']!r} width={r['width']} main={r['hasMain']}")
    if not r["hasMain"]:
        print("    (no main rendered — signed out or still loading; "
              "not a reading about the composer)")
        return None
    print(f"    file inputs: {len(r['fileInputs'])}, of which accept media: "
          f"{r['mediaInputs']}")
    for i in r["fileInputs"]:
        print(f"      accept={i['accept'][:60]!r} multiple={i['multiple']} "
              f"hidden={i['hidden']}")
    if not r["controls"]:
        print("    no control named a story or a new post")
    for c in r["controls"]:
        print(f"      {c['name']!r} href={c['href']!r} box={c['box']} "
              f"onScreen={c['onScreen']} reachable={c['reachable']}")
    story = [c for c in r["controls"] if "story" in c["name"]]
    return {
        "media_inputs": r["mediaInputs"],
        "story_controls": len(story),
        "reachable_story": sum(1 for c in story if c["reachable"]),
        "create": len([c for c in r["controls"] if "create" in c["name"]]),
    }


def main():
    arms = []
    if ARM in ("desktop", "all"):
        arms.append(("desktop, as the reader has it", None, DESKTOP))
    if ARM in ("viewport", "all"):
        arms.append(("phone viewport, desktop UA", None, PHONE))
    if ARM in ("mobile", "all"):
        arms.append(("phone viewport AND mobile UA", MOBILE_UA, PHONE))
    if not arms:
        sys.exit("usage: story_upload_probe.py [desktop|viewport|mobile|all]")

    out = {}
    for label, ua, metrics in arms:
        out[label] = run(label, ua, metrics)

    print("\n  ---- what each state offers ----")
    for label, r in out.items():
        if r is None:
            print(f"  {label}: NOT MEASURED")
            continue
        print(f"  {label}: media file inputs={r['media_inputs']}, "
              f"story controls={r['story_controls']} "
              f"(reachable {r['reachable_story']}), create controls={r['create']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
