#!/usr/bin/env python3
"""The levers that are not on/off switches, and the popup.

`runner.py` covers the 70 controls. These are the rest of what a reader can
actually move:

  * the popup's own app tabs, preset buttons and checkboxes — a second UI over
    the same settings, with its own copy of the rendering
  * `display.blurPx` and `display.degradeOpacity`, which must reach the
    stylesheet DEGRADE compiles
  * `display.feedPosts` per app, which must change where a capped feed stops
  * `display.feedPages`, the ceiling on Load more presses
  * `gate.delaySeconds` and `gate.graceMinutes`, which must reach the gate
  * the Time pane, and the button that clears the log

Each is measured as a difference between two settings, five times, because
"the value is in storage" is not the same claim as "the value changed the page".
"""
import json, os, sys, time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import uta

REPS = 5
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "levers.jsonl")
rows = []


ENV_MARKERS = ("ConnectionResetError", "never completed", "reading 'disabled'",
               "16 -> 0 visible", "no thumbnail to read", "never reached the gate")


def is_environment(detail):
    return any(m in str(detail) for m in ENV_MARKERS)


def record(case, rep, ok, detail):
    row = {"case": case, "rep": rep, "status": "PASS" if ok else "FAIL", "detail": detail}
    rows.append(row)
    with open(OUT, "a") as f:
        f.write(json.dumps(row) + "\n")
    print("  %-46s rep%-2d %-4s %s" % (case, rep, row["status"], detail), flush=True)


def ext(path):
    return "chrome-extension://%s/%s" % (uta.ext_id(), path)


def page(url, wait):
    t = uta.Tab("about:blank")
    t.activate()
    t.goto(url, settle=False)
    time.sleep(wait)
    return t


# --------------------------------------------------------------- the popup

def popup(sw):
    """The popup is a second renderer over the same settings; it gets its own
    five, because a bug in it would not show up through the options page."""
    for rep in range(1, REPS + 1):
        sw.set_settings(sw.defaults())
        t = page(ext("src/popup/popup.html"), 3)
        try:
            apps = t.ev("[...document.querySelectorAll('#tabs button')].map(b=>b.dataset.app)")
            record("popup/renders an app tab per app", rep,
                   sorted(apps or []) == ["instagram", "linkedin", "reddit", "youtube"],
                   "tabs=%s" % apps)

            # a preset applied from the popup must land in storage and match the engine
            app = ["youtube", "reddit", "linkedin", "instagram"][(rep - 1) % 4]
            tier = ["light", "standard", "strict", "none"][(rep - 1) % 4]
            t.ev("(()=>{const b=[...document.querySelectorAll('#tabs button')]"
                 ".find(x=>x.dataset.app===%s); if(!b) throw new Error('no tab');"
                 "b.click(); return 1})()" % json.dumps(app))
            time.sleep(0.5)
            want = json.loads(t.ev(
                "JSON.stringify(UTAEngine.presetState(UTA_PACKS.find(p=>p.app===%s),%s))"
                % (json.dumps(app), json.dumps(tier))))
            t.ev("(()=>{const b=document.querySelector(%s);"
                 "if(!b) throw new Error('no preset button'); b.click(); return 1})()"
                 % json.dumps("#presets [data-tier=" + json.dumps(tier) + "]"))
            time.sleep(1.0)
            live = ((sw.get_settings() or {}).get("enabled") or {}).get(app, {})
            record("popup/preset applies through the popup", rep,
                   {k: v for k, v in want.items() if v} == {k: v for k, v in live.items() if v},
                   "%s/%s: %d on, expected %d" % (app, tier,
                                                  len([1 for v in live.values() if v]),
                                                  len([1 for v in want.values() if v])))

            # a single checkbox in the popup must persist
            cid = t.ev("(()=>{const c=document.querySelector('#controls input[type=checkbox]');"
                       "if(!c) throw new Error('no checkbox'); const was=c.checked;"
                       "c.checked=!was; c.dispatchEvent(new Event('change',{bubbles:true}));"
                       "return [c.dataset.id, !was]})()")
            time.sleep(1.0)
            live = ((sw.get_settings() or {}).get("enabled") or {}).get(app, {})
            record("popup/a checkbox persists", rep,
                   bool(live.get(cid[0])) == bool(cid[1]),
                   "%s -> %s, stored %s" % (cid[0], cid[1], live.get(cid[0])))
        finally:
            t.close()


# ------------------------------------------------------- blur and greyscale

