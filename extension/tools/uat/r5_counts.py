"""Round 5: the band with ONE story in it, and with many.

The live tray's length is Instagram's to choose -- it returned 20 and 21 items
in this session -- so the one-item and the twenty-five-item cases are reached
by deleting and cloning the row's own items in place. That measures the CSS
the row ships, not the builder's output for those counts: the builder's own
output is measured at five items by test/stories.test.html and at 20 live.
Stated so it is not read as more than it is.

What must hold at every count and both widths: the band stays 124, the item
box stays 90x102, the pitch stays 104 with a 14px gap wherever there are two
items to measure, and the ring keeps clearing the name.

Usage: python3 -I tools/uat/r5_counts.py   (from extension/)
"""

import json
import pathlib
import sys
import time

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import uta  # noqa: E402

JS = (HERE / "r5_extremes.py").read_text().split('JS = r"""')[1].split('"""')[0]

TO_ONE = r"""
(() => {
  const list = document.querySelector("[data-uta-stories] ul");
  if (!list) return { error: "no list" };
  const kept = list.children[0];
  while (list.children.length > 1) list.lastElementChild.remove();
  return { items: list.children.length, kept: kept.textContent };
})()
"""

TO_N = r"""
((n) => {
  const list = document.querySelector("[data-uta-stories] ul");
  if (!list) return { error: "no list" };
  const seed = list.children[0];
  while (list.children.length < n)
    list.appendChild(seed.cloneNode(true));
  return { items: list.children.length };
})(%d)
"""


def main():
    sw = uta.SW()
    sw.set_settings(sw.defaults())
    print("settings == defaults:", sw.get_settings() == sw.defaults())
    sw.close()

    out = {}
    for width in (400, 1900):
        t = uta.Tab("about:blank")
        try:
            t.t.call("Emulation.setDeviceMetricsOverride", {
                "width": width, "height": 900, "deviceScaleFactor": 0,
                "mobile": False})
            t.activate()
            t.goto("https://www.instagram.com/?variant=following", settle=True)
            time.sleep(16)
            live = t.ev(JS)
            if live.get("error"):
                print("%spx: %s" % (width, live["error"]))
                continue
            if live["vw"] != width:
                print("%spx: REFUSING, innerWidth is %s" % (width, live["vw"]))
                continue
            print()
            print("== %spx, as Instagram served it: %s items ==" % (width, live["items"]))
            report(live)
            print("   one story:", json.dumps(t.ev(TO_ONE)))
            time.sleep(0.4)
            one = t.ev(JS)
            report(one)
            print("   many:", json.dumps(t.ev(TO_N % 25)))
            time.sleep(0.4)
            many = t.ev(JS)
            report(many)
            out[width] = {"live": live, "one": one, "many": many}
        finally:
            try:
                t.t.call("Emulation.clearDeviceMetricsOverride", {})
            finally:
                t.close()
    pathlib.Path("/tmp/r5_counts.json").write_text(json.dumps(out, indent=1))
    print()
    print("written /tmp/r5_counts.json")


def report(g):
    bad = []
    if g["rowH"] != 124:
        bad.append("band %s" % g["rowH"])
    if g["itemBoxes"] != ["90x102"]:
        bad.append("item boxes %s" % g["itemBoxes"])
    #: One item has no interval, so an empty pitch list is correct there and an
    #: empty one with two items present is not.
    if g["items"] > 1 and (g["pitches"] != [104] or g["gaps"] != [14]):
        bad.append("pitch %s gap %s" % (g["pitches"], g["gaps"]))
    if g["items"] == 1 and (g["pitches"] or g["gaps"]):
        bad.append("one item reported intervals %s/%s"
                   % (g["pitches"], g["gaps"]))
    if g["ringOverName"]:
        bad.append("ring over the name")
    if g["nameOutsideRow"]:
        bad.append("name outside the band")
    if g["rowOverflowsViewport"]:
        bad.append("row leaves the viewport")
    print("      items=%-3s band=%-5s boxes=%-10s pitch=%-7s gap=%-6s "
          "clearances=%-8s scrolls=%-5s  %s"
          % (g["items"], g["rowH"], json.dumps(g["itemBoxes"]),
             json.dumps(g["pitches"]), json.dumps(g["gaps"]),
             json.dumps(g["clearances"]), g["listScrolls"],
             "; ".join(bad) if bad else "nothing off"))


main()
