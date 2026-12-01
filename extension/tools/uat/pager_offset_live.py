#!/usr/bin/env python3
"""Does picking a page keep the reader where they were?

Asked for on the comments and the related rail, then on the home, subscription
and search feeds. Those surfaces are paged by POSITION: every item of every page
is already in the document, so nothing has to be provoked and the offset must
not move. Instagram's feed is paged by LOAD — it drops what has scrolled far
above — so it must still scroll back, and this script checks that edge too,
because one answer for both would break one of them.

The verdict is the viewport position of the pager row the reader clicked, read
immediately before the press and after the page has settled. The scroll offset
is printed beside it but never tested, because it cannot always be held: hiding
a page shortens the document, and an offset past the new maximum is clamped
where no restore can reach it. Measured on YouTube search, build 0.26.0, the row
held at +0px while the offset moved -1178px.

The build is proved before anything is measured. A pipe-installed extension does
not pick up edits on disk, and reporting clean against a browser that never
loaded the build has happened here twice.

Usage: python3 -I tools/uat/pager_offset_live.py [comments|related|home|instagram]
"""
import json
import os
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import uta  # noqa: E402

EXT = HERE.parent.parent

#: Each surface: where it lives, which control pages it, and whether a press is
#: allowed to move the reader. The item selector is NOT written here — it is
#: read from the rule the product ships, because a probe counting a selector the
#: product does not use measures nothing.
WHERE = {
    "comments": {
        "url": "https://www.youtube.com/watch?v=jNQXAC9IVRw",
        "app": "youtube", "control": "no_infinite_comments", "may_move": False,
    },
    "related": {
        "url": "https://www.youtube.com/watch?v=jNQXAC9IVRw",
        "app": "youtube", "control": "no_infinite_related", "may_move": False,
    },
    "home": {
        "url": "https://www.youtube.com/",
        "app": "youtube", "control": "no_infinite_home", "may_move": False,
    },
    #: The subscriptions and search feeds are the SAME control as home — its
    #: paths are ^/$, ^/results and ^/feed/ — so they are measured as the home
    #: control on another path, not as controls of their own.
    "subscriptions": {
        "url": "https://www.youtube.com/feed/subscriptions",
        "app": "youtube", "control": "no_infinite_home", "may_move": False,
    },
    "search": {
        "url": "https://www.youtube.com/results?search_query=rain",
        "app": "youtube", "control": "no_infinite_home", "may_move": False,
    },
    #: LinkedIn does NOT scroll the document — it scrolls `main#workspace`,
    #: measured in engine.js at scrollHeight 24110 against a document of 1200.
    #: A hold that drives `document.scrollingElement` moves nothing there and
    #: says nothing by failing, so this row exists to catch exactly that.
    "linkedin": {
        "url": "https://www.linkedin.com/feed/",
        "app": "linkedin", "control": "no_infinite_feed", "may_move": False,
    },
    "reddit": {
        "url": "https://www.reddit.com/",
        "app": "reddit", "control": "no_infinite_feed", "may_move": False,
    },
    "instagram": {
        "url": "https://www.instagram.com/?variant=following",
        "app": "instagram", "control": "no_infinite_feed", "may_move": True,
    },
}


def item_of(app, control):
    """The item selector the shipped rule names, or None if there is no rule."""
    import json as _json
    doc = _json.loads((EXT / "rules" / f"{app}.json").read_text())
    pool = doc.get("controls", doc) if isinstance(doc, dict) else doc
    for c in pool if isinstance(pool, list) else []:
        if c.get("id") == control:
            return (c.get("pagination") or {}).get("item")
    return None


#: How far the row may move on screen and still count as held. The page keeps
#: settling under us — lazy images and the site's own layout both move it a
#: little — so an exact equality would fail on noise rather than on the defect.
#: A scroll back to the top of a section moves the row by a page of items, some
#: thousands of pixels. 150px separates the two without being generous.
HELD_PX = 150


READ = r"""
(() => {
  const box = document.querySelector('[data-uta-pager-box="%s"]');
  let s = {};
  try {
    s = JSON.parse(document.documentElement.getAttribute("data-uta-pager-state") || "{}");
  } catch {}
  const mine = s[%s] || {};
  const arts = [...document.querySelectorAll(%s)];
  return {
    y: Math.round(window.scrollY),
    rowTop: box ? Math.round(box.getBoundingClientRect().top) : null,
    maxY: Math.round(
      document.documentElement.scrollHeight - window.innerHeight),
    height: Math.round(document.documentElement.scrollHeight),
    hasRow: !!box,
    numbers: box
      ? [...box.querySelectorAll("[data-uta-page-to]")].map((e) => e.textContent.trim()).join(",")
      : "",
    ink: box && box.querySelector("[data-uta-here]")
      ? box.querySelector("[data-uta-here]").textContent.trim() : null,
    pointer: mine.pages,
    scrollsBack: mine.scrollsBack,
    visible: arts.filter((a) => getComputedStyle(a).display !== "none").length,
    mounted: arts.length,
  };
})()
"""