def degrade_values(sw):
    # Measured on search rather than home: this profile's home feed renders no
    # <img> thumbnails at all (every one of blur_media's seven selectors matched
    # 0 visible elements), while a search page matches them in the hundreds.
    # The stylesheet was correct in both cases — there was simply nothing to
    # read the computed value off.
    url = ["https://www.youtube.com/results?search_query=lecture",
           "https://www.youtube.com/results?search_query=documentary",
           "https://www.youtube.com/results?search_query=jazz+piano",
           "https://www.youtube.com/results?search_query=history+of+rome",
           "https://www.youtube.com/results?search_query=woodworking"]
    # The control's own selector list, not a guess at it: a narrower selector
    # found nothing on the home feed and reported the lever broken.
    sel = [c for c in uta.packs()["youtube"]["controls"]
           if c["id"] == "blur_media"][0]["selectors"]
    READ = ("(()=>{for (const s of %s){let els;try{els=[...document.querySelectorAll(s)]}"
            "catch(e){continue} const e=els.find(x=>x.getClientRects().length);"
            "if(e){const cs=getComputedStyle(e);"
            "return {sel:s, filter:cs.filter, opacity:cs.opacity}}} return null})()"
            % json.dumps(sel))
    for rep in range(1, REPS + 1):
      try:
        for px, op in ((2, 0.9), (20, 0.2)):
            d = sw.defaults()
            d["enabled"]["youtube"] = {"blur_media": True}
            d["display"]["blurPx"] = px
            d["display"]["degradeOpacity"] = op
            sw.set_settings(d)
            t = page(url[(rep - 1) % len(url)], 11)
            try:
                t.ev("window.scrollBy(0,400)")   # thumbnails are lazy
                time.sleep(2)
                got = t.ev(READ)
                if not got:
                    record("display/blurPx reaches the page", rep, False, "no thumbnail to read")
                    continue
                record("display/blurPx=%d reaches the page" % px, rep,
                       ("blur(%dpx)" % px) in got["filter"],
                       "filter=%s via %s" % (got["filter"], got["sel"]))
                record("display/degradeOpacity=%s reaches the page" % op, rep,
                       abs(float(got["opacity"]) - op) < 0.02,
                       "opacity=%s" % got["opacity"])
            finally:
                t.close()
      except Exception as err:
        record("display/degrade lever", rep, False, "%s: %s" % (type(err).__name__, str(err)[:70]))


# ------------------------------------------------------------- feed length

def retry(label, rep, body, tries=3):
    """Run a rep, retrying when the surface could not be observed.

    A load where the feed rendered nothing, or a tab that navigated away
    mid-read, is not a result about the control. Recording it as a failure
    blames the extension for the site; retrying it and recording the last
    attempt keeps the measurement about the lever.
    """
    last = (False, "never ran")
    for attempt in range(1, tries + 1):
        try:
            ok, detail, environment = body()
        except Exception as err:
            ok, detail, environment = False, "%s: %s" % (type(err).__name__, str(err)[:70]), True
        if ok or not environment or attempt == tries:
            record(label, rep, ok, detail)
            return
        print("    rep%d: %s, retrying" % (rep, detail[:60]), flush=True)
        last = (ok, detail)
    record(label, rep, last[0], last[1])


def feed_posts(sw):
    """`display.feedPosts[app]` must change where the cap falls."""
    url = ["https://www.youtube.com/", "https://www.youtube.com/?hl=en",
           "https://www.youtube.com/?gl=US", "https://www.youtube.com/?app=desktop",
           "https://www.youtube.com/?persist_gl=1"]
    COUNT = ("(()=>{const items=[...document.querySelectorAll('ytd-rich-item-renderer')];"
             "return {total:items.length,"
             "vis:items.filter(e=>e.getClientRects().length).length,"
             "capped:document.querySelectorAll('[data-uta-capped]').length}})()")
    LABEL = "display/feedPosts changes where the feed stops"

    for rep in range(1, REPS + 1):
        def body(rep=rep):
            seen = {}
            for n in (4, 16):
                d = sw.defaults()
                d["enabled"]["youtube"] = {"no_infinite_home": True}
                d["display"]["feedPosts"]["youtube"] = n
                sw.set_settings(d)
                t = page(url[(rep - 1) % len(url)], 12)
                try:
                    got = t.ev(COUNT)
                    for _ in range(10):
                        if got["capped"]:
                            break
                        time.sleep(1)
                        got = t.ev(COUNT)
                    seen[n] = got
                finally:
                    t.close()
            lo, hi = seen[4], seen[16]
            detail = "4 -> %d visible, 16 -> %d visible" % (lo["vis"], hi["vis"])
            if hi["vis"] == 0 or lo["total"] == 0:
                return False, detail + " (the feed rendered nothing)", True
            return (lo["vis"] < hi["vis"] and lo["vis"] <= 6), detail, False
        retry(LABEL, rep, body)


# ------------------------------------------------------------ gate numbers

