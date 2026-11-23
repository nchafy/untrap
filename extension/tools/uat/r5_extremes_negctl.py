"""The negative control for r5_extremes.py: break the row on the live page and
confirm the same query reports it.

A check that reports success has to be shown capable of failing. This injects
a page stylesheet that removes the inter-item gap and pulls the name 12px UP
into the ring, then re-runs r5_extremes.py's own query: the gap must read 0
instead of 14 and the ring must read as overlapping the name. Pushing the name
DOWN instead does not red it -- the clearance only grows -- which is why the
sign is stated here.

Usage: python3 -I tools/uat/r5_extremes_negctl.py   (from extension/)
"""

import pathlib
import sys
import time

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import uta  # noqa: E402

#: The one query, read out of the script it belongs to, so this cannot drift
#: into measuring something else.
JS = (HERE / "r5_extremes.py").read_text().split('JS = r"""')[1].split('"""')[0]
KEYS = ("rowH", "pitches", "gaps", "clearances", "cellHeights", "ringOverName",
        "nameOutsideRow")

BREAK_JS = r"""
(() => {
  const s = document.createElement("style");
  s.textContent = "[data-uta-stories] ul{gap:0 !important}" +
    "[data-uta-story] [data-uta-story-name]{margin-top:-12px !important}";
  document.head.appendChild(s);
  return true;
})()
"""


def main():
    t = uta.Tab("about:blank")
    try:
        t.activate()
        t.goto("https://www.instagram.com/?variant=following", settle=True)
        time.sleep(16)
        before = t.ev(JS)
        if before.get("error"):
            raise SystemExit("no row to break: %s" % before["error"])
        print("before:", {k: before[k] for k in KEYS})
        t.ev(BREAK_JS)
        time.sleep(0.8)
        after = t.ev(JS)
        print("after :", {k: after[k] for k in KEYS})
        went_red = (after["gaps"] != before["gaps"]
                    and after["ringOverName"] and not before["ringOverName"])
        print("the assertions went red when the row was broken:", went_red)
        if not went_red:
            raise SystemExit("the query did NOT notice a broken row -- "
                             "r5_extremes.py proves nothing")
    finally:
        t.close()


main()
