#!/usr/bin/env python3
"""Do the popup and the options page show a reader the same thing?

Reported 2026-12-06: they were out of sync. The options page had been trimmed to
one row per decision and the popup had not — 17 rows against 23 for YouTube —
and whichever a reader looked at last was the one they believed.

Both pages are the extension's own, so this touches no site and makes no
authenticated request. It reads each one's rendered rows per app and compares
the labels.

Usage: python3 -I tools/uat/ui_in_sync.py
"""
import json
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import uta  # noqa: E402

APPS = ["youtube", "reddit", "linkedin", "instagram"]

READ = r"""
(() => {
  const rows = [...document.querySelectorAll("#controls li")];
  return JSON.stringify({
    rows: rows.length,
    /* The label a reader reads, and the operator badges, separately.
     *
     * The two pages nest them differently — the options page puts the badge
     * INSIDE `.nm`, the popup beside it — so reading `.nm` alone compared a
     * label against a label-with-badges and reported every row as different.
     * The badges are read from their own elements instead. */
    labels: rows.map((li) => {
      const nm = li.querySelector(".nm");
      let text = nm ? nm.textContent : "";
      for (const op of li.querySelectorAll(".op")) {
        text = text.replace(op.textContent, "");
      }
      return text.replace(/\s+/g, " ").trim();
    }),
    ops: rows.map((li) => [...li.querySelectorAll(".op")]
      .map((o) => o.textContent.trim()).join("+")),
    groups: rows.filter((li) => li.querySelector("[data-group]")).length,
    noSwitch: rows.filter((li) => !li.querySelector("input")).length,
  });
})()
"""


def read_page(url, label):
    page = uta.Tab(url)
    page.activate()
    time.sleep(3.5)
    out = {}
    try:
        for app in APPS:
            page.ev("document.querySelector('#tabs button[data-app="
                    + json.dumps(app) + "]').click()")
            time.sleep(1.2)
            out[app] = json.loads(page.ev(READ))
    finally:
        page.close()
    print(f"  {label}: " + ", ".join(
        f"{a}={out[a]['rows']}" for a in APPS))
    return out


def main():
    ext = Path.home().joinpath(".uta-chrome-profile/.uta-ext-id").read_text().strip()
    options = read_page(f"chrome-extension://{ext}/src/options/options.html",
                        "options page")
    popup = read_page(f"chrome-extension://{ext}/src/popup/popup.html",
                      "popup      ")

    bad = []
    for app in APPS:
        o, p = options[app], popup[app]
        if o["rows"] != p["rows"]:
            bad.append(f"{app}: options shows {o['rows']} rows, the popup "
                       f"shows {p['rows']}")
            continue
        #: Same rows AND the same labels, in the same order. Equal counts with
        #: different lists would be worse than a different count, because
        #: nothing would look wrong.
        if o["labels"] != p["labels"]:
            diff = [f"{a!r} vs {b!r}" for a, b in zip(o["labels"], p["labels"])
                    if a != b]
            bad.append(f"{app}: same number of rows, different labels: "
                       + "; ".join(diff[:3]))
        #: And the same operators behind each switch, which is the other half
        #: of what the row tells a reader.
        if o["ops"] != p["ops"]:
            diff = [f"{a!r} vs {b!r}" for a, b in zip(o["ops"], p["ops"]) if a != b]
            bad.append(f"{app}: the operator badges differ: " + "; ".join(diff[:3]))
        if o["groups"] != p["groups"]:
            bad.append(f"{app}: options has {o['groups']} grouped rows, the "
                       f"popup has {p['groups']}")
        if p["noSwitch"]:
            bad.append(f"{app}: the popup has {p['noSwitch']} row(s) with no "
                       f"switch")

    print("\n  ---- verdict ----")
    if bad:
        for b in bad:
            print(f"  BAD: {b}")
    else:
        rows = ", ".join(f"{a}={options[a]['rows']}" for a in APPS)
        print(f"  both pages show the same switches, in the same order: {rows}")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
