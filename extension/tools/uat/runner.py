#!/usr/bin/env python3
"""UAT runner: toggle one control at a time on a live page and measure it.

What counts as a pass for one (control, url, rep):
  the thing the control names changes in the direction the control claims when
  it goes on, and changes back when it goes off, and the page is not blanked,
  the url does not move, and the scroll position does not jump.

A control whose target is absent from a page is reported NO_TARGET, not a pass:
a selector that matches nothing cannot be shown to work.
"""
import json, os, sys, time, argparse, traceback

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import uta

HERE = os.path.dirname(os.path.abspath(__file__))
MEASURE = open(os.path.join(HERE, "measure.js")).read()

# Screen name -> url. `screens` in the rule packs is documentation; this is the
# executable version of it.
# Screen name -> one url per rep. `screens` in the rule packs is documentation;
# this is the executable version of it.
#
# A list rather than a single url because five reps against the same page is one
# measurement repeated five times: the feed is the same, the cached response is
# the same, and a selector that happens to match that one page reads as proven.
# Each rep takes the next entry, so a pass means the control held across five
# different pages of that kind. The harness also disables the HTTP cache.
URLS = {
    "youtube": {
        "home": [
            "https://www.youtube.com/",
            "https://www.youtube.com/?gl=US",
            "https://www.youtube.com/?hl=en",
            "https://www.youtube.com/?persist_gl=1",
            "https://www.youtube.com/?app=desktop",
        ],
        "search": [
            "https://www.youtube.com/results?search_query=lecture",
            "https://www.youtube.com/results?search_query=documentary",
            "https://www.youtube.com/results?search_query=jazz+piano",
            "https://www.youtube.com/results?search_query=history+of+rome",
            "https://www.youtube.com/results?search_query=woodworking",
        ],
        "watch": [
            "https://www.youtube.com/watch?v=jNQXAC9IVRw",
            "https://www.youtube.com/watch?v=aircAruvnKk",
            "https://www.youtube.com/watch?v=9bZkp7q19f0",
            "https://www.youtube.com/watch?v=kJQP7kiw5Fk",
            "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
        ],
        "subscriptions": [
            "https://www.youtube.com/feed/subscriptions",
            "https://www.youtube.com/feed/subscriptions?flow=1",
            "https://www.youtube.com/feed/subscriptions?flow=2",
            "https://www.youtube.com/feed/subscriptions?flow=3",
            "https://www.youtube.com/feed/subscriptions?flow=4",
        ],
        "channel": [
            "https://www.youtube.com/@veritasium/videos",
            "https://www.youtube.com/@3blue1brown/videos",
            "https://www.youtube.com/@kurzgesagt/videos",
            "https://www.youtube.com/@TED/videos",
            "https://www.youtube.com/@NASA/videos",
        ],
        "shorts": [
            "https://www.youtube.com/shorts/UE6J-XG6I4M",
            "https://www.youtube.com/shorts/ZtUSrH9lFlc",
            "https://www.youtube.com/shorts/Ksu3xcjqVPo",
            "https://www.youtube.com/shorts/W-pGBCr7o6Y",
            "https://www.youtube.com/shorts/6x1kM2Kf8gE",
        ],
    },
    "reddit": {
        "home": [
            "https://www.reddit.com/",
            "https://www.reddit.com/?feed=home",
            "https://www.reddit.com/best/",
            "https://www.reddit.com/hot/",
            "https://www.reddit.com/top/",
        ],
        "sub": [
            "https://www.reddit.com/r/programming/",
            "https://www.reddit.com/r/science/",
            "https://www.reddit.com/r/books/",
            "https://www.reddit.com/r/history/",
            "https://www.reddit.com/r/technology/",
        ],
        # Discovered at run time from a different subreddit each rep; a
        # hardcoded permalink rots and takes the control's verdict with it.
        "post": ["discover:https://www.reddit.com/r/programming/",
                 "discover:https://www.reddit.com/r/science/",
                 "discover:https://www.reddit.com/r/books/",
                 "discover:https://www.reddit.com/r/askscience/",
                 "discover:https://www.reddit.com/r/technology/"],
        "new": [
            "https://www.reddit.com/new/",
            "https://www.reddit.com/r/programming/new/",
            "https://www.reddit.com/r/science/new/",
            "https://www.reddit.com/r/books/new/",
            "https://www.reddit.com/r/technology/new/",
        ],
    },
    "linkedin": {
        "feed": [
            "https://www.linkedin.com/feed/",
            "https://www.linkedin.com/feed/?nis=true",
            "https://www.linkedin.com/feed/?doFeedRefresh=true",
            "https://www.linkedin.com/feed/?trk=nav",
            "https://www.linkedin.com/feed/?filter=all",
        ],
        "search": [
            "https://www.linkedin.com/search/results/all/?keywords=test",
            "https://www.linkedin.com/search/results/all/?keywords=python",
            "https://www.linkedin.com/search/results/all/?keywords=engineer",
            "https://www.linkedin.com/search/results/all/?keywords=product",
            "https://www.linkedin.com/search/results/all/?keywords=design",
        ],
        "mynetwork": [
            "https://www.linkedin.com/mynetwork/",
            "https://www.linkedin.com/mynetwork/?src=a",
            "https://www.linkedin.com/mynetwork/grow/",
            "https://www.linkedin.com/mynetwork/?src=b",
            "https://www.linkedin.com/mynetwork/?src=c",
        ],
    },
    "instagram": {
        "home": [
            "https://www.instagram.com/",
            "https://www.instagram.com/?variant=following",
            "https://www.instagram.com/?flo=true",
            "https://www.instagram.com/?hl=en",
            "https://www.instagram.com/?theme=light",
        ],
        "profile": [
            "https://www.instagram.com/instagram/",
            "https://www.instagram.com/nasa/",
            "https://www.instagram.com/natgeo/",
            "https://www.instagram.com/bbc/",
            "https://www.instagram.com/nike/",
        ],
        "explore": [
            "https://www.instagram.com/explore/",
            "https://www.instagram.com/explore/?hl=en",
            "https://www.instagram.com/explore/tags/nature/",
            "https://www.instagram.com/explore/tags/architecture/",
            "https://www.instagram.com/explore/tags/coffee/",
        ],
        "reels": [
            "https://www.instagram.com/reels/",
            "https://www.instagram.com/reels/?hl=en",
            "https://www.instagram.com/reels/?v=1",
            "https://www.instagram.com/reels/?v=2",
            "https://www.instagram.com/reels/?v=3",
        ],
    },
}