#: Aim at a page NUMBER the reader is not already on, without scrolling the page
#: to find it: scrolling is the very thing under measurement. The row is read
#: for its position and clicked only if the point really is on the button.
AIM = r"""
(() => {
  const box = document.querySelector('[data-uta-pager-box="%s"]');
  if (!box) return { error: "no pager row" };
  const here = box.querySelector("[data-uta-here]");
  const at = here ? here.textContent.trim() : null;
  const want = [...box.querySelectorAll("[data-uta-page-to]")]
    .find((e) => e.textContent.trim() !== at && /^\d+$/.test(e.textContent.trim()));
  if (!want) return { error: "no other page number in the row" };
  const r = want.getBoundingClientRect();
  if (r.width === 0 || r.height === 0) return { error: "the number has no box" };
  const x = Math.round(r.left + r.width / 2);
  const y = Math.round(r.top + r.height / 2);
  if (y < 0 || y > window.innerHeight) {
    return { error: `the row is off screen (y=${y}) — a press would need a scroll` };
  }
  const hit = document.elementFromPoint(x, y);
  return {
    x, y, to: want.textContent.trim(), from: at,
    hit: !!hit && (hit === want || want.contains(hit) || hit.contains(want)),
  };
})()
"""


def prove_build():
    """The launcher must have started AFTER the last edit to what it loads.

    Every matching process is collected, not the first one `ps` happens to
    print. If a `pkill` missed, the old process still holds the profile and the
    browser still has the old build, and proving the NEW process's start time
    would report clean against a browser that never loaded the build — the
    outcome CLAUDE.md calls the worst available.
    """
    starts = []
    for line in os.popen("ps -o lstart=,command= -ax").read().splitlines():
        cmd = line[24:].strip()
        #: The launcher PROCESS: a python running the script. Matching the bare
        #: substring also matched a shell running `pkill -f
        #: launch-with-extension`, which reported two launchers while one was
        #: running and refused to measure.
        if cmd.startswith("python") and cmd.endswith("launch-with-extension.py"):
            starts.append(time.mktime(time.strptime(line[:24].strip())))
    if not starts:
        sys.exit("the launcher is not running — nothing has the build loaded")
    if len(starts) > 1:
        sys.exit(
            f"{len(starts)} launchers are running. Whichever holds the profile "
            f"decides what is loaded, and it is not knowable from here. "
            f"`pkill -f launch-with-extension`, wait, start one."
        )
    started = starts[0]
    newest, newest_at = None, 0
    for sub in ("src", "rules", "manifest.json"):
        p = EXT / sub
        paths = [p] if p.is_file() else list(p.rglob("*"))
        for f in paths:
            if f.is_file() and f.stat().st_mtime > newest_at:
                newest, newest_at = f, f.stat().st_mtime
    ver = json.loads((EXT / "manifest.json").read_text())["version"]
    if newest_at > started:
        sys.exit(
            f"STALE: {newest.relative_to(EXT)} was edited "
            f"{newest_at - started:.0f}s AFTER the launcher started. "
            f"Restart it before measuring."
        )
    print(f"  build {ver}: launcher started {started - newest_at:.0f}s after the "
          f"last edit ({newest.relative_to(EXT)})")
    return ver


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


