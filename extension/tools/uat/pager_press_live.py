#!/usr/bin/env python3
"""Does ONE press of Next advance, and does the row keep a page in ink?

Both reports came from YouTube's home feed: the press took two goes, and after
it nothing in the row was highlighted. The cause was the pointer moving before
the fetch, so a press with no load behind it left the reader on a page the row
had never drawn.

Pressed once per step, and after each press: which page the pointer is on, which
number is in ink, and whether the two agree. A press that does not move the
pointer is reported as such rather than retried, because retrying is the bug.

Usage: python3 -I tools/uat/pager_press_live.py [youtube|instagram] [presses]
"""
import json
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import uta  # noqa: E402

SITE = (sys.argv[1] if len(sys.argv) > 1 else "youtube").lower()
PRESSES = int(sys.argv[2]) if len(sys.argv) > 2 else 4

WHERE = {
    "youtube": ("https://www.youtube.com/", "youtube", "no_infinite_home"),
    "instagram": ("https://www.instagram.com/?variant=following", "instagram",
                  "no_infinite_feed"),
}
if SITE not in WHERE:
    sys.exit(f"usage: pager_press_live.py [{'|'.join(WHERE)}] [presses]")
URL, APP, CONTROL = WHERE[SITE]

READ = r"""
(() => {
  const box = document.querySelector("[data-uta-pager-box]");
  if (!box) return { error: "no pager row" };
  const ink = box.querySelector("[data-uta-here]");
  const nums = [...box.querySelectorAll("[data-uta-page-to]")]
    .map((e) => e.textContent.trim());
  let s = {};
  try {
    s = JSON.parse(document.documentElement.getAttribute("data-uta-pager-state") || "{}");
  } catch {}
  const mine = Object.values(s)[0] || {};
  const arts = [...document.querySelectorAll(%s)];
  return {
    row: [...box.children].map((e) => e.textContent.trim()).join(" "),
    numbers: nums.join(","),
    ink: ink ? ink.textContent.trim() : null,
    pointer: mine.pages,
    batches: mine.batches,
    visible: arts.filter((a) => getComputedStyle(a).display !== "none").length,
    mounted: arts.length,
  };
})()
"""

AIM_NEXT = r"""
(() => {
  const box = document.querySelector("[data-uta-pager-box]");
  const next = box && box.querySelector("[data-uta-pager]");
  if (!next) return { error: "no Next button in the row" };
  next.scrollIntoView({ block: "center", behavior: "instant" });
  const r = next.getBoundingClientRect();
  const x = Math.round(r.left + r.width / 2);
  const y = Math.round(r.top + r.height / 2);
  const at = document.elementFromPoint(x, y);
  return { x, y, hit: !!at && (at === next || next.contains(at)) };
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
    item = ("ytd-rich-item-renderer" if SITE == "youtube" else "main article")
    read = READ % json.dumps(item)

    sw = wake(uta)
    s = sw.defaults()
    s["enabled"][APP][CONTROL] = True
    sw.set_settings(s)
    got = sw.get_settings()["enabled"][APP].get(CONTROL)
    sw.close()
    print(f"  {APP}/{CONTROL} = {got!r}")
    if got is not True:
        sys.exit("the control did not stay on")

    t = uta.Tab(URL)
    t.activate()
    t.goto(URL, settle=True)
    for _ in range(30):
        time.sleep(1)
        if t.ev(f"document.querySelectorAll({json.dumps(item)}).length") > 0:
            break
    time.sleep(4)
    for _ in range(3):
        t.ev("window.scrollTo(0, document.documentElement.scrollHeight)")
        time.sleep(1.5)
    time.sleep(2)

    first = t.ev(read)
    if first.get("error"):
        t.close()
        sys.exit(f"  {first['error']} — nothing to measure")
    print(f"  start: row={first['row']!r} ink={first['ink']} "
          f"pointer={first['pointer']} batches={first['batches']} "
          f"visible={first['visible']}/{first['mounted']}")

    bad = []
    for i in range(PRESSES):
        was = t.ev(read)
        aim = t.ev(AIM_NEXT)
        if aim.get("error"):
            print(f"    press {i + 1}: {aim['error']} — the feed has ended here")
            break
        if not aim["hit"]:
            print(f"    press {i + 1}: the point is not on Next — refusing to click blind")
            break
        t.click_at(aim["x"], aim["y"])
        time.sleep(3.5)
        now = t.ev(read)
        moved = now.get("pointer") != was.get("pointer")
        agrees = now.get("ink") == (str(now.get("pointer")) if now.get("pointer") else None)
        print(f"    press {i + 1}: pointer {was.get('pointer')} -> {now.get('pointer')} "
              f"ink={now.get('ink')} numbers={now.get('numbers')} "
              f"visible={now.get('visible')}/{now.get('mounted')} "
              f"moved={moved} ink_agrees={agrees}")
        # A press that does not move is only our fault if there was somewhere to
        # go. When the site answers with nothing, staying put with the button
        # still there is the documented behaviour, and counting that as a defect
        # would make this script disagree with the product on purpose.
        gained = (now.get("batches") or 0) > (was.get("batches") or 0)
        if not moved and gained:
            bad.append(f"press {i + 1} did not move though a page appeared")
        elif not moved:
            print(f"      (the site answered with nothing: mounted "
                  f"{was.get('mounted')} -> {now.get('mounted')}; staying put "
                  f"is correct)")
        if not agrees:
            bad.append(f"press {i + 1} left ink={now.get('ink')} "
                       f"against pointer={now.get('pointer')}")
    t.close()

    print("\n  ---- verdict ----")
    if bad:
        for b in bad:
            print(f"  BAD: {b}")
        print("\n  one press is not enough, or the row does not highlight the page")
    else:
        print("  every press advanced once, and the row always had that page in ink")


if __name__ == "__main__":
    main()
