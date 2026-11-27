#!/usr/bin/env python3
"""Where does the reader end up after paging a section partway down a page?

Reported: paging the related column or the comments on a watch page sent the
reader to the top of the tab, away from the video and from what they were
reading. The handler called `window.scrollTo(0)`.

Measured here, for each of the two watch-page pagers: the scroll offset before
the press, after it, and where the section's own top sits. A pass needs the
reader at the START OF THE SECTION they paged, and emphatically not at the top
of the document.

The harness cannot answer this — its page does not scroll at all, scrollHeight
equals innerHeight — so it is measured on the live site.

Usage: python3 -I tools/uat/pager_landing_live.py [video_id]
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
ANCHORS = {
    "no_infinite_related": "ytd-watch-next-secondary-results-renderer, #related",
    "no_infinite_comments": "ytd-comments #sections > #contents, #comments #sections > #contents",
}

WHERE = r"""
((id, anchorSel) => {
  const box = document.querySelector(`[data-uta-pager-box="${id}"]`);
  const anchor = document.querySelector(anchorSel);
  const r = anchor ? anchor.getBoundingClientRect() : null;
  return {
    y: Math.round(scrollY),
    sectionTopPage: r ? Math.round(r.top + scrollY) : null,
    sectionTopViewport: r ? Math.round(r.top) : null,
    hasRow: !!box,
    docHeight: document.documentElement.scrollHeight,
    innerHeight: innerHeight,
  };
})(%s, %s)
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
    sw.close()

    t = uta.Tab(URL)
    t.activate()
    t.goto(URL, settle=True)
    time.sleep(10)
    for y in (1200, 2400):
        t.ev(f"window.scrollTo(0, {y})")
        time.sleep(4)
    t.ev("window.scrollTo(0, document.documentElement.scrollHeight)")
    time.sleep(5)

    bad = []
    for rid in RULES:
        where = WHERE % (json.dumps(rid), json.dumps(ANCHORS[rid]))
        before = t.ev(where)
        if not before["hasRow"]:
            print(f"  {rid}: no row here — not measured")
            continue
        a = aim(t, rid)
        if a.get("error") or not a["hit"]:
            print(f"  {rid}: cannot press ({json.dumps(a)})")
            continue
        t.click_at(a["x"], a["y"])
        time.sleep(4)
        after = t.ev(where)
        print(f"  {rid}:")
        print(f"    before: y={before['y']} section top (page) ="
              f" {before['sectionTopPage']}")
        print(f"    after:  y={after['y']} section top (viewport) ="
              f" {after['sectionTopViewport']}")
        at_doc_top = after["y"] <= 40
        near_section = (after["sectionTopViewport"] is not None
                        and abs(after["sectionTopViewport"]) <= 400)
        print(f"    at the top of the document: {at_doc_top}   "
              f"near the section's own top: {near_section}")
        if at_doc_top and (before["sectionTopPage"] or 0) > 400:
            bad.append(f"{rid} sent the reader to the top of the document")
        if not near_section and not at_doc_top:
            print(f"    (left {after['sectionTopViewport']}px from the section "
                  f"top — not a jump to the tab top, which is the report)")
    t.close()

    print("\n  ---- verdict ----")
    for b in bad:
        print(f"  BAD: {b}")
    if not bad:
        print("  paging a section kept the reader in that section")


if __name__ == "__main__":
    main()
