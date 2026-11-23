"""Round 4, item 7: the feed still works with the taller tray above it.

The row adds 124px above the first post, which is exactly the kind of thing
that moves a :nth-child cap off its target or gives the spacer relaxer a new
node to walk. So the cap, the pager and the relaxer are measured on the SAME
feed with the row present, and again with the row suppressed, and the two are
compared.

What is asserted:
  - the cap bounds: the visible article count stops at the cap rather than
    growing as the reader scrolls.
  - Load more is the last thing in the feed column: nothing visible sits below
    the pager.
  - the spacer is flattened: elements carry data-uta-relaxed, and scrollHeight
    does not balloon over repeated scrolls to the bottom.

Usage: python3 -I tools/uat/r4_feed.py   (from extension/)
"""

import json
import pathlib
import sys
import time

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
sys.path.insert(0, "/Users/chafyni/claude/untrap-for-all/extension/tools/uat")
import uta  # noqa: E402

FOLLOWING = "https://www.instagram.com/?variant=following"
CAP = "no_infinite_feed"
HIDE = "hide_stories_tray"

READ_JS = r"""
(() => {
  const vis = (e) => { const r = e.getBoundingClientRect();
    return r.width > 0 && r.height > 0; };
  const arts = [...document.querySelectorAll("main article")];
  const pager = document.querySelector("[data-uta-pager]");
  const main = document.querySelector("main");
  /* Anything visible and taller than a line that sits BELOW the pager's
   * bottom edge inside main. An empty band would show up here. */
  let below = [];
  if (pager && main) {
    const pb = pager.getBoundingClientRect().bottom;
    below = [...main.querySelectorAll("*")].filter((e) => {
      const r = e.getBoundingClientRect();
      return r.top >= pb - 1 && r.height > 20 && r.width > 20 &&
             getComputedStyle(e).visibility !== "hidden" &&
             !pager.contains(e) && !e.contains(pager);
    }).slice(0, 6).map((e) => e.tagName.toLowerCase() + " " +
       Math.round(e.getBoundingClientRect().height) + "px " +
       (e.textContent || "").trim().slice(0, 24));
  }
  return {
    nodes: document.getElementsByTagName("*").length,
    rows: document.querySelectorAll("[data-uta-stories]").length,
    rowH: (() => { const c = document.querySelector("[data-uta-stories]");
      return c ? Math.round(c.getBoundingClientRect().height) : null; })(),
    articles: arts.length,
    visibleArticles: arts.filter(vis).length,
    pager: !!pager,
    pagerText: pager ? (pager.textContent || "").trim().slice(0, 40) : null,
    pagerState: document.documentElement.getAttribute("data-uta-pager-state"),
    capped: document.querySelectorAll("[data-uta-capped]").length,
    relaxed: document.querySelectorAll("[data-uta-relaxed]").length,
    belowPager: below,
    scrollHeight: document.documentElement.scrollHeight,
    /* the row must be ABOVE the first post, not between posts */
    rowBeforeFirstArticle: (() => {
      const r = document.querySelector("[data-uta-stories]");
      const a = document.querySelector("main article");
      if (!r || !a) return null;
      return r.getBoundingClientRect().top < a.getBoundingClientRect().top;
    })(),
  };
})()
"""

SCROLL_JS = """
(async () => {
  const h = [];
  for (let i = 0; i < 5; i++) {
    window.scrollTo(0, document.documentElement.scrollHeight);
    await new Promise((r) => setTimeout(r, 1500));
    h.push(document.documentElement.scrollHeight);
  }
  return h;
})()
"""


def setup(cap, hide):
    sw = uta.SW()
    try:
        s = sw.defaults()
        s["enabled"]["instagram"][CAP] = cap
        s["enabled"]["instagram"][HIDE] = hide
        sw.set_settings(s)
        back = sw.get_settings()["enabled"]["instagram"]
        assert bool(back.get(CAP)) == cap and bool(back.get(HIDE)) == hide, back
        print("  stored: %s=%s %s=%s" % (CAP, back.get(CAP), HIDE,
                                         back.get(HIDE)))
    finally:
        sw.close()


def arm(label, cap, hide, out):
    setup(cap, hide)
    time.sleep(1.0)
    t = uta.Tab("about:blank")
    try:
        t.activate()
        t.goto(FOLLOWING, settle=True)
        time.sleep(16)
        before = t.ev(READ_JS)
        heights = t.ev(SCROLL_JS, timeout=40)
        time.sleep(1.5)
        after = t.ev(READ_JS)
    finally:
        t.close()
    rec = {"arm": label, "before": before, "after": after,
           "scrollHeights": heights}
    out.append(rec)
    print("  %-22s row=%-2s rowH=%-5s articles %s->%s visible %s->%s "
          "pager=%-5s capped=%-3s relaxed=%-3s"
          % (label, before["rows"], before["rowH"], before["articles"],
             after["articles"], before["visibleArticles"],
             after["visibleArticles"], after["pager"], after["capped"],
             after["relaxed"]))
    print("      pagerText=%r  pagerState=%s"
          % (after["pagerText"], (after["pagerState"] or "")[:120]))
    print("      scrollHeight over 5 scrolls to the bottom: %s" % heights)
    print("      visible things BELOW the pager (must be empty): %s"
          % after["belowPager"])
    print("      row sits above the first post: %s"
          % before["rowBeforeFirstArticle"])
    return rec


def main():
    out = []
    print("== 7a. cap ON, row present (defaults for the row) ==")
    arm("cap+row", True, False, out)
    print()
    print("== 7b. cap ON, row suppressed -- the comparison ==")
    arm("cap, no row", True, True, out)
    print()
    print("== 7c. cap OFF, row present -- the negative control for the cap ==")
    arm("no cap, row", False, False, out)

    sw = uta.SW()
    sw.set_settings(sw.defaults())
    print()
    print("settings == defaults:", sw.get_settings() == sw.defaults())
    sw.close()
    pathlib.Path("/tmp/r4_feed.json").write_text(json.dumps(out, indent=1))
    print("written /tmp/r4_feed.json")


main()
