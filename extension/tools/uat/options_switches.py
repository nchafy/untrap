#!/usr/bin/env python3
"""What the options page actually shows a reader, per app.

The suite asserts the counts from the rule packs. This reads the rendered page,
because a passing suite and a working interface are different claims: a row that
renders with no switch, or a group whose label is blank, or a network disclosure
dropped on the way into a group row, would all pass the engine's checks.

Usage: python3 -I tools/uat/options_switches.py
"""
import json
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import uta  # noqa: E402

WANTED = {"youtube": 17, "instagram": 16, "linkedin": 13}

READ = r"""
(() => {
  const rows = [...document.querySelectorAll("#controls li")];
  return JSON.stringify({
    rows: rows.length,
    groups: rows.filter((li) => li.querySelector("[data-group]")).length,
    singles: rows.filter((li) => li.querySelector("[data-id]")).length,
    noSwitch: rows.filter((li) => !li.querySelector("input")).length,
    blank: rows.filter((li) => {
      const nm = li.querySelector(".nm");
      //: The label with the operator badges stripped, which is what a reader
      //: actually reads.
      const text = nm ? nm.textContent.replace(/\b(HIDE|LIMIT|DEGRADE|UNCOUNT|DISABLE|REDIRECT|ADD)\b/g, "").trim() : "";
      return !text;
    }).length,
    discloses: rows.filter((li) => li.querySelector("[data-net]")).length,
    labels: rows.map((li) => ((li.querySelector(".nm") || {}).textContent || "")
      .replace(/\s+/g, " ").trim()),
  });
})()
"""


def main():
    ext = Path.home().joinpath(".uta-chrome-profile/.uta-ext-id").read_text().strip()
    p = uta.Tab(f"chrome-extension://{ext}/src/options/options.html")
    p.activate()
    time.sleep(4)
    ver = p.ev("chrome.runtime.getManifest().version")
    print(f"  options page, build {ver}")

    bad = []
    try:
        for app, want in WANTED.items():
            p.ev("document.querySelector('#tabs button[data-app=" + json.dumps(app)
                 + "]').click()")
            time.sleep(1.4)
            r = json.loads(p.ev(READ))
            print(f"\n  == {app}: {r['rows']} rows "
                  f"({r['groups']} grouped, {r['singles']} single, "
                  f"{r['noSwitch']} with no switch, "
                  f"{r['discloses']} disclosing a request) ==")
            for i, l in enumerate(r["labels"], 1):
                print(f"    {i:2d} {l[:74]}")
            if r["rows"] != want:
                bad.append(f"{app}: {r['rows']} rows, expected {want}")
            if r["groups"] + r["singles"] != r["rows"]:
                bad.append(f"{app}: {r['rows']} rows but "
                           f"{r['groups'] + r['singles']} carry a switch")
            if r["noSwitch"]:
                bad.append(f"{app}: {r['noSwitch']} row(s) render with no "
                           f"switch at all")
            if r["blank"]:
                bad.append(f"{app}: {r['blank']} row(s) have no label")
            #: Instagram is the only pack with a networked control, and the
            #: reader must meet that where they decide.
            if app == "instagram" and r["discloses"] < 1:
                bad.append("instagram: the networked control's sentence is not "
                           "rendered anywhere")
    finally:
        p.close()
    return bad


if __name__ == "__main__":
    out = main()
    print("\n  ---- verdict ----")
    if out:
        for b in out:
            print(f"  BAD: {b}")
    else:
        print("  every app shows the switches it should, each with a label and "
              "a switch")
    sys.exit(1 if out else 0)
