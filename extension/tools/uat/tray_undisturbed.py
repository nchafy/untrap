#!/usr/bin/env python3
"""Does the Home compose tile leave Instagram's own tray alone?

It has to. Measured 2026-12-04, with the tile inserted INTO
`div[data-pagelet='story_tray'] ul`: their items and ours both landed at
left=295, their 1px sentinel was pushed to left=2672, and the list's
clientWidth collapsed to 91 against the tray's own 630. Two faces on top of each
other is not a working page, so the tile was moved into a row of its own,
inserted before the tray as a sibling.

This reads their tray's geometry with the control OFF and then ON. The arms have
to agree: same item widths, same left edges, same tray box. Anything else is the
tile disturbing the site.

Usage: python3 -I tools/uat/tray_undisturbed.py
"""
import json
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import uta  # noqa: E402

EXT_ID = Path.home().joinpath(".uta-chrome-profile/.uta-ext-id")
URL = "https://www.instagram.com/"

PROBE = r"""
(() => {
  const tray = document.querySelector("div[data-pagelet='story_tray']");
  if (!tray) return JSON.stringify({ error: "no native tray on this page" });
  const list = tray.querySelector("ul");
  if (!list) return JSON.stringify({ error: "the tray has no list" });
  const tb = tray.getBoundingClientRect();
  const items = [...list.children].map((li) => {
    const r = li.getBoundingClientRect();
    return [Math.round(r.width), Math.round(r.left)];
  });
  return JSON.stringify({
    tray: [Math.round(tb.width), Math.round(tb.height)],
    count: items.length,
    //: Their real faces. A 1px sentinel sits in that list too and its position
    //: is theirs to move, so comparing it would report noise as damage.
    real: items.filter((x) => x[0] > 10),
    ours: !!document.querySelector("[data-uta-story-compose]"),
    oursInsideTheirList: !!list.querySelector("[data-uta-story-compose]"),
  });
})()
"""


def wake():
    ext = EXT_ID.read_text().strip()
    for _ in range(8):
        try:
            return uta.SW()
        except Exception:
            try:
                p = uta.Tab(f"chrome-extension://{ext}/src/options/options.html")
                p.activate()
                time.sleep(3)
                p.close()
            except Exception:
                pass
            time.sleep(2)
    sys.exit("the service worker never started")


def read(on):
    sw = wake()
    s = sw.defaults()
    s["enabled"]["instagram"]["post_story_home"] = on
    sw.set_settings(s)
    got = sw.get_settings()["enabled"]["instagram"].get("post_story_home")
    sw.close()
    if got is not on:
        return {"error": f"the control would not stay {on}"}

    #: The CDP socket drops now and then on this profile; a dropped read is not
    #: a reading about the tray, so it is retried rather than reported.
    last = None
    for attempt in range(3):
        t = None
        try:
            t = uta.Tab(URL)
            t.activate()
            t.goto(URL, settle=True)
            for _ in range(35):
                time.sleep(1)
                if t.ev("document.querySelectorAll('main article').length") > 0:
                    break
            time.sleep(9)
            return json.loads(t.ev(PROBE))
        except Exception as e:
            last = e
            print(f"    (attempt {attempt + 1} dropped: {type(e).__name__})")
            time.sleep(4)
        finally:
            if t is not None:
                try:
                    t.close()
                except Exception:
                    pass
    return {"error": f"the connection kept dropping: {last!r}"}


def main():
    out = {}
    for on in (False, True):
        r = read(on)
        out[on] = r
        print(f"\n  == post_story_home {'ON' if on else 'OFF'} ==")
        if r.get("error"):
            print(f"    {r['error']}")
            continue
        print(f"    our tile present: {r['ours']}  "
              f"inside their list: {r['oursInsideTheirList']}")
        print(f"    tray {r['tray']}  {r['count']} items, "
              f"{len(r['real'])} of them faces")
        print(f"    their faces (w,left): {r['real']}")

    a, b = out[False], out[True]
    print("\n  ---- verdict ----")
    if a.get("error") or b.get("error"):
        print("  INCONCLUSIVE: one arm produced no reading, so nothing here is "
              "settled")
        return 1
    bad = []
    if not b["ours"]:
        bad.append("the tile never appeared with the control on")
    if b["oursInsideTheirList"]:
        bad.append("the tile is inside their list, which is what overlapped "
                   "their faces")
    if a["real"] != b["real"]:
        bad.append(f"their faces moved: off {a['real'][:4]} against "
                   f"on {b['real'][:4]}")
    if a["tray"] != b["tray"]:
        bad.append(f"their tray changed size: {a['tray']} against {b['tray']}")
    if bad:
        for x in bad:
            print(f"  BAD: {x}")
        return 1
    print(f"  the tray is untouched: {len(a['real'])} faces at identical "
          f"positions with the tile on as off, and the tray is still "
          f"{a['tray'][0]}x{a['tray'][1]}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
