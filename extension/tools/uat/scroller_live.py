#!/usr/bin/env python3
"""Which element actually scrolls, on each site a positional pager runs on?

The hold added for position retention writes `scrollTop` on the scroller it
resolves. If it resolves the document on a site that scrolls something else,
the write lands on a property nothing reads and the correction silently does
nothing — engine.js records LinkedIn as exactly that case, `main#workspace` at
scrollHeight 24110 against a document height of 1200.

Reported per site: whether the page is signed in and rendered, what the
document's own scroll extent is, and what `E.scrollerFor` resolves around the
pager row. A site whose document does not scroll and whose resolved scroller IS
the document is the defect.

Usage: python3 -I tools/uat/scroller_live.py [linkedin|reddit|youtube]
"""
import json
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import uta  # noqa: E402

SITES = {
    "linkedin": ("https://www.linkedin.com/feed/", "linkedin", "no_infinite_feed"),
    "reddit": ("https://www.reddit.com/", "reddit", "no_infinite_feed"),
    "youtube": ("https://www.youtube.com/", "youtube", "no_infinite_home"),
}

PROBE = r"""
(() => {
  //: The same walk engine.js does, so this reports what the product resolves
  //: rather than a second opinion about it.
  const scrollerFor = (el) => {
    let node = el;
    while (node && node !== document.body && node !== document.documentElement) {
      let cs;
      try { cs = getComputedStyle(node); } catch { break; }
      const scrolls = node.scrollHeight > node.clientHeight + 4;
      if (scrolls && /auto|scroll/.test(cs.overflowY)) return node;
      if (cs.scrollSnapType && cs.scrollSnapType !== "none") return node;
      node = node.parentElement;
    }
    return document.scrollingElement || document.documentElement;
  };
  const name = (el) => !el ? null
    : el === document.documentElement ? "documentElement"
    : el === document.body ? "body"
    : el.tagName.toLowerCase() + (el.id ? "#" + el.id : "");

  const box = document.querySelector('[data-uta-pager-box="%s"]');
  const de = document.documentElement;
  const text = (document.body.innerText || "").slice(0, 400).toLowerCase();
  const resolved = scrollerFor(box || document.body);
  return {
    signedOut: /sign in|join now|log in/.test(text),
    items: document.querySelectorAll(%s).length,
    hasRow: !!box,
    docScrolls: de.scrollHeight > de.clientHeight + 4,
    docExtent: `${de.scrollHeight}/${de.clientHeight}`,
    resolved: name(resolved),
    resolvedExtent: resolved
      ? `${resolved.scrollHeight}/${resolved.clientHeight}` : null,
    resolvedScrolls: resolved
      ? resolved.scrollHeight > resolved.clientHeight + 4 : null,
  };
})()
"""


def item_of(app, control):
    doc = json.loads((HERE.parent.parent / "rules" / f"{app}.json").read_text())
    pool = doc.get("controls", doc) if isinstance(doc, dict) else doc
    for c in pool if isinstance(pool, list) else []:
        if c.get("id") == control:
            return (c.get("pagination") or {}).get("item")
    return None


def wake(tries=4):
    ext_id = Path.home().joinpath(".uta-chrome-profile/.uta-ext-id").read_text().strip()
    for _ in range(tries):
        try:
            return uta.SW()
        except Exception:
            p = uta.Tab(f"chrome-extension://{ext_id}/src/options/options.html")
            p.activate()
            time.sleep(2.5)
            p.close()
            time.sleep(1)
    sys.exit("the service worker never started")


def main():
    want = sys.argv[1:] or list(SITES)
    bad, skipped = [], []
    for n in want:
        if n not in SITES:
            sys.exit(f"usage: scroller_live.py [{'|'.join(SITES)}]")
        url, app, control = SITES[n]
        item = item_of(app, control)
        sw = wake()
        s = sw.defaults()
        s["enabled"][app][control] = True
        sw.set_settings(s)
        sw.close()

        t = uta.Tab(url)
        t.activate()
        t.goto(url, settle=True)
        time.sleep(8)
        for _ in range(4):
            t.ev("window.scrollBy(0, Math.round(window.innerHeight * 0.8))")
            time.sleep(1.5)
        time.sleep(3)
        r = t.ev(PROBE % (control, json.dumps(item)))
        t.close()

        print(f"\n  == {n} ({app}/{control}) ==")
        print(f"    signed out: {r['signedOut']}  items: {r['items']}  "
              f"pager row: {r['hasRow']}")
        print(f"    document: {r['docExtent']} scrolls={r['docScrolls']}")
        print(f"    resolved: {r['resolved']} {r['resolvedExtent']} "
              f"scrolls={r['resolvedScrolls']}")
        #: Guard on what rendered, not on words. Gating on sign-in text as
        #: well skipped YouTube and Reddit, which had both rendered their items
        #: AND drawn a pager row — "sign in" appears in the chrome of a
        #: signed-in page — and the verdict then printed "everywhere measured"
        #: having measured nothing. What is skipped is now named in the verdict.
        if r["items"] == 0 or not r["hasRow"]:
            skipped.append(f"{n}: {r['items']} items, pager row "
                           f"{r['hasRow']} — no reading about the scroller")
            print("    (nothing to measure here)")
            continue
        #: The defect: the document does not scroll, and the resolved scroller
        #: is the document anyway. A write there goes nowhere.
        if not r["docScrolls"] and r["resolved"] in ("documentElement", "body"):
            bad.append(f"{n}: the document does not scroll ({r['docExtent']}) "
                       f"and the hold resolved it anyway — a correction there "
                       f"is a no-op")
        elif not r["resolvedScrolls"]:
            bad.append(f"{n}: the resolved scroller {r['resolved']} does not "
                       f"scroll ({r['resolvedExtent']})")
        else:
            print(f"    OK: a correction lands on {r['resolved']}, which scrolls")

    print("\n  ---- verdict ----")
    for s in skipped:
        print(f"  NOT MEASURED: {s}")
    for b in bad:
        print(f"  BAD: {b}")
    measured = [n for n in want
                if not any(s.startswith(n + ":") for s in skipped)]
    if not measured:
        print("  nothing was measured — this is NOT a clean run")
        return 1
    if not bad:
        print(f"  the hold resolves a scroller that scrolls on: "
              f"{', '.join(measured)}")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
