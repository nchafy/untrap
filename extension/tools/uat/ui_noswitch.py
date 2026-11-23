#!/usr/bin/env python3
"""Does either UI draw a switch for the control that has none?

Both UIs hold their own copy of the control list, so both can forget this
separately. Measured in the extension's own pages, which is the only place they
render at all.

Usage: python3 -I tools/uat/ui_noswitch.py   (from extension/)
"""
import json
import pathlib
import sys
import time

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import uta  # noqa: E402

EXT_ID = (pathlib.Path.home() / ".uta-chrome-profile/.uta-ext-id").read_text().strip()
ROW = "stories_row_following"
HIDE = "hide_stories_tray"

JS = r"""
((rowId, hideId) => {
  const rows = [...document.querySelectorAll("li")];
  const find = (id) =>
    rows.find((li) => (li.textContent || "").includes(id) ||
      li.querySelector(`[data-id="${id}"]`)) || null;
  const byLabel = (needle) =>
    rows.find((li) => (li.textContent || "").toLowerCase().includes(needle)) || null;
  const row = byLabel("a stories row on the following feed");
  const hide = byLabel("hide the stories tray");
  const read = (li) => li ? {
    text: li.textContent.replace(/\s+/g, " ").trim(),
    checkboxes: li.querySelectorAll('input[type="checkbox"]').length,
    ids: [...li.querySelectorAll("input")].map((i) => i.dataset.id),
    always: li.querySelectorAll(".always").length,
  } : null;
  return {
    listed: rows.length,
    row: read(row),
    hide: read(hide),
    anyRowCheckbox: !!document.querySelector(`input[data-id="${rowId}"]`),
    hideCheckbox: !!document.querySelector(`input[data-id="${hideId}"]`),
  };
})("%s", "%s")
""" % (ROW, HIDE)


def read_page(path, click_instagram):
    t = uta.Tab(f"chrome-extension://{EXT_ID}/{path}")
    try:
        t.activate()
        time.sleep(2.0)
        if click_instagram:
            t.ev("""(()=>{const b=[...document.querySelectorAll('#tabs button')]
              .find(x=>x.dataset.app==='instagram'); if(b) b.click();})()""")
            time.sleep(1.2)
        return t.ev(JS)
    finally:
        t.close()


def main():
    s = uta.SW()
    s.set_settings(s.defaults())
    s.close()
    bad = 0
    for path in ("src/options/options.html", "src/popup/popup.html"):
        got = read_page(path, True)
        print(f"— {path}")
        print("  " + json.dumps(got, indent=2).replace("\n", "\n  "))
        row = got.get("row") or {}
        if got.get("anyRowCheckbox") or row.get("checkboxes"):
            print("  FAILED: it drew a checkbox for a control with no setting")
            bad += 1
        if not row.get("always"):
            print("  FAILED: it did not mark the control as always on")
            bad += 1
        if "Turn it off with" not in (row.get("text") or ""):
            print("  FAILED: it does not name the switch that turns it off")
            bad += 1
        if not got.get("hideCheckbox"):
            print("  FAILED: the off switch itself has no checkbox")
            bad += 1
        if bad == 0:
            print("  PASS: no switch, marked always on, off switch named and tickable")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
