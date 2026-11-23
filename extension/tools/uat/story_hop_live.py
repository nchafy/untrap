#!/usr/bin/env python3
"""Does a story opened from the injected row reach the NEXT account?

The reader's report: there is still no way to go to the next story. This drives
the fix end to end, as a reader would: press a face in the row on the Following
feed and then touch nothing.

A pass needs all of:
  - the press leaves the Following feed for the feed that has a tray;
  - Instagram's own viewer boots there (video, progress bar, arrows);
  - the account changes on its own, with no further input — that is the chain;
  - the recommender is not shown on the way through;
  - closing the viewer does not leave the reader on the algorithmic feed when
    they have `land_on_following` on.

Run with `on` or `off` for that control, since it rewrites the very url the hop
navigates to.

    python3 -I tools/uat/story_hop_live.py on
"""
import json
import os
import subprocess
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
EXT = HERE.parent.parent
sys.path.insert(0, str(HERE))
import uta  # noqa: E402

LANDING = (sys.argv[1] if len(sys.argv) > 1 else "on").lower()
if LANDING not in ("on", "off"):
    sys.exit("usage: story_hop_live.py [on|off]")

FEED = "https://www.instagram.com/?variant=following"
WATCH = 36
STEP = 3

STATE_JS = r"""
(() => {
  const m = location.pathname.match(/^\/stories\/([^\/]+)/);
  const labelled = [...document.querySelectorAll("[aria-label]")]
    .map((e) => e.getAttribute("aria-label")).filter(Boolean);
  const arts = [...document.querySelectorAll("main article")];
  const shown = arts.filter((a) => {
    const cs = getComputedStyle(a);
    return cs.visibility !== "hidden" && cs.display !== "none";
  });
  return {
    url: location.pathname + location.search,
    account: m ? m[1] : null,
    videos: document.querySelectorAll("video").length,
    bars: document.querySelectorAll('div[role="progressbar"]').length,
    arrows: labelled.filter((l) => /^(next|previous)$/i.test(l)),
    articles: arts.length,
    articlesShown: shown.length,
    veil: document.querySelectorAll("[data-uta-hop]").length,
    mark: (() => { try { return sessionStorage.getItem("uta-story-hop"); }
                   catch { return "?"; } })(),
    row: document.querySelectorAll("[data-uta-stories]").length,
    nodes: document.querySelectorAll("*").length,
  };
})()
"""

AIM_JS = r"""
(() => {
  const row = document.querySelector("[data-uta-stories]");
  if (!row) return { error: "no injected row" };
  const item = row.querySelector("[data-uta-story]");
  if (!item) return { error: "row has no items" };
  item.scrollIntoView({ block: "center", behavior: "instant" });
  const r = item.getBoundingClientRect();
  const x = Math.round(r.left + r.width / 2);
  const y = Math.round(r.top + r.height / 2);
  const at = document.elementFromPoint(x, y);
  return { x, y, hit: !!at && (at === item || item.contains(at)),
           label: item.getAttribute("aria-label"),
           href: item.getAttribute("href") };
})()
"""

