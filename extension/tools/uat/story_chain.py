#!/usr/bin/env python3
"""Does a story advance to the NEXT ACCOUNT, from our row and from Instagram's tray?

The reader reports there is still no way to get to the next story. Two different
things could be true and they need different fixes:

  - Instagram's viewer, reached by url, plays one account and stops. Then the
    chain has to be built.
  - It does chain, and our row's link loses whatever context it needs. Then the
    link is the fix and no viewer is needed.

So both routes are driven the same way and watched for the same thing: does the
username in the viewer ever change to a DIFFERENT account without a click?

Usage: python3 -I tools/uat/story_chain.py [our|native|url]
"""
import json
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import uta  # noqa: E402

ROUTE = (sys.argv[1] if len(sys.argv) > 1 else "our").lower()
WATCH_SECONDS = 42
STEP = 3

#: What the viewer is showing, and what it offers. Instagram's story viewer puts
#: the account in the header and labels its arrows; both are read rather than
#: assumed, and the raw labels are printed so a renamed control is visible
#: instead of silently reading as "no next button".
VIEW_JS = r"""
(() => {
  const path = location.pathname;
  const m = path.match(/^\/stories\/([^\/]+)/);
  // The header account: the first profile link in the dialog, which is not the
  // story owner's ring but the name beside it.
  const dlg = document.querySelector('section, div[role="dialog"]') || document.body;
  const names = [...dlg.querySelectorAll('a[href^="/"][href$="/"]')]
    .map((a) => a.getAttribute("href").replace(/\//g, ""))
    .filter((h) => h && !/^(explore|reels|direct|stories|p)$/.test(h));
  const labelled = [...document.querySelectorAll("[aria-label]")]
    .map((e) => e.getAttribute("aria-label"))
    .filter(Boolean);
  const arrows = labelled.filter((l) => /next|previous|forward|back/i.test(l));
  return {
    url: path + location.search,
    urlAccount: m ? m[1] : null,
    headerAccounts: names.slice(0, 3),
    arrows,
    videos: document.querySelectorAll("video").length,
    progressBars: document.querySelectorAll('div[role="progressbar"]').length,
    dialog: !!document.querySelector('div[role="dialog"]'),
    nodes: document.querySelectorAll("*").length,
  };
})()
"""

AIM_OUR = r"""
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
           href: (item.closest("a") || item).getAttribute("href") };
})()
"""

AIM_NATIVE = r"""
(() => {
  const items = [...document.querySelectorAll(
    "div[data-pagelet='story_tray'] div[aria-label^='Story by ']")];
  const item = items.find((e) =>
    (e.getAttribute("aria-label") || "").endsWith(", not seen")) || items[0];
  if (!item) return { error: "no native story items" };
  item.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
  const r = item.getBoundingClientRect();
  const x = Math.round(r.left + r.width / 2);
  const y = Math.round(r.top + r.height / 2);
  const at = document.elementFromPoint(x, y);
  return { x, y, hit: !!at && (at === item || item.contains(at)),
           label: item.getAttribute("aria-label"), href: null };
})()
"""


def watch(tab, note):
    seen = []
    print(f"  watching {WATCH_SECONDS}s for an account change ({note})")
    for i in range(0, WATCH_SECONDS, STEP):
        v = tab.ev(VIEW_JS)
        acct = v["urlAccount"] or (v["headerAccounts"][0] if v["headerAccounts"] else None)
        seen.append(acct)
        print(f"    +{i:>2}s url={v['url']:<34} account={acct!s:<22} "
              f"videos={v['videos']} bars={v['progressBars']} arrows={v['arrows']}")
        time.sleep(STEP)
    distinct = [a for i, a in enumerate(seen) if a and (i == 0 or a != seen[i - 1])]
    print(f"\n  accounts in order: {distinct}")
    print(f"  CHAINED (reached a second account with no click): "
          f"{len(set(x for x in distinct if x)) > 1}")
    return distinct


def main():
    if ROUTE == "url":
        # The bare url route, with no tray involved at all.
        t = uta.Tab("https://www.instagram.com/?variant=following")
        t.activate()
        t.goto("https://www.instagram.com/?variant=following", settle=True)
        time.sleep(5)
        row = t.ev(AIM_OUR)
        who = row.get("href") or ""
        user = who.strip("/").split("/")[-1] if "stories" in who else None
        if not user:
            print(f"  cannot name an account from the row: {json.dumps(row)}")
            t.close()
            return
        url = f"https://www.instagram.com/stories/{user}/"
        print(f"  going straight to {url}")
        t.navigate(url)
        time.sleep(6)
        watch(t, "direct url, no tray click")
        t.close()
        return

    page = ("https://www.instagram.com/?variant=following" if ROUTE == "our"
            else "https://www.instagram.com/")
    t = uta.Tab(page)
    t.activate()
    t.goto(page, settle=True)
    time.sleep(6)
    aim = t.ev(AIM_OUR if ROUTE == "our" else AIM_NATIVE)
    if aim.get("error"):
        print(f"  {aim['error']}")
        t.close()
        return
    print(f"  pressing {aim['label']!r}  href={aim['href']!r}  hit={aim['hit']}")
    if not aim["hit"]:
        print("  the point is not on the item — refusing to click blind")
        t.close()
        return
    t.click_at(aim["x"], aim["y"])   # trusted
    time.sleep(6)
    first = t.ev(VIEW_JS)
    print(f"  after the press: {json.dumps(first)[:300]}")
    watch(t, f"{ROUTE} tray click")
    t.close()


if __name__ == "__main__":
    main()
