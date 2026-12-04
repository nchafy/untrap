#!/usr/bin/env python3
"""The numbered pager on the live Following feed, read and photographed.

Reported shape: `Previous  1 2 3 4 ... N  Next`, with the page the reader is on
in ink rather than as a link.

Measured here: what the row contains, that it is one box rather than loose
buttons, that pressing a number lands on that page, and what it looks like.

Usage: python3 -I tools/uat/pager_row_live.py
"""
import base64
import json
import os
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import uta  # noqa: E402

FEED = "https://www.instagram.com/?variant=following"
#: Where to leave the screenshot. Defaults beside this script's own output
#: directory; `UTA_OUT` moves it. The old literal named one person's scratch
#: directory inside one agent session.
SHOT = Path(os.environ.get("UTA_OUT") or Path(__file__).resolve().parent / "out") \
    / "pager_row.png"

READ = r"""
(() => {
  const box = document.querySelector("[data-uta-pager-box]");
  if (!box) return { error: "no pager row" };
  const r = box.getBoundingClientRect();
  const kids = [...box.children].map((el) => ({
    tag: el.tagName,
    text: (el.textContent || "").trim(),
    here: el.hasAttribute("data-uta-here"),
    to: el.getAttribute("data-uta-page-to"),
    current: el.getAttribute("aria-current"),
  }));
  const arts = [...document.querySelectorAll("main article")];
  return {
    boxes: document.querySelectorAll("[data-uta-pager-box]").length,
    label: box.getAttribute("aria-label"),
    row: kids.map((k) => k.text).join(" "),
    kids,
    inViewport: r.top >= 0 && r.bottom <= innerHeight,
    rect: { x: Math.round(r.left), y: Math.round(r.top),
            w: Math.round(r.width), h: Math.round(r.height) },
    visible: arts.filter((a) => getComputedStyle(a).display !== "none").length,
    mounted: arts.length,
    height: document.documentElement.scrollHeight,
  };
})()
"""


def wake(u, tries=4):
    ext_id = Path.home().joinpath(".uta-chrome-profile/.uta-ext-id").read_text().strip()
    for _ in range(tries):
        try:
            return u.SW()
        except Exception:
            p = u.Tab(f"chrome-extension://{ext_id}/src/options/options.html")
            p.activate()
            time.sleep(2.5)
            p.close()
            time.sleep(1)
    sys.exit("the service worker never started")


def main():
    sw = wake(uta)
    s = sw.defaults()
    s["enabled"]["instagram"]["no_infinite_feed"] = True
    sw.set_settings(s)
    sw.close()

    t = uta.Tab(FEED)
    t.activate()
    t.goto(FEED, settle=True)
    for _ in range(30):
        time.sleep(1)
        if t.ev("document.querySelectorAll('main article').length") > 0:
            break
    time.sleep(3)

    # Scroll to the end so the row is in view, then let it settle.
    for _ in range(4):
        t.ev("window.scrollTo(0, document.documentElement.scrollHeight)")
        time.sleep(1.2)
    time.sleep(2)

    first = t.ev(READ)
    if first.get("error"):
        t.close()
        sys.exit(f"  {first['error']} — nothing to measure")
    print(f"  row: {first['row']!r}")
    print(f"  boxes={first['boxes']} label={first['label']!r} "
          f"visible={first['visible']}/{first['mounted']} h={first['height']}")
    for k in first["kids"]:
        print(f"    {k['tag']:<6} {k['text']!r:<12} to={k['to']} "
              f"here={k['here']} aria-current={k['current']}")

    # A photograph, clipped to the row -- with the rect re-read immediately
    # before the capture and hit-tested. The first version used a rect measured
    # seconds earlier and photographed a post instead: the row moves while the
    # site injects, exactly as the buttons do.
    aim2 = t.ev(r"""
    (() => {
      const box = document.querySelector("[data-uta-pager-box]");
      if (!box) return { error: "no row" };
      box.scrollIntoView({ block: "center", behavior: "instant" });
      const r = box.getBoundingClientRect();
      const cx = Math.round(r.left + r.width / 2);
      const cy = Math.round(r.top + r.height / 2);
      const at = document.elementFromPoint(cx, cy);
      return {
        // Page coordinates, not viewport: `Page.captureScreenshot`'s clip is
        // measured from the document origin. Passing the viewport rect
        // photographed blank page a screenful away.
        x: Math.round(r.left + scrollX), y: Math.round(r.top + scrollY),
        w: Math.round(r.width), h: Math.round(r.height),
        hit: !!at && (at === box || box.contains(at)),
        inViewport: r.top >= 0 && r.bottom <= innerHeight,
      };
    })()
    """)
    r = aim2
    if not aim2.get("error") and aim2["hit"] and aim2["inViewport"] and r["w"] and r["h"]:
        shot = t.t.call("Page.captureScreenshot", {
            "format": "png",
            "clip": {"x": max(0, r["x"] - 20), "y": max(0, r["y"] - 20),
                     "width": r["w"] + 40, "height": r["h"] + 40, "scale": 2},
            "captureBeyondViewport": False,
        })
        SHOT.write_bytes(base64.b64decode(shot["data"]))
        print(f"\n  photographed to {SHOT}")
    else:
        print(f"\n  refusing to photograph: {json.dumps(aim2)}")

    # Press "2" if it is there, and see where it lands.
    aim = t.ev(r"""
    (() => {
      const box = document.querySelector("[data-uta-pager-box]");
      const two = [...box.querySelectorAll("button[data-uta-page-to]")]
        .find((b) => b.textContent.trim() === "2");
      if (!two) return { error: "no page two in the row" };
      two.scrollIntoView({ block: "center", behavior: "instant" });
      const r = two.getBoundingClientRect();
      const x = Math.round(r.left + r.width / 2);
      const y = Math.round(r.top + r.height / 2);
      const at = document.elementFromPoint(x, y);
      return { x, y, hit: !!at && (at === two || two.contains(at)) };
    })()
    """)
    if aim.get("error"):
        print(f"\n  {aim['error']}")
    elif not aim["hit"]:
        print("\n  the point is not on the number — refusing to click blind")
    else:
        t.click_at(aim["x"], aim["y"])
        time.sleep(3)
        after = t.ev(READ)
        print(f"\n  after pressing 2: row={after.get('row')!r} "
              f"visible={after.get('visible')}/{after.get('mounted')} "
              f"h={after.get('height')}")
        here = [k for k in (after.get("kids") or []) if k["here"]]
        print(f"  the page in ink is now: {here[0]['text'] if here else 'none'}")
    t.close()


if __name__ == "__main__":
    main()
