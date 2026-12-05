#!/usr/bin/env python3
"""Does pressing one switch really write every control behind it?

The engine's checks assert `setGroup` does. This presses the real checkbox on
the real options page and reads what landed in storage, because the wiring
between them is its own claim: a handler reading the wrong attribute would leave
the switch looking right and the page unchanged.

Usage: python3 -I tools/uat/options_group_toggle.py
"""
import json
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import uta  # noqa: E402

#: The switch to press, and what must land in storage behind it.
APP = "youtube"
GROUP = "no_infinite"
MEMBERS = ["no_infinite_home", "no_infinite_related", "no_infinite_comments",
           "no_shorts_swipe"]


def stored(page, app):
    """The reader's enabled map for one app, straight out of storage."""
    return json.loads(page.ev(
        "(async () => {"
        " const g = await chrome.storage.local.get('settings');"
        " const e = ((g.settings || {}).enabled || {})[" + json.dumps(app) + "] || {};"
        " return JSON.stringify(e); })()"
    ))


def main():
    ext = Path.home().joinpath(".uta-chrome-profile/.uta-ext-id").read_text().strip()
    p = uta.Tab(f"chrome-extension://{ext}/src/options/options.html")
    p.activate()
    time.sleep(4)
    print(f"  options page, build {p.ev('chrome.runtime.getManifest().version')}")

    bad = []
    try:
        p.ev("document.querySelector('#tabs button[data-app="
             + json.dumps(APP) + "]').click()")
        time.sleep(1.4)

        box = ("document.querySelector('#controls input[data-group="
               + json.dumps(GROUP) + "]')")
        if not p.ev(f"!!{box}"):
            return [f"no switch for {GROUP} on the {APP} pane"]

        #: Start from a known place: off.
        if p.ev(f"{box}.checked"):
            p.ev(f"{box}.click()")
            time.sleep(1.2)

        before = stored(p, APP)
        print(f"  before: {[k for k in MEMBERS if before.get(k)] or 'none on'}")

        p.ev(f"{box}.click()")
        time.sleep(1.5)
        after = stored(p, APP)
        on = [k for k in MEMBERS if after.get(k) is True]
        print(f"  after one press: {len(on)} of {len(MEMBERS)} on -> {on}")
        if len(on) != len(MEMBERS):
            bad.append("one press switched on " + str(len(on)) + " of "
                       + str(len(MEMBERS)) + ": "
                       + json.dumps({k: after.get(k) for k in MEMBERS}))
        if not p.ev(f"{box}.checked"):
            bad.append("the switch does not read on after being switched on")

        #: And off again, all of it.
        p.ev(f"{box}.click()")
        time.sleep(1.5)
        cleared = stored(p, APP)
        still = [k for k in MEMBERS if cleared.get(k) is True]
        print(f"  after pressing again: {still or 'none on'}")
        if still:
            bad.append(f"these stayed on: {still}")

        #: A switch with ONE member on must read on. A reader upgrading from
        #: before the group existed may be in exactly that state, and a switch
        #: reading off while something applies to the page would be a lie.
        p.ev("(async () => {"
             " const g = await chrome.storage.local.get('settings');"
             " const s = g.settings || {};"
             " s.enabled = s.enabled || {};"
             " s.enabled[" + json.dumps(APP) + "] = { no_infinite_comments: true };"
             " await chrome.storage.local.set({ settings: s });"
             " })()")
        time.sleep(1.0)
        p.ev("location.reload()")
        time.sleep(4)
        p.ev("document.querySelector('#tabs button[data-app="
             + json.dumps(APP) + "]').click()")
        time.sleep(1.4)
        partial = p.ev(f"!!{box} && {box}.checked")
        print(f"  with only one member on, the switch reads: "
              f"{'on' if partial else 'off'}")
        if not partial:
            bad.append("a switch with one member on reads off, so the page "
                       "says nothing is applying when something is")
    finally:
        try:
            p.close()
        except Exception:
            pass
    return bad


if __name__ == "__main__":
    out = main()
    print("\n  ---- verdict ----")
    if out:
        for b in out:
            print(f"  BAD: {b}")
    else:
        print("  one press writes every control behind the switch, clears every "
              "one again, and a part-on switch reads on")
    sys.exit(1 if out else 0)
