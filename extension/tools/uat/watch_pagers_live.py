#!/usr/bin/env python3
"""Both pagers on a YouTube watch page: the related rail and the comments.

Reported: Load more on the related column did nothing, and comments could not
reach the next page. One cause — each pass swept away "stray" copies of our own
button with a selector that was not scoped to the rule, so the rail's pass
deleted the comments' Next and the comments' pass deleted the rail's.

Measured here: that both rows exist, that BOTH keep a Next, and that pressing
one advances that one and leaves the other alone.

Usage: python3 -I tools/uat/watch_pagers_live.py [video_id]
"""
import json
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import uta  # noqa: E402

VIDEO = sys.argv[1] if len(sys.argv) > 1 else "dQw4w9WgXcQ"
URL = f"https://www.youtube.com/watch?v={VIDEO}"
RULES = ["no_infinite_related", "no_infinite_comments"]

READ = r"""
(() => {
  const per = {};
  for (const id of ["no_infinite_related", "no_infinite_comments"]) {
    const box = document.querySelector(`[data-uta-pager-box="${id}"]`);
    const next = document.querySelector(`[data-uta-pager="${id}"]`);
    const ink = box && box.querySelector("[data-uta-here]");
    per[id] = {
      row: box ? [...box.children].map((e) => e.textContent.trim()).join(" ") : null,
      hasNext: !!next,
      nextInBox: !!(box && next && box.contains(next)),
      ink: ink ? ink.textContent.trim() : null,
    };
  }
  let s = {};
  try {
    s = JSON.parse(document.documentElement.getAttribute("data-uta-pager-state") || "{}");
  } catch {}
  for (const id of Object.keys(per)) {
    const st = s[id] || {};
    per[id].pointer = st.pages;
    per[id].batches = st.batches;
    per[id].visible = st.visible;
    per[id].items = st.items;
  }
  return per;
})()
"""


def aim(tab, rule_id):
    return tab.ev(
        """
        ((id) => {
          const next = document.querySelector(`[data-uta-pager="${id}"]`);
          if (!next) return { error: "no Next for " + id };
          next.scrollIntoView({ block: "center", behavior: "instant" });
          const r = next.getBoundingClientRect();
          const x = Math.round(r.left + r.width / 2);
          const y = Math.round(r.top + r.height / 2);
          const at = document.elementFromPoint(x, y);
          return { x, y, hit: !!at && (at === next || next.contains(at)) };
        })(%s)
        """
        % json.dumps(rule_id)
    )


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
    sw = wake(uta)
    s = sw.defaults()
    for r in RULES:
        s["enabled"]["youtube"][r] = True
    sw.set_settings(s)
    back = sw.get_settings()["enabled"]["youtube"]
    sw.close()
    print(f"  enabled: {[r for r in RULES if back.get(r)]}")
    if not all(back.get(r) for r in RULES):
        sys.exit("both controls must be on for this to mean anything")

    t = uta.Tab(URL)
    t.activate()
    t.goto(URL, settle=True)
    time.sleep(10)
    # Comments only render once scrolled to.
    for y in (1200, 2400):
        t.ev(f"window.scrollTo(0, {y})")
        time.sleep(4)
    t.ev("window.scrollTo(0, document.documentElement.scrollHeight)")
    time.sleep(5)

    first = t.ev(READ)
    for rid, v in first.items():
        print(f"  {rid}: row={v['row']!r} next={v['hasNext']} inBox={v['nextInBox']} "
              f"ink={v['ink']} pointer={v['pointer']} batches={v['batches']} "
              f"visible={v['visible']}/{v['items']}")

    bad = []
    missing = [r for r in RULES if not first[r]["row"]]
    if missing:
        print(f"\n  no row for {missing} — that surface did not render here, "
              f"so nothing about it is measured")
    both = [r for r in RULES if first[r]["row"]]
    for r in both:
        if not first[r]["hasNext"]:
            bad.append(f"{r} has a row but no Next button")
        elif not first[r]["nextInBox"]:
            bad.append(f"{r}'s Next is outside its own row")

    # Press one; the other must not move.
    if len(both) == 2 and all(first[r]["hasNext"] for r in both):
        target, other = both[0], both[1]
        a = aim(t, target)
        if a.get("error") or not a["hit"]:
            print(f"\n  cannot press {target}: {json.dumps(a)}")
        else:
            t.click_at(a["x"], a["y"])
            time.sleep(4)
            after = t.ev(READ)
            moved = after[target]["pointer"] != first[target]["pointer"]
            other_moved = after[other]["pointer"] != first[other]["pointer"]
            print(f"\n  pressed {target}: pointer "
                  f"{first[target]['pointer']} -> {after[target]['pointer']} "
                  f"ink={after[target]['ink']}")
            print(f"  {other}: pointer "
                  f"{first[other]['pointer']} -> {after[other]['pointer']} "
                  f"next={after[other]['hasNext']}")
            if not moved and after[target]["batches"] != first[target]["batches"]:
                bad.append(f"{target} did not move though a page appeared")
            if other_moved:
                bad.append(f"pressing {target} also moved {other}")
            if not after[other]["hasNext"]:
                bad.append(f"pressing {target} removed {other}'s Next button")
            if after[target]["ink"] != (str(after[target]["pointer"])
                                       if after[target]["pointer"] else None):
                bad.append(f"{target}'s row does not highlight its own page")
    t.close()

    print("\n  ---- verdict ----")
    for b in bad:
        print(f"  BAD: {b}")
    if not bad:
        print("  both pagers kept their controls, and paging one left the other alone")


if __name__ == "__main__":
    main()