def run(name, spec, ver):
    item = item_of(spec["app"], spec["control"])
    if not item:
        return [f"{name}: rules/{spec['app']}.json has no {spec['control']} "
                f"with a paginated item — the probe is pointed at nothing"]
    read = READ % (spec["control"], json.dumps(spec["control"]), json.dumps(item))
    aim = AIM % spec["control"]

    sw = wake()
    s = sw.defaults()
    s["enabled"][spec["app"]][spec["control"]] = True
    sw.set_settings(s)
    got = sw.get_settings()["enabled"][spec["app"]].get(spec["control"])
    sw.close()
    if got is not True:
        return [f"{name}: the control did not stay on"]
    print(f"\n  == {name} ({spec['app']}/{spec['control']}) ==")

    t = uta.Tab(spec["url"])
    t.activate()
    t.goto(spec["url"], settle=True)
    for _ in range(30):
        time.sleep(1)
        if t.ev(f"document.querySelectorAll({json.dumps(item)}).length") > 0:
            break
    else:
        t.close()
        return [f"{name}: no {item} ever rendered — nothing to measure"]
    time.sleep(3)

    #: Stop where a reader would be when the row comes into view, which is the
    #: only position a press can be made from. Scrolling PAST it and then back
    #: to click would move the offset before the measurement, so the loop stops
    #: the moment the row is on screen. All of it happens before the press, so
    #: the press is the only thing that can move the offset afterwards.
    row_top = (
        '(() => { const b = document.querySelector('
        '\'[data-uta-pager-box="%s"]\'); '
        "if (!b) return null; return Math.round(b.getBoundingClientRect().top); })()"
    ) % spec["control"]
    landed = False
    for _ in range(14):
        where = t.ev(row_top)
        if where is not None and 0 <= where <= t.ev("window.innerHeight") - 40:
            landed = True
            break
        t.ev("window.scrollBy(0, Math.round(window.innerHeight * 0.6))")
        time.sleep(1.2)
    if not landed:
        t.close()
        return [f"{name}: never came to rest with the pager row on screen "
                f"(row top {t.ev(row_top)})"]
    time.sleep(3)

    before = t.ev(read)
    if not before["hasRow"]:
        t.close()
        return [f"{name}: no pager row appeared (visible "
                f"{before['visible']}/{before['mounted']})"]
    print(f"    before: y={before['y']} ink={before['ink']} "
          f"pointer={before['pointer']} numbers={before['numbers']!r} "
          f"visible={before['visible']}/{before['mounted']} "
          f"scrollsBack={before['scrollsBack']}")

    a = t.ev(aim)
    if a.get("error"):
        t.close()
        return [f"{name}: {a['error']}"]
    if not a["hit"]:
        t.close()
        return [f"{name}: the point is not on page {a['to']} — refusing to click blind"]

    t.click_at(a["x"], a["y"])
    time.sleep(4.5)
    after = t.ev(read)
    drift = after["y"] - before["y"]
    #: What the reader sees. The scroll number cannot be held where the swap
    #: makes the document shorter than the reader's offset, so the row they just
    #: clicked is the reading that answers the ask.
    row_drift = (
        after["rowTop"] - before["rowTop"]
        if after["rowTop"] is not None and before["rowTop"] is not None
        else None
    )
    clamped = before["y"] > after["maxY"]
    print(f"    press {a['from']} -> {a['to']}: row {before['rowTop']} -> "
          f"{after['rowTop']} (moved {row_drift:+d}px) | y {before['y']} -> "
          f"{after['y']} ({drift:+d}px, maxY {after['maxY']}"
          f"{', clamped' if clamped else ''}) ink={after['ink']} "
          f"pointer={after['pointer']} visible={after['visible']}/{after['mounted']}")
    t.close()

    bad = []
    if row_drift is None:
        return [f"{name}: the row was gone after the press — nothing to hold"]
    moved = abs(row_drift) > HELD_PX
    if spec["may_move"]:
        #: The keyed edge. Scrolling back is what re-mounts the page; not
        #: scrolling would leave the reader on an empty section.
        if not moved:
            bad.append(f"{name}: paged by load but the row barely moved "
                       f"({row_drift:+d}px) — nothing would re-mount")
    elif moved:
        bad.append(f"{name}: picking a page moved the row {row_drift:+d}px on "
                   f"screen (y {before['y']} -> {after['y']}, maxY {after['maxY']})")
    if str(after["pointer"]) != a["to"]:
        bad.append(f"{name}: pressed {a['to']} but landed on {after['pointer']}")
    if after["visible"] == 0:
        bad.append(f"{name}: the page it landed on is empty "
                   f"(0 of {after['mounted']} mounted)")
    if not bad:
        held = "moved, as it must" if spec["may_move"] else "held on screen"
        note = ""
        if clamped and not spec["may_move"]:
            #: Worth saying out loud: the scroll number could not be kept
            #: because the shorter page put the old offset past the end of the
            #: document. The row staying put is the whole of what was available.
            note = (f"; the offset could not be kept — page {after['pointer']} "
                    f"is shorter and maxY is {after['maxY']}")
        print(f"    OK: the row {held} ({row_drift:+d}px), page "
              f"{after['pointer']} has {after['visible']} items{note}")
    return bad


def main():
    ver = prove_build()
    want = sys.argv[1:] or list(WHERE)
    for n in want:
        if n not in WHERE:
            sys.exit(f"usage: pager_offset_live.py [{'|'.join(WHERE)}]")
    bad = []
    for n in want:
        try:
            bad += run(n, WHERE[n], ver)
        except Exception as e:
            bad.append(f"{n}: the probe itself failed — {e!r}")

    print(f"\n  ---- verdict, build {ver} ----")
    if bad:
        for b in bad:
            print(f"  BAD: {b}")
    else:
        print(f"  every surface behaved: {', '.join(want)}")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