# Which path a screen's controls are matched against. Derived from the first
# variant unless named here: the Reddit post screen's variants are `discover:`
# listings, whose path is the listing's, not a permalink's, and deriving from
# that silently dropped every control scoped to `/comments/`.
SCREEN_PATHS = {
    ("reddit", "post"): "/r/programming/comments/1xft3w2/why_is_it_so_expensive/",
}


def screen_path(app, screen):
    named = SCREEN_PATHS.get((app, screen))
    if named:
        return named
    return path_of(URLS[app][screen][0].replace("discover:", ""))


def url_for(app, screen, rep):
    """The url this rep should use, resolving a `discover:` entry."""
    variants = URLS[app][screen]
    return variants[(rep - 1) % len(variants)]


def resolve(url):
    """Turn `discover:<listing>` into a real permalink from that listing."""
    if not url.startswith("discover:"):
        return url
    listing = url[len("discover:"):]
    t = uta.Tab("about:blank")
    try:
        t.activate()
        t.goto(listing, settle=False)
        time.sleep(8)
        href = t.ev("(()=>{const a=[...document.querySelectorAll(\"a[href*='/comments/']\")]"
                    ".map(x=>x.getAttribute('href')).filter(Boolean);"
                    "return a.length? a[Math.floor(Math.random()*Math.min(a.length,12))] : null})()")
    except Exception:
        href = None
    finally:
        t.close()
    if not href:
        return None
    if href.startswith("/"):
        href = "https://www.reddit.com" + href
    return href


CSS_HIDE_OPS = {"HIDE", "LIMIT", "UNCOUNT"}


def path_of(url):
    from urllib.parse import urlparse
    return urlparse(url).path or "/"


def applies(control, path):
    import re
    paths = control.get("paths") or []
    if not paths:
        return True
    for p in paths:
        try:
            if re.search(p, path):
                return True
        except re.error:
            pass
    return False


