#!/usr/bin/env python3
"""The three controls that passed on some pages and not others.

Each is given more pages than the sweep did, so the result is a rate rather
than a coin toss, and each failure is checked against whether the surface was
there at all — a control cannot be faulted for not hiding something the page
did not render.
"""
import json, os, sys, time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import uta

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "followup.jsonl")
rows = []


def record(case, rep, status, detail):
    row = {"case": case, "rep": rep, "status": status, "detail": detail}
    rows.append(row)
    with open(OUT, "a") as f:
        f.write(json.dumps(row) + "\n")
    print("  %-34s rep%-2d %-10s %s" % (case, rep, status, detail), flush=True)


def page(url, wait):
    t = uta.Tab("about:blank")
    t.activate()
    t.goto(url, settle=False)
    time.sleep(wait)
    return t


# ---------------------------------------------------------------------------
# instagram/hide_stories_tray — found by a structural climb, not a selector
IG_PAGES = ["https://www.instagram.com/", "https://www.instagram.com/?variant=following",
            "https://www.instagram.com/?flo=true", "https://www.instagram.com/?hl=en",
            "https://www.instagram.com/?theme=light", "https://www.instagram.com/?a=1",
            "https://www.instagram.com/?a=2", "https://www.instagram.com/?a=3",
            "https://www.instagram.com/?a=4", "https://www.instagram.com/?a=5"]


def stories_tray(sw):
    for rep, url in enumerate(IG_PAGES, 1):
        d = sw.defaults(); d["enabled"]["instagram"] = {"hide_stories_tray": True}
        sw.set_settings(d)
        t = page(url, 13)
        try:
            # was there a tray to find?
            present = t.ev("(()=>({stories:document.querySelectorAll(\"a[href^='/stories/']\").length,"
                           "articles:document.querySelectorAll('main article').length,"
                           "imgs:document.querySelectorAll('main img').length}))()")
            marked = t.ev("document.querySelectorAll('[data-uta-region-hidden=\"hide_stories_tray\"]').length")
            if marked:
                record("ig/hide_stories_tray", rep, "PASS",
                       "region marked %d (story links %d)" % (marked, present["stories"]))
            elif present["stories"] == 0:
                record("ig/hide_stories_tray", rep, "NO_TARGET",
                       "no story links on this load — nothing to hide")
            else:
                record("ig/hide_stories_tray", rep, "FAIL",
                       "%d story links present but no region marked (articles %d, imgs %d)"
                       % (present["stories"], present["articles"], present["imgs"]))
        finally:
            t.close()


# ---------------------------------------------------------------------------
# linkedin/no_infinite_search — the item selector matched 3 rows on two searches
LI_QUERIES = ["test", "python", "engineer", "product", "design",
              "data", "manager", "nurse", "london", "sales"]


def search_pager(sw):
    for rep, q in enumerate(LI_QUERIES, 1):
        d = sw.defaults(); d["enabled"]["linkedin"] = {"no_infinite_search": True}
        sw.set_settings(d)
        t = page("https://www.linkedin.com/search/results/all/?keywords=" + q, 14)
        try:
            n = t.ev("""(()=>{const sel="div[componentkey^='SearchResults_blended_search_cluster'] ul > li,"
              +"div[componentkey^='SearchResults_bserp_lazy_column'] ul > li";
              return {items:document.querySelectorAll(sel).length,
                      rows:document.querySelectorAll('div[componentkey]').length,
                      pager:document.querySelectorAll('[data-uta-pager]').length,
                      capped:document.querySelectorAll('[data-uta-capped]').length}})()""")
            if n["pager"]:
                record("li/no_infinite_search", rep, "PASS",
                       "q=%-9s items=%-3d capped=%-3d pager=1" % (q, n["items"], n["capped"]))
            else:
                record("li/no_infinite_search", rep, "FAIL",
                       "q=%-9s items=%-3d (page has %d componentkey rows) no pager"
                       % (q, n["items"], n["rows"]))
        finally:
            t.close()


# ---------------------------------------------------------------------------
# reddit/hide_more_replies — only exists on a post with a deep comment tree
RD_LISTINGS = ["https://www.reddit.com/r/AskReddit/", "https://www.reddit.com/r/explainlikeimfive/",
               "https://www.reddit.com/r/askscience/", "https://www.reddit.com/r/NoStupidQuestions/",
               "https://www.reddit.com/r/todayilearned/"]
RD_SELECTORS = None


def deep_posts():
    """Permalinks to the most-commented post of each listing."""
    out = []
    for listing in RD_LISTINGS:
        t = page(listing, 9)
        try:
            href = t.ev("""(()=>{const posts=[...document.querySelectorAll('shreddit-post')];
              posts.sort((a,b)=>(+b.getAttribute('comment-count')||0)-(+a.getAttribute('comment-count')||0));
              const p=posts[0]; if(!p) return null;
              return [p.getAttribute('permalink'), +p.getAttribute('comment-count')||0]})()""")
        except Exception:
            href = None
        finally:
            t.close()
        if href and href[0]:
            url = href[0]
            if url.startswith("/"):
                url = "https://www.reddit.com" + url
            out.append((url, href[1]))
    return out


def more_replies(sw):
    import json as _j
    pack = uta.packs()["reddit"]
    sel = [c for c in pack["controls"] if c["id"] == "hide_more_replies"][0]["selectors"]
    posts = deep_posts()
    if not posts:
        record("rd/hide_more_replies", 1, "FAIL", "could not find a post to test")
        return
    for rep, (url, comments) in enumerate(posts, 1):
        for on in (False, True):
            d = sw.defaults()
            if on:
                d["enabled"]["reddit"] = {"hide_more_replies": True}
            sw.set_settings(d)
            t = page(url, 13)
            try:
                t.ev("window.scrollBy(0,1500)")
                time.sleep(3)
                got = t.ev("""(()=>{let n=0,v=0; for (const s of %s) {
                  let e; try{e=document.querySelectorAll(s)}catch(err){continue}
                  for (const x of e){n++; if(x.getClientRects().length) v++;}} return {n,v}})()"""
                           % _j.dumps(sel))
                if not on:
                    base = got
                else:
                    if base["v"] == 0:
                        record("rd/hide_more_replies", rep, "NO_TARGET",
                               "no 'more replies' control on a post with %d comments" % comments)
                    else:
                        record("rd/hide_more_replies", rep, "PASS" if got["v"] == 0 else "FAIL",
                               "visible %d -> %d (%d comments)" % (base["v"], got["v"], comments))
            finally:
                t.close()


if __name__ == "__main__":
    sw = uta.SW()
    try:
        print("##### instagram/hide_stories_tray, 10 pages #####")
        stories_tray(sw)
        print("\n##### linkedin/no_infinite_search, 10 queries #####")
        search_pager(sw)
        print("\n##### reddit/hide_more_replies, most-commented post of 5 listings #####")
        more_replies(sw)
    finally:
        try:
            sw.set_settings(sw.defaults())
        except Exception:
            pass
        sw.close()
    for name in ("ig/hide_stories_tray", "li/no_infinite_search", "rd/hide_more_replies"):
        rs = [r for r in rows if r["case"] == name]
        if rs:
            print("\n%-26s PASS %d  FAIL %d  NO_TARGET %d  of %d"
                  % (name,
                     sum(1 for r in rs if r["status"] == "PASS"),
                     sum(1 for r in rs if r["status"] == "FAIL"),
                     sum(1 for r in rs if r["status"] == "NO_TARGET"), len(rs)))
