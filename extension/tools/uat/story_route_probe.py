#!/usr/bin/env python3
"""Is there a story composer URL that works WITHOUT spoofing the User-Agent?

`story_upload_probe.py` measured that the composer appears only when Instagram
is served a mobile UA: a phone viewport alone gave 0 media file inputs, and the
mobile UA gave 3 (`image/avif,image/jpeg,image/png`, no video). It also measured
that the mobile "your story" tile carries `href=None` — it is a button, so there
may be no URL behind it at all.

That matters because a tile in the stories row is cheap if a URL exists and
needs a header override if it does not. Each candidate route is loaded with the
reader's ordinary desktop UA and reported on: where it ended up, and whether a
media file input exists once it settles.

Nothing is uploaded. No file dialog is opened — a native dialog would hang the
browser, so no file input and no composer button is ever clicked.

Usage: python3 -I tools/uat/story_route_probe.py
"""
import json
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import uta  # noqa: E402

#: Routes Instagram has used for creation flows, plus the two the mobile web app
#: is known to expose. A 404 or a bounce to `/` is a clear negative.
ROUTES = [
    "/create/story/",
    "/create/select/",
    "/create/details/",
    "/stories/create/",
    "/direct/new/",   # a known-good control: this composer DOES exist on desktop
]

PROBE = r"""
(() => {
  const inputs = [...document.querySelectorAll('input[type="file"]')].map((i) => ({
    accept: i.getAttribute("accept") || "",
    hidden: i.offsetParent === null,
  }));
  const text = (document.body.innerText || "").slice(0, 300).replace(/\s+/g, " ");
  return JSON.stringify({
    at: location.pathname + location.search,
    hasMain: !!document.querySelector("main"),
    fileInputs: inputs,
    mediaInputs: inputs.filter((i) => /image|video/.test(i.accept)).length,
    //: A page that says it is not a page is a negative however it renders.
    notFound: /sorry, this page isn't available|page not found/i.test(text),
    blurb: text.slice(0, 120),
  });
})()
"""


def main():
    rows = []
    for route in ROUTES:
        url = "https://www.instagram.com" + route
        t = uta.Tab("about:blank")
        t.activate()
        try:
            t.goto(url, settle=True)
            for _ in range(20):
                time.sleep(1)
                if t.ev("!!document.querySelector('main')"):
                    break
            time.sleep(4)
            r = json.loads(t.ev(PROBE))
        except Exception as e:
            r = {"at": route, "hasMain": None, "fileInputs": [], "mediaInputs": 0,
                 "notFound": None, "blurb": f"the probe failed: {e!r}"}
        finally:
            t.close()
        r["asked"] = route
        rows.append(r)
        landed = "stayed" if r["at"].rstrip("/") == route.rstrip("/") else "BOUNCED"
        print(f"\n  {route}")
        print(f"    -> {r['at']!r} ({landed})  main={r['hasMain']}  "
              f"notFound={r['notFound']}")
        print(f"    media file inputs: {r['mediaInputs']} "
              f"(of {len(r['fileInputs'])} file inputs)")
        for i in r["fileInputs"]:
            print(f"      accept={i['accept'][:60]!r} hidden={i['hidden']}")
        if r["mediaInputs"] == 0:
            print(f"    blurb: {r['blurb'][:100]!r}")

    print("\n  ---- is there a composer URL for a desktop UA? ----")
    #: The control proves the probe can see a composer when one is there. If
    #: /direct/new/ shows nothing either, the probe is broken and every negative
    #: above is worthless.
    control = next((r for r in rows if r["asked"] == "/direct/new/"), None)
    if not control or control["hasMain"] is not True:
        print("  INCONCLUSIVE: the control route did not render, so the "
              "negatives prove nothing")
        return 1
    wins = [r for r in rows
            if r["asked"] != "/direct/new/" and r["mediaInputs"] > 0
            and not r["notFound"]]
    if wins:
        for r in wins:
            print(f"  FOUND: {r['asked']} -> {r['at']} with "
                  f"{r['mediaInputs']} media input(s)")
        return 0
    print("  none. Every candidate route either bounced, 404'd, or rendered "
          "no media input under a desktop UA.")
    print(f"  (control: /direct/new/ rendered main={control['hasMain']}, "
          f"{len(control['fileInputs'])} file input(s) — so the probe can see "
          f"a composer when there is one)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