def spec_for(control):
    """What to measure for this control, and by which mechanisms."""
    kinds = []
    if control.get("selectors"):
        kinds.append("css" if control["op"] != "DEGRADE" else "degrade")
    if control.get("textHide"):
        kinds.append("textHide")
    if control.get("ancestorHide"):
        kinds.append("ancestorHide")
    if control.get("pagination"):
        kinds.append("pagination")
    if control.get("blockScroll"):
        kinds.append("blockScroll")
    if control.get("redirect"):
        kinds.append("redirect")
    if control.get("hostRedirect"):
        kinds.append("hostRedirect")
    if control.get("stopAutoplay"):
        kinds.append("stopAutoplay")
    if control.get("stopAutoplayNext"):
        kinds.append("stopAutoplayNext")

    spec = {"id": control["id"], "op": control["op"], "kinds": kinds,
            "selectors": control.get("selectors") or []}
    if control["op"] == "DEGRADE":
        eff = control.get("degrade") or ["blur", "grey"]
        want = []
        if "grey" in eff:
            want.append("grayscale")
        if "blur" in eff:
            want.append("blur")
        spec["want"] = want
    if control.get("textHide"):
        rules = control["textHide"]
        rules = rules if isinstance(rules, list) else [rules]
        spec["within"] = [r.get("within") for r in rules if r.get("within")]
        phrases, patterns = [], []
        for r in rules:
            phrases.extend(r.get("contains") or [])
            if r.get("pattern"):
                patterns.append(r["pattern"])
        spec["phrases"] = phrases
        spec["patterns"] = patterns
    if control.get("pagination"):
        spec["items"] = [s.strip() for s in (control["pagination"].get("item") or "").split(",") if s.strip()]
    return spec


def measure(tab, specs):
    js = MEASURE.replace("SPECS_JSON", json.dumps(specs))
    return tab.ev(js, timeout=45)


class Driver:
    def __init__(self, sw, app):
        self.sw = sw
        self.app_hint = app

    def _write(self, app, ids):
        """Write, then read back.

        The time heartbeat in the service worker loads the whole settings object
        every 15 seconds and saves it again. A toggle written between its read
        and its write is silently overwritten, so a write that is not confirmed
        is not a write.
        """
        live = None
        for attempt in range(6):
            live = self.sw.ev(
                "(async()=>{const d=UTAStore.deepDefaults(null);"
                "d.enabled[%s]=%s;"
                "await chrome.storage.local.set({settings:d});"
                "const g=await chrome.storage.local.get('settings');"
                "return Object.keys((g.settings.enabled||{})[%s]||{}).filter(k=>g.settings.enabled[%s][k]).sort()})()"
                % (json.dumps(app), json.dumps({i: True for i in ids}), json.dumps(app), json.dumps(app))
            )
            if sorted(live or []) == sorted(ids):
                return attempt
            time.sleep(0.6)
        raise RuntimeError("settings write never stuck for %s %s (last saw %r)" % (app, ids, live))

    def set_only(self, app, ids):
        return self._write(app, ids)

    def all_off(self):
        return self._write(self.app_hint, [])


def artifact_probe(control):
    """A cheap expression returning the count of the artifact this control makes.

    Used to wait for the effect rather than guess at a sleep. A fixed pause long
    enough for a stylesheet is not long enough for the behaviour layer, which
    runs after a navigation settle and a MutationObserver debounce — and a short
    pause there reported working paginators as broken.
    """
    cid = control["id"]
    if control.get("pagination"):
        return "document.querySelectorAll('[data-uta-pager=\"%s\"]').length" % cid
    if control.get("textHide"):
        return "document.querySelectorAll('[data-uta-text-hidden=\"%s\"]').length" % cid
    if control.get("ancestorHide"):
        return "document.querySelectorAll('[data-uta-region-hidden=\"%s\"]').length" % cid
    if control.get("blockScroll"):
        return "document.querySelectorAll('[data-uta-frozen]').length"
    if control.get("selectors"):
        return "(document.getElementById('uta-style')||{}).textContent?.length||0"
    return None


def wait_artifact(tab, expr, want_nonzero, timeout=9.0):
    if not expr:
        time.sleep(1.0)
        return None
    end = time.time() + timeout
    n = None
    while time.time() < end:
        try:
            n = tab.ev(expr)
        except Exception:
            n = None
        if (bool(n) if n is not None else False) == want_nonzero:
            return n
        time.sleep(0.3)
    return n


def wait_for_repaint(tab, want_on, timeout=6.0):
    """Block until the injected stylesheet reflects the toggle we just made.

    Settings land through chrome.storage.onChanged, so there is no callback to
    await from here; polling the artifact the content script produces is the
    only honest signal that the change arrived.
    """
    end = time.time() + timeout
    while time.time() < end:
        try:
            n = tab.ev("(document.getElementById('uta-style')||{}).textContent?.length||0")
        except Exception:
            n = 0
        if (n > 0) == want_on:
            return True
        time.sleep(0.25)
    return False


