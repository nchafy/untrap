"""Round 5: with defaults, what do the reader-facing reports say is on?

Three renderers, each with its own copy of the question:
  1. the Validate panel on an open Instagram tab (options.js runValidate)
  2. the popup's own control list
  3. the Run sweep header ("<pack>: N enabled"), evaluated from the SAME
     expression options.js:448 uses, rather than by opening 23 pages

And the Strict case, because `probe()` computes `suppressed` and then ignores
it when it builds `conflicts`: a conflict can be announced for a control the
next line of the same report calls switched off.

Usage: python3 -I tools/uat/r5_report.py   (from extension/)
"""

import json
import pathlib
import sys
import time

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import uta  # noqa: E402

EXT = (pathlib.Path.home() / ".uta-chrome-profile/.uta-ext-id").read_text().strip()
FOLLOWING = "https://www.instagram.com/?variant=following"
ROW = "stories_row_following"

VALIDATE_JS = r"""
(async () => {
  const $ = (id) => document.getElementById(id);
  const tab = [...document.querySelectorAll("#tabs button")]
    .find((b) => b.dataset.app === "validate");
  if (!tab) return { error: "no validate tab button" };
  tab.click();
  await new Promise((r) => setTimeout(r, 400));
  /* Pick the Instagram tab the panel found, not whatever happened to be
   * chosen: a report rendered for a different tab answers a different
   * question. */
  const pick = [...document.querySelectorAll("#validateTabs button")]
    .find((b) => /instagram/i.test(b.textContent));
  if (pick) pick.click(); else $("runValidate").click();
  await new Promise((r) => setTimeout(r, 2500));
  const out = $("validateOut");
  /* The "N control(s) switched on" line is in the COPIED diagnostics, not in
   * the panel, so the copy is what has to be read. Reading the clipboard needs
   * a permission prompt, and the button's handler writes it, so the write is
   * intercepted instead. */
  let copied = null;
  const real = navigator.clipboard.writeText.bind(navigator.clipboard);
  navigator.clipboard.writeText = async (t) => { copied = t; return real(t); };
  $("copyValidate").click();
  await new Promise((r) => setTimeout(r, 1500));
  return {
    where: ($("validateWhere").textContent || "").trim(),
    rows: [...out.querySelectorAll("li")]
      .map((li) => li.textContent.replace(/\s+/g, " ").trim()),
    copiedLines: copied
      ? copied.split("\n").filter(
          (l) => /switched on|enabled|CONFLICT|stories/i.test(l))
      : null,
  };
})()
"""

#: The sweep header, from the expression the sweep itself uses. Running the
#: real sweep would open 23 signed-in pages, one of them the Following feed,
#: which is the request this line claims nothing made.
SWEEP_LINE_JS = r"""
(async () => {
  const settings = await window.UTAStore.loadSettings();
  const packs = [].concat(await window.UTAStore.loadPacks());
  const E = window.UTAEngine;
  return packs.map((pack) => {
    const stored = settings.enabled[pack.app] || {};
    const raw = Object.entries(stored).filter(([, v]) => v).map(([k]) => k);
    const live = pack.controls.filter((c) => E.isOn(c, stored)).map((c) => c.id);
    return {
      pack: pack.label,
      sweepHeader: `${pack.label}: ${raw.length} enabled` +
        (raw.length ? " — " + raw.join(", ") : ""),
      throughIsOn: live,
    };
  });
})()
"""

POPUP_JS = r"""
(() => {
  const rows = [...document.querySelectorAll("li")];
  const find = (needle) => rows.find(
    (li) => (li.textContent || "").toLowerCase().includes(needle));
  const text = (li) => li ? li.textContent.replace(/\s+/g, " ").trim() : null;
  return {
    listed: rows.length,
    row: text(find("a stories row on the following feed")),
    hide: text(find("hide the stories tray")),
    anySwitchedOnSummary: [...document.querySelectorAll("p,div,span")]
      .map((e) => (e.textContent || "").trim())
      .filter((t) => /switched on|nothing|always on/i.test(t) && t.length < 200)
      .slice(0, 6),
  };
})()
"""

STRICT_JS = r"""
(async () => {
  const E = window.UTAEngine;
  const packs = [].concat(await window.UTAStore.loadPacks());
  const pack = packs.find((p) => p && p.app === "instagram");
  const strict = E.presetState(pack, "strict");
  const r = window.UTAProbe(pack, "/", strict);
  const row = (r.controls || r.rows || []).find((c) => c.id === "%s");
  return {
    suppressed: [...E.suppressedIds(pack, strict, "/")],
    conflicts: (r.conflicts || []).map((c) => c.labels.join("  +  ")),
    enabledCount: r.enabledCount,
    rowState: row ? { state: row.state, on: row.on, note: row.note } : null,
  };
})()
""" % ROW


def page(path):
    t = uta.Tab("chrome-extension://%s/%s" % (EXT, path))
    t.activate()
    time.sleep(2.5)
    return t


def main():
    sw = uta.SW()
    sw.set_settings(sw.defaults())
    print("settings == defaults:", sw.get_settings() == sw.defaults())
    sw.close()

    feed = uta.Tab("about:blank")
    feed.activate()
    feed.goto(FOLLOWING, settle=True)
    time.sleep(14)
    drawn = feed.ev("""(() => {
      const r = document.querySelector("[data-uta-stories]");
      return { row: !!r,
               items: r ? r.querySelectorAll("[data-uta-story]").length : 0 };
    })()""")
    print("the row on that tab while the reports are read:", json.dumps(drawn))
    if not drawn["row"]:
        raise SystemExit("no row on the feed tab -- the reports would be "
                         "answering a question about a page with no row")

    opts = page("src/options/options.html")
    try:
        val = opts.ev(VALIDATE_JS)
        print()
        print("== VALIDATE PANEL, defaults ==")
        print("where:", val.get("where"))
        for line in val.get("rows", []):
            print("   ", line)
        print("   -- lines in the COPIED diagnostics that name what is on:")
        for line in val.get("copiedLines") or ["(nothing copied)"]:
            print("     ", line)
        print()
        print("== RUN SWEEP HEADER, defaults ==")
        for p in opts.ev(SWEEP_LINE_JS):
            print("   %-40s   through E.isOn: %s"
                  % (p["sweepHeader"], p["throughIsOn"]))
        print()
        print("== STRICT, the same report ==")
        print("   ", json.dumps(opts.ev(STRICT_JS), indent=1))
    finally:
        opts.close()

    pop = page("src/popup/popup.html")
    try:
        pop.ev("""(()=>{const b=[...document.querySelectorAll('#tabs button')]
          .find(x=>x.dataset.app==='instagram'); if(b) b.click();})()""")
        time.sleep(1.2)
        print()
        print("== POPUP, defaults ==")
        print(json.dumps(pop.ev(POPUP_JS), indent=1))
    finally:
        pop.close()
    feed.close()

    sw = uta.SW()
    sw.set_settings(sw.defaults())
    print()
    print("restored, settings == defaults:", sw.get_settings() == sw.defaults())
    sw.close()


main()
