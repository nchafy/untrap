#!/usr/bin/env python3
"""Controls whose surface only exists in a particular state.

The sweep reported these as NO_TARGET, which was true of the page it looked at
and false of the control: a search suggestion list needs a box that has been
typed into, an end screen needs a video near its end, a gallery carousel needs a
subreddit that has galleries, and two of Reddit's controls address old Reddit.

Each case drives the state first, then measures off and on, five times.
"""
import json, os, sys, time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import uta

REPS = 5
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "statetests.jsonl")
rows = []


def record(case, rep, ok, detail):
    row = {"case": case, "rep": rep, "status": "PASS" if ok else "FAIL", "detail": detail}
    rows.append(row)
    with open(OUT, "a") as f:
        f.write(json.dumps(row) + "\n")
    print("  %-46s rep%d %-4s %s" % (case, rep, row["status"], detail), flush=True)


VIS = """(() => {
  let n = 0, vis = 0;
  for (const s of %s) {
    let els; try { els = document.querySelectorAll(s); } catch (e) { continue; }
    for (const el of els) { n++; if (el.getClientRects().length) vis++; }
  }
  return {n, vis};
})()"""


def visible(t, selectors):
    return t.ev(VIS % json.dumps(selectors))


def setup(sw, app, cid):
    d = sw.defaults()
    if cid:
        d["enabled"][app] = {cid: True}
    sw.set_settings(d)


# ---- state drivers -------------------------------------------------------

# One query per rep, so a cached suggestion list cannot stand in for five.
QUERIES = ["lectu", "docum", "jazzp", "histo", "woodw"]
_query = {"i": 0}


def type_in_youtube_search(t):
    box = t.ev("(()=>{const i=document.querySelector('textarea.ytSearchboxComponentInput');"
               "if(!i)return null;const r=i.getBoundingClientRect();"
               "return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()")
    if not box:
        return False
    t.click_at(box["x"], box["y"])
    time.sleep(0.5)
    word = QUERIES[_query["i"] % len(QUERIES)]
    _query["i"] += 1
    for ch in word:
        t.t.call("Input.dispatchKeyEvent", {"type": "keyDown", "text": ch, "key": ch, "unmodifiedText": ch})
        t.t.call("Input.dispatchKeyEvent", {"type": "keyUp", "key": ch})
        time.sleep(0.2)
    time.sleep(3)
    return True


def seek_near_end(t):
    r = t.ev("(()=>{const v=document.querySelector('video');if(!v)return null;v.muted=true;"
             "if(v.duration&&isFinite(v.duration))v.currentTime=Math.max(0,v.duration-2);"
             "const p=v.play();if(p&&p.catch)p.catch(()=>{});return v.duration})()")
    if not r:
        return False
    time.sleep(8)
    return True


# A list of urls per case: one per rep. Five reps against one page is one
# measurement repeated, and a cached response makes that worse.
CASES = [
    # (label, app, control, urls, selectors, driver, wait)
    ("hide_search_suggestions (typed box)", "youtube", "hide_search_suggestions",
     ["https://www.youtube.com/", "https://www.youtube.com/?hl=en",
      "https://www.youtube.com/?gl=US", "https://www.youtube.com/?app=desktop",
      "https://www.youtube.com/?persist_gl=1"],
     [".ytSearchboxComponentSuggestionsContainer", "yt-searchbox div[role='listbox']"],
     type_in_youtube_search, 8),
    ("hide_endscreen (video near its end)", "youtube", "hide_endscreen",
     ["https://www.youtube.com/watch?v=jNQXAC9IVRw", "https://www.youtube.com/watch?v=aircAruvnKk",
      "https://www.youtube.com/watch?v=9bZkp7q19f0", "https://www.youtube.com/watch?v=kJQP7kiw5Fk",
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ"],
     [".ytp-endscreen-content", ".ytp-ce-element", ".ytp-fullscreen-grid"],
     seek_near_end, 13),
    ("hide_carousel (a subreddit with galleries)", "reddit", "hide_carousel",
     ["https://www.reddit.com/r/pics/", "https://www.reddit.com/r/aww/",
      "https://www.reddit.com/r/mildlyinteresting/", "https://www.reddit.com/r/itookapicture/",
      "https://www.reddit.com/r/food/"], ["shreddit-gallery-carousel"], None, 11),
    ("hide_recent (old reddit)", "reddit", "hide_recent",
     ["https://old.reddit.com/r/programming/", "https://old.reddit.com/r/science/",
      "https://old.reddit.com/r/books/", "https://old.reddit.com/r/history/",
      "https://old.reddit.com/r/technology/"],
     ["recent-posts", "div.spacer:has(div.sidecontentbox)"], None, 9),
    ("uncount (old reddit)", "reddit", "uncount",
     ["https://old.reddit.com/r/programming/", "https://old.reddit.com/r/science/",
      "https://old.reddit.com/r/books/", "https://old.reddit.com/r/history/",
      "https://old.reddit.com/r/technology/"],
     ["shreddit-post faceplate-number", ".score.unvoted", "span.karma"], None, 9),
]


def main():
    sw = uta.SW()
    try:
        for label, app, cid, urls, selectors, driver, wait in CASES:
            print("\n== %s" % label, flush=True)
            for rep in range(1, REPS + 1):
                url = urls[(rep - 1) % len(urls)]
                base = on = None
                for phase in ("off", "on"):
                    setup(sw, app, cid if phase == "on" else None)
                    t = uta.Tab("about:blank")
                    try:
                        t.activate()
                        t.goto(url, settle=False)
                        time.sleep(wait)
                        if driver and not driver(t):
                            record(label, rep, False, "could not reach the state this surface needs")
                            base = on = None
                            break
                        got = visible(t, selectors)
                        if phase == "off":
                            base = got
                        else:
                            on = got
                    finally:
                        t.close()
                if base is None or on is None:
                    continue
                tail = " [%s]" % url.split("//")[-1][:42]
                if not base["vis"]:
                    record(label, rep, False,
                           "target not visible with the control off (n=%d) — nothing to hide%s" % (base["n"], tail))
                else:
                    record(label, rep, on["vis"] == 0,
                           "visible %d -> %d (of %d matched)%s" % (base["vis"], on["vis"], on["n"], tail))
    finally:
        try:
            sw.set_settings(sw.defaults())
        except Exception:
            pass
        sw.close()
    bad = [r for r in rows if r["status"] != "PASS"]
    print("\n%d cases, %d failures" % (len(rows), len(bad)))


if __name__ == "__main__":
    main()