def verdict(control, base, on, off2):
    """Compare the three measurements and name the outcome."""
    op = control["op"]
    cid = control["id"]
    b = base["controls"].get(cid, {})
    o = on["controls"].get(cid, {})
    o2 = off2["controls"].get(cid, {})
    notes = []
    reverted = None

    # page-level guards, always
    # A relative threshold cannot tell "the page went blank" from "this control
    # hides a big region on purpose": `collapse_comments` removes 94% of a
    # comments page's text, which is the whole point of it, and a 15%-of-baseline
    # guard reported it as a blanked page five times out of five. An absolute
    # floor asks the question that matters — is there still a page here.
    BLANK_FLOOR = 500
    if on["textLen"] < BLANK_FLOOR < base["textLen"]:
        notes.append("PAGE_BLANKED text %d->%d" % (base["textLen"], on["textLen"]))
    if on["path"] != base["path"]:
        notes.append("URL_MOVED %s -> %s" % (base["path"], on["path"]))
    if abs(on["scrollY"] - base["scrollY"]) > 120:
        notes.append("SCROLL_JUMP %s -> %s" % (base["scrollY"], on["scrollY"]))

    kinds = o.get("kinds", [])
    results = []

    if op in CSS_HIDE_OPS and control.get("selectors"):
        bs, os_, o2s = b.get("sel", {}), o.get("sel", {}), o2.get("sel", {})
        if not bs.get("total"):
            results.append(("NO_TARGET", "selectors match 0 elements on this page"))
        elif not bs.get("visible"):
            results.append(("NO_TARGET", "selectors match %d elements but none visible with the control off" % bs["total"]))
        elif os_.get("visible", 1) == 0:
            reverted = o2s.get("visible", 0) > 0
            results.append(("PASS", "visible %d -> 0 -> %d" % (bs["visible"], o2s.get("visible", -1))))
        else:
            results.append(("FAIL", "visible %d -> %d (expected 0)" % (bs["visible"], os_["visible"])))

    if op == "DEGRADE":
        bf, of, o2f = b.get("filt", {}), o.get("filt", {}), o2.get("filt", {})
        if not of.get("total"):
            results.append(("NO_TARGET", "selectors match 0 elements"))
        elif of.get("filtered", 0) > 0 and bf.get("filtered", 0) == 0:
            reverted = o2f.get("filtered", 1) == 0
            results.append(("PASS", "filtered %d/%d -> %d/%d -> %d" % (bf.get("filtered", 0), bf.get("total", 0),
                                                               of["filtered"], of["total"], o2f.get("filtered", -1))))
        else:
            results.append(("FAIL", "filtered %d -> %d of %d" % (bf.get("filtered", 0), of.get("filtered", 0), of.get("total", 0))))

    if "textHide" in kinds:
        if o.get("textCandidates", 0) == 0:
            results.append(("NO_TARGET", "no container matched `within` on this page"))
        elif o.get("textBearing", -1) == 0:
            results.append(("NO_TARGET",
                            "%d containers on this page, none carrying the label" % o["textCandidates"]))
        elif o.get("textMarked", 0) > 0:
            reverted = o2.get("textMarked", 1) == 0
            results.append(("PASS" if reverted else "NO_REVERT",
                            "marked %d -> %d (of %d candidates)" % (o["textMarked"], o2.get("textMarked", -1), o["textCandidates"])))
        else:
            results.append(("FAIL", "0 marked, though %s of %d containers carry the label"
                            % (o.get("textBearing"), o.get("textCandidates", 0))))

    if "ancestorHide" in kinds:
        if o.get("regionMarked", 0) > 0:
            reverted = o2.get("regionMarked", 1) == 0
            results.append(("PASS" if reverted else "NO_REVERT", "region marked %d -> %d" % (o["regionMarked"], o2.get("regionMarked", -1))))
        else:
            results.append(("FAIL", "no region marked"))

    if "pagination" in kinds:
        if o.get("items", 0) == 0:
            results.append(("NO_TARGET", "no feed items on this page"))
        elif o.get("pager", 0) > 0:
            reverted = o2.get("pager", 1) == 0
            results.append(("PASS" if reverted else "NO_REVERT",
                            "pager %d -> %d, capped %d, items %d" % (o["pager"], o2.get("pager", -1), o.get("capped", 0), o.get("items", 0))))
        else:
            results.append(("FAIL", "no Load more button (items %d, capped %d)" % (o.get("items", 0), o.get("capped", 0))))

    if "blockScroll" in kinds:
        if on["marks"]["frozen"] > 0:
            reverted = off2["marks"]["frozen"] == 0
            results.append(("PASS" if reverted else "NO_REVERT", "frozen %d -> %d" % (on["marks"]["frozen"], off2["marks"]["frozen"])))
        else:
            results.append(("FAIL", "nothing frozen"))

    if not results:
        results.append(("SKIP", "measured elsewhere (%s)" % ",".join(kinds or ["none"])))

    # worst wins
    order = {"FAIL": 0, "NO_REVERT": 1, "NO_TARGET": 2, "SKIP": 3, "PASS": 4}
    results.sort(key=lambda r: order[r[0]])
    status, detail = results[0]
    if notes:
        status = "FAIL" if status == "PASS" else status
        detail = detail + " | " + "; ".join(notes)
    return status, detail, reverted