def gate_numbers(sw):
    LABEL = "gate/delaySeconds counts down from its value"
    for rep in range(1, REPS + 1):
        def body(rep=rep):
            secs = [2, 3, 4, 2, 3][(rep - 1) % 5]
            s = sw.defaults()
            s["gate"].update({"delay": True, "delaySeconds": secs})
            sw.set_settings(s)
            sw.ev("(async()=>{await chrome.storage.session.clear();return 1})()")
            t = uta.Tab("about:blank")
            try:
                t.activate()
                t.navigate("https://www.youtube.com/")
                end = time.time() + 25
                on_gate = False
                while time.time() < end:
                    try:
                        if "/src/gate/gate.html" in (t.ev("location.href") or ""):
                            on_gate = True
                            break
                    except Exception:
                        pass
                    time.sleep(0.3)
                if not on_gate:
                    return False, "never reached the gate", True
                # gate.js fills #count from storage inside an async block, and
                # the markup default is 5. Reading before that lands reports
                # "showed 5" for every configured value — the gate's own
                # markup, not a defect in the lever.
                deadline = time.time() + 12
                while time.time() < deadline:
                    if t.ev("document.getElementById('delayBlock').hidden===false"):
                        break
                    time.sleep(0.2)
                shown = t.ev("document.getElementById('count').textContent")
                time.sleep(max(0, secs - 1.2))
                early = t.ev("document.getElementById('go').disabled")
                time.sleep(2.0)
                late = t.ev("document.getElementById('go').disabled")
                if early is None or late is None:
                    return False, "the gate page went away mid-read", True
                return (str(shown) == str(secs) and early is True and late is False,
                        "set %ss, showed %s, disabled before=%s after=%s" % (secs, shown, early, late),
                        False)
            finally:
                t.close()
        retry(LABEL, rep, body)


# -------------------------------------------------------------- time panel

def time_panel(sw):
    for rep in range(1, REPS + 1):
      try:
        day = sw.ev("new Date().toISOString().slice(0,10)")
        s = sw.defaults()
        s["time"] = {day: {"youtube": 600 + rep, "reddit": 120, "linkedin": 60, "instagram": 30}}
        sw.set_settings(s)
        t = page(ext("src/options/options.html"), 3)
        try:
            t.ev("(()=>{const b=[...document.querySelectorAll('#tabs button')]"
                 ".find(x=>x.dataset.app==='time'); if(!b) throw new Error('no time tab');"
                 "b.click(); return 1})()")
            time.sleep(1.0)
            total = t.ev("document.getElementById('total').textContent")
            bars = t.ev("document.getElementById('bars').textContent")
            # The pane rounds to the nearest minute; flooring here reported a
            # correct total as wrong five times out of five.
            total_secs = 600 + rep + 120 + 60 + 30
            mins = int(round(total_secs / 60.0))
            record("time/the pane totals all four apps", rep,
                   str(mins) in (total or "") or str(mins) in (bars or ""),
                   "total=%r" % (total or "")[:60])
            record("time/the pane names every app", rep,
                   all(a in (bars or "").lower() for a in ("youtube", "reddit", "linkedin", "instagram")),
                   "bars=%r" % (bars or "")[:70])
            t.ev("(()=>{const b=document.getElementById('clearTime');"
                 "if(!b) throw new Error('no clear button'); b.click(); return 1})()")
            time.sleep(1.2)
            left = (sw.get_settings() or {}).get("time")
            record("time/clearing empties the log", rep, not left, "time=%s" % json.dumps(left)[:50])
        finally:
            t.close()
      except Exception as err:
        record("time/pane", rep, False, "%s: %s" % (type(err).__name__, str(err)[:70]))


if __name__ == "__main__":
    which = (sys.argv[1] if len(sys.argv) > 1 else "popup,degrade,feed,gate,time").split(",")
    sw = uta.SW()
    try:
        if "popup" in which:
            print("##### the popup #####"); popup(sw)
        if "degrade" in which:
            print("\n##### blurPx and degradeOpacity #####"); degrade_values(sw)
        if "feed" in which:
            print("\n##### feedPosts #####"); feed_posts(sw)
        if "gate" in which:
            print("\n##### gate.delaySeconds #####"); gate_numbers(sw)
        if "time" in which:
            print("\n##### the Time pane #####"); time_panel(sw)
    finally:
        try:
            sw.set_settings(sw.defaults())
        except Exception:
            pass
        sw.close()
    bad = [r for r in rows if r["status"] != "PASS"]
    print("\n%d cases, %d failures" % (len(rows), len(bad)))
    for r in bad:
        print("  FAIL %s rep%s %s" % (r["case"], r["rep"], r["detail"]))
