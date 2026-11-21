#!/usr/bin/env python3
"""Why did these controls have nothing to act on, or fail to act?

For each, the state its surface actually needs is driven first — a search box
that has been typed into, a video near its end, old Reddit rather than new —
and then every selector is counted separately. A control whose selectors all
match zero on the surface they name is selector rot; one whose selectors match
but whose elements stay visible is a different failure, and the two must not be
reported as the same thing.
"""
import json, os, sys, time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import uta

COUNT = """(() => {
  const out = {};
  for (const s of %s) {
    try {
      const els = [...document.querySelectorAll(s)];
      out[s] = {n: els.length, vis: els.filter(e => e.getClientRects().length).length};
    } catch (e) { out[s] = {err: String(e).slice(0, 60)}; }
  }
  return out;
})()"""


def counts(tab, selectors):
    return tab.ev(COUNT % json.dumps(selectors))


def show(tag, c):
    print("  " + tag)
    for sel, v in (c or {}).items():
        if "err" in v:
            print("      %-72s ERR %s" % (sel[:72], v["err"]))
        else:
            print("      %-72s n=%-4s visible=%s" % (sel[:72], v["n"], v["vis"]))


def rules(app, cid):
    d = json.load(open(os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), "rules", "%s.json") % app))
    for c in d["controls"]:
        if c["id"] == cid:
            return c
    raise KeyError(cid)


def page(url, wait=11, activate=True):
    t = uta.Tab("about:blank")
    if activate:
        t.activate()
    t.goto(url, settle=False)
    time.sleep(wait)
    return t