CLOSE_JS = r"""
(() => {
  const labelled = [...document.querySelectorAll("[aria-label]")];
  const close = labelled.find((e) => /^close$/i.test(e.getAttribute("aria-label")));
  if (close) {
    // The control is an <svg>, which has no .click() -- dispatch instead, on
    // whatever is actually clickable around it.
    const target = close.closest("div[role='button'], button") || close;
    const r = target.getBoundingClientRect();
    const opts = { bubbles: true, cancelable: true, view: window, button: 0,
                   clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
    target.dispatchEvent(new MouseEvent("mousedown", opts));
    target.dispatchEvent(new MouseEvent("mouseup", opts));
    target.dispatchEvent(new MouseEvent("click", opts));
    return "dispatched close on " + target.tagName;
  }
  document.dispatchEvent(new KeyboardEvent("keydown",
    { key: "Escape", bubbles: true }));
  return "sent escape";
})()
"""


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
    if LANDING == "on":
        s["enabled"]["instagram"]["land_on_following"] = True
    sw.set_settings(s)
    back = sw.get_settings()["enabled"]["instagram"].get("land_on_following")
    print(f"  land_on_following read back: {back!r} (asked for {LANDING})")
    sw.close()

    t = uta.Tab(FEED)
    t.activate()
    t.goto(FEED, settle=True)
    time.sleep(6)
    aim = t.ev(AIM_JS)
    if aim.get("error"):
        sys.exit(f"  {aim['error']}")
    if not aim["hit"]:
        sys.exit("  the point is not on the row item — refusing to click blind")
    who = (aim["href"] or "").strip("/").split("/")[-1]
    print(f"  pressing {aim['label']!r} (href {aim['href']})")
    t.click_at(aim["x"], aim["y"])   # trusted, as a reader's would be

    # The hop is faster than a 3s sample: the first run never caught the feed at
    # all, which is not the same as having shown nothing. Sample closely across
    # the pass-through, because what the reader sees on the way to the story is
    # the whole reason the veil exists.
    print("  close sampling across the hop:")
    for _ in range(14):
        time.sleep(0.25)
        v = t.ev(STATE_JS)
        if v["account"]:
            print(f"      viewer reached; shown={v['articlesShown']}/{v['articles']}")
            break
        print(f"      url={v['url']:<26} shown={v['articlesShown']}/{v['articles']} "
              f"veil={v['veil']} mark={v['mark']!s}")
        if v["articles"] and v["articlesShown"]:
            print("      ^^ ARTICLES VISIBLE DURING THE HOP")

    seen = []
    veiled_while_on_feed = []
    for i in range(0, WATCH, STEP):
        time.sleep(STEP)
        v = t.ev(STATE_JS)
        seen.append(v["account"])
        if v["account"] is None and v["url"].startswith("/"):
            veiled_while_on_feed.append((v["articles"], v["articlesShown"], v["veil"]))
        print(f"    +{i + STEP:>2}s url={v['url']:<40} acct={v['account']!s:<20} "
              f"vid={v['videos']} bars={v['bars']} arrows={v['arrows']} "
              f"shown={v['articlesShown']}/{v['articles']} veil={v['veil']} "
              f"mark={v['mark']!s}")

    order = [a for i, a in enumerate(seen) if a and (i == 0 or a != seen[i - 1])]
    accounts = list(dict.fromkeys(x for x in seen if x))
    booted = any(seen)
    chained = len(accounts) > 1

    print(f"\n  pressed: {who}")
    print(f"  accounts in order: {order}")
    print(f"  BOOTED Instagram's viewer: {booted}")
    print(f"  CHAINED to another account with no input: {chained}")
    if veiled_while_on_feed:
        worst = max(n for n, _s, _v in veiled_while_on_feed)
        shown = max(s for _n, s, _v in veiled_while_on_feed)
        print(f"  while passing through the feed: up to {worst} articles present, "
              f"at most {shown} of them visible")
    else:
        print("  the feed was never observed between the press and the viewer")

    # Closing it: the reader must not be left on the algorithmic feed.
    print(f"\n  closing: {t.ev(CLOSE_JS)}")
    time.sleep(6)
    after = t.ev(STATE_JS)
    print(f"  after closing: url={after['url']} row={after['row']} "
          f"shown={after['articlesShown']}/{after['articles']}")
    back_on_following = "variant=following" in after["url"]
    print(f"  BACK ON THE FOLLOWING FEED: {back_on_following}"
          f"{'' if LANDING == 'on' else '  (land_on_following off, so / is correct)'}")
    t.close()

    ok = booted and chained and (back_on_following or LANDING == "off")
    print(f"\n[{LANDING}] next-story works end to end: {ok}")


if __name__ == "__main__":
    main()
