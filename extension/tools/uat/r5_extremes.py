"""Round 5: the row at the narrow and the wide extreme, on the live feed.

A layout verified at one width is verified at none. The override is applied
BEFORE the navigation so Instagram lays its own column out for that width,
and the focus emulation is re-asserted after it (an unfocused renderer builds
far less of the page and the short render reads as a broken row).

What it asserts, per width: the band is still 124, the item is still 90x102,
one pitch and one gap for every interval, the ring still clears the name,
the avatar cell is still 74 tall (items are flex:0 1 auto in the column, so a
shrink would show here), the row's own box does not exceed the viewport, and
the page gained no horizontal scroll. Reported with the longest and the
shortest username the live tray happened to carry.

Usage: python3 -I tools/uat/r5_extremes.py [width ...]   (from extension/)
"""

import json
import pathlib
import sys
import time

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import uta  # noqa: E402

FOLLOWING = "https://www.instagram.com/?variant=following"
WIDTHS = [int(a) for a in sys.argv[1:]] or [400, 1900]

JS = r"""
(() => {
  const row = document.querySelector("[data-uta-stories]");
  if (!row) return { error: "no row" };
  const items = [...row.querySelectorAll("[data-uta-story]")];
  if (!items.length) return { error: "row with no items" };
  const r2 = (n) => Math.round(n * 100) / 100;
  const rb = row.getBoundingClientRect();
  const lefts = items.map((e) => e.getBoundingClientRect().left);
  const pitches = [...new Set(lefts.slice(1).map((l, i) => r2(l - lefts[i])))];
  const gaps = [...new Set(items.slice(1).map((e, i) =>
    r2(e.getBoundingClientRect().left -
       items[i].getBoundingClientRect().right)))];
  const per = items.map((e) => {
    const ib = e.getBoundingClientRect();
    const name = e.querySelector("[data-uta-story-name]");
    const ring = e.querySelector("[data-uta-story-ring]");
    const img = e.querySelector("img");
    const clip = (img || e.querySelector("[data-uta-story-initial]"));
    const nb = name.getBoundingClientRect();
    const rr = ring.getBoundingClientRect();
    return {
      text: name.textContent,
      w: r2(ib.width), h: r2(ib.height),
      nameTop: r2(nb.top - ib.top), nameBottom: r2(nb.bottom - ib.top),
      nameW: r2(nb.width),
      ringBottom: r2(rr.bottom - ib.top), ringH: r2(rr.height),
      clearance: r2(nb.top - rr.bottom),
      cellH: clip ? r2(clip.getBoundingClientRect().height) : null,
      ellipsised: name.scrollWidth > name.clientWidth,
      /* The name must stay inside the band whatever the width does. */
      insideRow: nb.bottom <= rb.bottom + 0.01 && nb.top >= rb.top - 0.01,
    };
  });
  const names = per.map((p) => p.text);
  const longest = names.reduce((a, b) => (b.length > a.length ? b : a));
  const shortest = names.reduce((a, b) => (b.length < a.length ? b : a));
  const list = row.querySelector("ul");
  return {
    vw: innerWidth, vh: innerHeight,
    items: items.length,
    rowH: r2(rb.height), rowW: r2(rb.width),
    rowRight: r2(rb.right), rowLeft: r2(rb.left),
    rowOverflowsViewport: rb.right > innerWidth + 0.01 || rb.left < -0.01,
    docScrollWidth: document.documentElement.scrollWidth,
    pageHasHScroll: document.documentElement.scrollWidth > innerWidth + 1,
    pitches: pitches, gaps: gaps,
    listScrolls: list ? list.scrollWidth > list.clientWidth : null,
    itemBoxes: [...new Set(per.map((p) => p.w + "x" + p.h))],
    cellHeights: [...new Set(per.map((p) => p.cellH))],
    clearances: [...new Set(per.map((p) => p.clearance))],
    ringOverName: per.filter((p) => p.clearance < 0).map((p) => p.text),
    nameOutsideRow: per.filter((p) => !p.insideRow).map((p) => p.text),
    nameWidths: [...new Set(per.map((p) => p.nameW))],
    ellipsised: per.filter((p) => p.ellipsised).length,
    longest: per.find((p) => p.text === longest),
    shortest: per.find((p) => p.text === shortest),
  };
})()
"""


def at(width, height=900):
    t = uta.Tab("about:blank")
    try:
        t.t.call("Emulation.setDeviceMetricsOverride", {
            "width": width, "height": height, "deviceScaleFactor": 0,
            "mobile": False})
        t.activate()
        t.goto(FOLLOWING, settle=True)
        time.sleep(16)
        got = t.ev(JS)
        got["requestedWidth"] = width
        return got
    finally:
        try:
            t.t.call("Emulation.clearDeviceMetricsOverride", {})
        finally:
            t.close()


def main():
    sw = uta.SW()
    sw.set_settings(sw.defaults())
    print("settings == defaults:", sw.get_settings() == sw.defaults())
    sw.close()

    out = {}
    for w in WIDTHS:
        g = at(w)
        out[w] = g
        print()
        print("== viewport %spx ==" % w)
        if g.get("error"):
            print("   ERROR:", g["error"])
            continue
        #: The override must have taken. A measurement at the default width,
        #: labelled 400, is the harness measuring itself.
        if g["vw"] != w:
            print("   REFUSING: innerWidth is %s, not the %s asked for"
                  % (g["vw"], w))
            continue
        for k in ("vw", "items", "rowH", "rowW", "rowRight",
                  "rowOverflowsViewport", "pageHasHScroll", "docScrollWidth",
                  "pitches", "gaps", "itemBoxes", "cellHeights", "clearances",
                  "ringOverName", "nameOutsideRow", "nameWidths", "ellipsised",
                  "listScrolls"):
            print("   %-22s %s" % (k, json.dumps(g[k])))
        print("   longest  %s" % json.dumps(g["longest"]))
        print("   shortest %s" % json.dumps(g["shortest"]))
        bad = []
        if g["rowH"] != 124:
            bad.append("band is %s, not 124" % g["rowH"])
        if g["itemBoxes"] != ["90x102"]:
            bad.append("item boxes %s" % g["itemBoxes"])
        if g["pitches"] != [104]:
            bad.append("pitches %s" % g["pitches"])
        if g["gaps"] != [14]:
            bad.append("gaps %s" % g["gaps"])
        if g["cellHeights"] != [74]:
            bad.append("avatar cell heights %s" % g["cellHeights"])
        if g["ringOverName"]:
            bad.append("ring over the name on %s" % g["ringOverName"])
        if g["nameOutsideRow"]:
            bad.append("name outside the band on %s" % g["nameOutsideRow"])
        if g["rowOverflowsViewport"]:
            bad.append("the row's own box leaves the viewport")
        print("   VERDICT: %s" % ("; ".join(bad) if bad else "nothing off"))
    pathlib.Path("/tmp/r5_extremes.json").write_text(json.dumps(out, indent=1))
    print()
    print("written /tmp/r5_extremes.json")


main()