def main():
    sw = uta.SW()
    sw.set_settings(sw.defaults())

    # ---- youtube: search suggestions need the box typed into
    print("\n== youtube/hide_search_suggestions (needs a typed search box)")
    t = page("https://www.youtube.com/")
    try:
        # The box is a <textarea> now, and synthetic input events do not make
        # YouTube fetch suggestions. A trusted click plus trusted keystrokes do.
        box = t.ev("(()=>{const i=document.querySelector('textarea.ytSearchboxComponentInput');"
                   "if(!i)return null;const r=i.getBoundingClientRect();"
                   "return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()")
        if box:
            t.click_at(box["x"], box["y"])
            time.sleep(0.5)
            for ch in "lectu":
                t.t.call("Input.dispatchKeyEvent", {"type": "keyDown", "text": ch, "key": ch, "unmodifiedText": ch})
                t.t.call("Input.dispatchKeyEvent", {"type": "keyUp", "key": ch})
                time.sleep(0.2)
        else:
            print("      no search box found")
        time.sleep(3)
        show("after typing", counts(t, rules("youtube", "hide_search_suggestions")["selectors"]))
        show("any listbox at all", counts(t, ["[role='listbox']", "yt-searchbox", "input#search"]))
    finally:
        t.close()

    # ---- youtube: end screen only exists near the end of a video
    print("\n== youtube/hide_endscreen (needs a video near its end)")
    t = page("https://www.youtube.com/watch?v=jNQXAC9IVRw", wait=13)
    try:
        t.ev("""(()=>{const v=document.querySelector('video'); if(!v) return 'no video';
                 v.muted=true; if(v.duration&&isFinite(v.duration)) v.currentTime=Math.max(0,v.duration-2);
                 const p=v.play(); if(p&&p.catch)p.catch(()=>{}); return v.duration})()""")
        time.sleep(8)
        show("near the end", counts(t, rules("youtube", "hide_endscreen")["selectors"]))
    finally:
        t.close()

    # ---- youtube: playables, and search shelves across queries
    print("\n== youtube/hide_playables")
    t = page("https://www.youtube.com/")
    try:
        show("home", counts(t, rules("youtube", "hide_playables")["selectors"]))
        show("any playables link", counts(t, ["a[href^='/playables']", "a[title='Playables']"]))
    finally:
        t.close()

    print("\n== youtube/hide_search_shelves (across queries)")
    for q in ["lecture", "taylor swift", "python tutorial", "nba"]:
        t = page("https://www.youtube.com/results?search_query=%s" % q.replace(" ", "+"))
        try:
            c = counts(t, rules("youtube", "hide_search_shelves")["selectors"])
            tot = sum(v.get("vis", 0) for v in c.values())
            print("  q=%-16s visible total=%s" % (q, tot))
            if tot:
                show("  detail", c)
        finally:
            t.close()

    # ---- reddit: aggregated feeds, votes, carousel, recent
    print("\n== reddit/hide_aggregated and reddit/uncount (new reddit)")
    t = page("https://www.reddit.com/")
    try:
        show("hide_aggregated", counts(t, rules("reddit", "hide_aggregated")["selectors"]))
        show("uncount", counts(t, rules("reddit", "uncount")["selectors"]))
        show("what votes look like now", counts(t, [
            "shreddit-post", "faceplate-number", "shreddit-post shreddit-score",
            "[data-post-click-location='vote']", "button[aria-label*='upvote']"]))
        show("what popular/all links look like now", counts(t, [
            "a[href*='/r/popular']", "a[href*='/r/all']", "nav a[href*='popular']"]))
    finally:
        t.close()

    print("\n== reddit/hide_recent and reddit/uncount (old reddit)")
    t = page("https://old.reddit.com/r/programming/")
    try:
        show("hide_recent", counts(t, rules("reddit", "hide_recent")["selectors"]))
        show("uncount", counts(t, rules("reddit", "uncount")["selectors"]))
    finally:
        t.close()

    print("\n== reddit/hide_carousel (needs a gallery post)")
    for url in ["https://www.reddit.com/r/pics/", "https://www.reddit.com/r/aww/", "https://www.reddit.com/"]:
        t = page(url)
        try:
            c = counts(t, rules("reddit", "hide_carousel")["selectors"] + ["shreddit-gallery-carousel", "gallery-carousel"])
            print("  %-42s %s" % (url, {k: v.get("n") for k, v in c.items()}))
        finally:
            t.close()

    # ---- reddit: collapse_comments failed rather than found nothing
    print("\n== reddit/collapse_comments (FAILED 5/5 — selectors matched but stayed visible)")
    c = rules("reddit", "collapse_comments")
    url = "https://www.reddit.com/r/programming/comments/1xft3w2/why_is_it_so_expensive_to_send_an_email/"
    for on in (False, True):
        d = sw.defaults()
        if on:
            d["enabled"]["reddit"] = {"collapse_comments": True}
        sw.set_settings(d)
        t = page(url, wait=12)
        try:
            show("control %s" % ("ON" if on else "OFF"), counts(t, c["selectors"]))
            print("      injected css length:", t.ev("(document.getElementById('uta-style')||{}).textContent?.length||0"))
            print("      css contains the selector:",
                  t.ev("((document.getElementById('uta-style')||{}).textContent||'').includes('shreddit-comment-tree')"))
            print("      computed display of first match:",
                  t.ev("(()=>{const e=document.querySelector('shreddit-comment-tree');return e?getComputedStyle(e).display:'no match'})()"))
        finally:
            t.close()

    # ---- linkedin: search pagination failed rather than found nothing
    print("\n== linkedin/no_infinite_search (FAILED 5/5)")
    c = rules("linkedin", "no_infinite_search")
    pg = c["pagination"]
    url = "https://www.linkedin.com/search/results/all/?keywords=test"
    for on in (False, True):
        d = sw.defaults()
        if on:
            d["enabled"]["linkedin"] = {"no_infinite_search": True}
        sw.set_settings(d)
        t = page(url, wait=13)
        try:
            show("control %s — pagination item/anchor" % ("ON" if on else "OFF"),
                 counts(t, [s.strip() for s in pg["item"].split(",")] + [pg["anchor"], pg["container"]]))
            print("      pager buttons:", t.ev("document.querySelectorAll('[data-uta-pager]').length"),
                  "capped:", t.ev("document.querySelectorAll('[data-uta-capped]').length"))
            show("what the results list looks like now",
                 counts(t, ["div[componentkey]", "main ul > li", "main div[data-view-name]",
                            "[data-view-name='search-entity-result-universal-template']"]))
        finally:
            t.close()

    # ---- instagram: the notifications entry, and the badge that has no anchor
    print("\n== instagram/hide_notifications_entry (sourced:false)")
    t = page("https://www.instagram.com/")
    try:
        show("home", counts(t, rules("instagram", "hide_notifications_entry")["selectors"]))
        show("what the nav looks like", counts(t, [
            "svg[aria-label='Activity Feed']", "a[href='/'] div", "nav a svg"]))
    finally:
        t.close()

    sw.set_settings(sw.defaults())
    sw.close()


if __name__ == "__main__":
    main()