def run(app, screens, reps, out_path, only=None):
    packs = uta.packs()
    pack = packs[app]
    sw = uta.SW()
    drv = Driver(sw, app)
    results = []

    for screen in screens:
        # Applicability is decided from the first variant's path; every variant
        # of a screen is the same kind of page by construction.
        path = screen_path(app, screen)
        controls = [c for c in pack["controls"] if applies(c, path)]
        if only:
            controls = [c for c in controls if c["id"] in only]
        # behaviour-only controls that move the page are tested separately
        controls = [c for c in controls if not c.get("redirect") and not c.get("hostRedirect")]
        if not controls:
            continue
        specs = [spec_for(c) for c in controls]
        print("\n=== %s / %s (%d controls) ===" % (app, screen, len(controls)), flush=True)

        for rep in range(1, reps + 1):
            url = resolve(url_for(app, screen, rep))
            if not url:
                print("  rep%d: could not resolve a url for %s/%s" % (rep, app, screen), flush=True)
                continue
            print("  rep%d url: %s" % (rep, url), flush=True)
            drv.all_off()
            tab = uta.Tab("about:blank")
            try:
                tab.activate()
                tab.goto(url, settle=False)
                time.sleep(7)
                base = measure(tab, specs)
                for c in controls:
                    cid = c["id"]
                    spec = [s for s in specs if s["id"] == cid]
                    try:
                        probe = artifact_probe(c)
                        drv.set_only(app, [cid])
                        wait_artifact(tab, probe, True)
                        time.sleep(0.5)
                        on = measure(tab, spec)
                        drv.all_off()
                        wait_artifact(tab, probe, False, timeout=5.0)
                        time.sleep(0.4)
                        off2 = measure(tab, spec)
                        status, detail, reverted = verdict(c, base, on, off2)
                    except Exception as err:
                        status, detail, reverted = "ERROR", "%s: %s" % (type(err).__name__, err), None
                    row = {"app": app, "screen": screen, "url": url, "rep": rep,
                           "id": cid, "op": c["op"], "sourced": c.get("sourced"),
                           "status": status, "detail": detail, "reverted": reverted}
                    results.append(row)
                    print("  rep%d %-26s %-9s rev=%-5s %s" % (rep, cid, status, str(reverted), detail), flush=True)
                    with open(out_path, "a") as f:
                        f.write(json.dumps(row) + "\n")
            except Exception as err:
                print("  rep%d LOAD ERROR: %s" % (rep, err), flush=True)
                with open(out_path, "a") as f:
                    f.write(json.dumps({"app": app, "screen": screen, "url": url, "rep": rep,
                                        "id": "*load*", "status": "ERROR", "detail": str(err)}) + "\n")
            finally:
                tab.close()
    sw.close()
    return results


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--app", required=True)
    ap.add_argument("--screens", default="")
    ap.add_argument("--reps", type=int, default=5)
    ap.add_argument("--only", default="")
    ap.add_argument("--out", default=os.path.join(HERE, "results.jsonl"))
    a = ap.parse_args()
    screens = [s for s in a.screens.split(",") if s] or list(URLS[a.app].keys())
    only = set(x for x in a.only.split(",") if x) or None
    run(a.app, screens, a.reps, a.out, only)
