"""Round 4: does the Validate report call the row off while it is drawing?

An adversarial pass claimed probe.js computes its enabled count off the raw
stored map rather than through E.isOn, so a default install reads
"0 control(s) switched on" while the always-on row is drawing and has made its
request. Measured here against the live extension rather than reasoned about:
the engine's two counts side by side, and the strings the two reader-facing
renderers actually produce.

Usage: python3 -I tools/uat/r4_probe_count.py   (from extension/)
"""

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import uta  # noqa: E402

EXT = uta.ext_id()

# The packs are fetched, not held on a global: `UTAStore.loadPacks()` is the one
# loader, and reading a `window.UTAPacks` that never existed reported "no
# instagram pack" and measured nothing.
JS = r"""
(async () => {
  const E = window.UTAEngine;
  if (!E) return { error: "no engine on the options page" };
  const packs = await window.UTAStore.loadPacks();
  const pack = [].concat(packs).find((p) => p && p.app === "instagram");
  if (!pack) return { error: "no instagram pack" };
  const on = {};           /* a default install: nothing stored */
  const raw = pack.controls.filter((c) => on[c.id]).length;
  const live = pack.controls.filter((c) => E.isOn(c, on)).length;
  const beh = E.behavioursFor(pack, on, "/");
  /* What the report itself says, from the one definition the report uses. */
  const report = window.UTAProbe(pack, "/", on);
  return {
    rawMapCount: raw,
    isOnCount: live,
    reportEnabledCount: report.enabledCount,
    alwaysOn: pack.controls.filter((c) => c.alwaysOn === true).map((c) => c.id),
    storiesRows: (beh.storiesRows || []).length,
  };
})()
"""


def main():
    t = uta.Tab("chrome-extension://%s/src/options/options.html" % EXT)
    try:
        t.activate()
        import time
        time.sleep(3)
        print(json.dumps(t.ev(JS), indent=1))
        # What the reader actually reads: the rendered Validate / diagnostics text.
        txt = t.ev("""(() => {
          const grab = (sel) => [...document.querySelectorAll(sel)]
            .map((e) => (e.textContent || "").trim()).filter(Boolean);
          const body = document.body.innerText || "";
          return {
            mentionsSwitchedOn: (body.match(/[0-9]+ control\\(s\\) switched on/g)
              || []),
            mentionsNothingEnabled: /\\(nothing enabled\\)/.test(body),
            enabledLines: (body.match(/[A-Za-z]+: [0-9]+ enabled/g) || []),
          };
        })()""")
        print("rendered on the options page as loaded:", json.dumps(txt))
    finally:
        t.close()


main()
