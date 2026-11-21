#!/usr/bin/env python3
"""UAT for everything that is not a stylesheet: the gate, the redirects, the
time log, the presets, and the two extension UIs.

Each case runs REPS times and must come out the same way every time. A case
that passes four times and fails once is reported as a failure, because
inconsistency is the defect being looked for.
"""
import json, os, sys, time, argparse
from urllib.parse import urlparse

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import uta

REPS = 5
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "behaviours.jsonl")
rows = []


def record(case, rep, ok, detail):
    row = {"case": case, "rep": rep, "status": "PASS" if ok else "FAIL", "detail": detail}
    rows.append(row)
    with open(OUT, "a") as f:
        f.write(json.dumps(row) + "\n")
    print("  %-42s rep%d %-4s %s" % (case, rep, row["status"], detail), flush=True)
    return ok


def gate_settings(sw, **kw):
    s = sw.defaults()
    s["gate"].update(kw)
    sw.set_settings(s)
    # The gate reads chrome.storage.session for its pass window; a stale window
    # from a previous case would make the next one look like "no gate".
    sw.ev("(async()=>{await chrome.storage.session.clear();return 1})()")


def enable(sw, app, ids, **gate):
    s = sw.defaults()
    s["enabled"][app] = {i: True for i in ids}
    if gate:
        s["gate"].update(gate)
    sw.set_settings(s)
    sw.ev("(async()=>{await chrome.storage.session.clear();return 1})()")


def wait_url(tab, pred, timeout=30):
    end = time.time() + timeout
    last = None
    while time.time() < end:
        try:
            last = tab.ev("location.href")
        except Exception:
            pass
        if last and pred(last):
            return last
        time.sleep(0.4)
    return last


# ---------------------------------------------------------------- the gate

def test_gate(sw):
    eid = uta.ext_id()
    GATE = "chrome-extension://" + eid + "/src/gate/gate.html"

    # off by default
    for rep in range(1, REPS + 1):
        gate_settings(sw)
        t = uta.Tab("about:blank"); t.activate()
        try:
            t.navigate("https://www.youtube.com/")
            u = wait_url(t, lambda x: "youtube.com" in x or GATE in x, 25)
            record("gate/off-by-default lands on site", rep, u and "youtube.com" in u and GATE not in u, str(u)[:80])
        finally:
            t.close()

    # delay only
    for rep in range(1, REPS + 1):
        gate_settings(sw, delay=True, delaySeconds=2)
        t = uta.Tab("about:blank"); t.activate()
        try:
            t.navigate("https://www.youtube.com/")
            u = wait_url(t, lambda x: GATE in x, 25)
            if not (u and GATE in u):
                record("gate/delay intercepts", rep, False, "never reached the gate: %s" % str(u)[:70]); continue
            qs = t.ev("new URLSearchParams(location.search).get('to')")
            early = t.ev("document.getElementById('go').disabled")
            time.sleep(3.2)
            late = t.ev("document.getElementById('go').disabled")
            ok = (early is True) and (late is False) and qs == "https://www.youtube.com/"
            record("gate/delay intercepts", rep, ok, "disabled %s->%s to=%s" % (early, late, qs))
            t.ev("document.getElementById('go').click()")
            u2 = wait_url(t, lambda x: "youtube.com" in x, 25)
            record("gate/delay lets through", rep, bool(u2 and "youtube.com" in u2), str(u2)[:70])
        finally:
            t.close()

    # confirm, no phrase: the word "continue"
    for rep in range(1, REPS + 1):
        gate_settings(sw, confirm=True, phrase="")
        t = uta.Tab("about:blank"); t.activate()
        try:
            t.navigate("https://www.reddit.com/")
            u = wait_url(t, lambda x: GATE in x, 25)
            if not (u and GATE in u):
                record("gate/confirm intercepts", rep, False, "never reached the gate: %s" % str(u)[:70]); continue
            t.ev("(()=>{const f=document.getElementById('field');f.value='nope';f.dispatchEvent(new Event('input'));return 1})()")
            wrong = t.ev("document.getElementById('go').disabled")
            t.ev("(()=>{const f=document.getElementById('field');f.value='continue';f.dispatchEvent(new Event('input'));return 1})()")
            right = t.ev("document.getElementById('go').disabled")
            record("gate/confirm needs the word", rep, wrong is True and right is False, "wrong=%s right=%s" % (wrong, right))
            t.ev("document.getElementById('go').click()")
            u2 = wait_url(t, lambda x: "reddit.com" in x, 25)
            record("gate/confirm lets through", rep, bool(u2 and "reddit.com" in u2), str(u2)[:70])
        finally:
            t.close()

    # confirm with the reader's own sentence: any real answer
    for rep in range(1, REPS + 1):
        gate_settings(sw, confirm=True, phrase="what are you here for?")
        t = uta.Tab("about:blank"); t.activate()
        try:
            t.navigate("https://www.instagram.com/")
            u = wait_url(t, lambda x: GATE in x, 25)
            if not (u and GATE in u):
                record("gate/phrase intercepts", rep, False, "never reached the gate: %s" % str(u)[:70]); continue
            shown = t.ev("document.getElementById('ask').textContent")
            t.ev("(()=>{const f=document.getElementById('field');f.value='ab';f.dispatchEvent(new Event('input'));return 1})()")
            short = t.ev("document.getElementById('go').disabled")
            t.ev("(()=>{const f=document.getElementById('field');f.value='to message a friend';f.dispatchEvent(new Event('input'));return 1})()")
            long_ = t.ev("document.getElementById('go').disabled")
            ok = short is True and long_ is False and "what are you here for" in (shown or "").lower()
            record("gate/phrase shown and accepts answer", rep, ok, "shown=%r short=%s long=%s" % ((shown or "")[:40], short, long_))
            t.ev("document.getElementById('go').click()")
            u2 = wait_url(t, lambda x: "instagram.com" in x, 25)
            record("gate/phrase lets through", rep, bool(u2 and "instagram.com" in u2), str(u2)[:70])
        finally:
            t.close()

    # the pass window, and no loop back into the gate
    for rep in range(1, REPS + 1):
        gate_settings(sw, delay=True, delaySeconds=1, graceMinutes=60)
        t = uta.Tab("about:blank"); t.activate()
        try:
            t.navigate("https://www.youtube.com/")
            u = wait_url(t, lambda x: GATE in x, 25)
            if not (u and GATE in u):
                record("gate/grace window", rep, False, "never reached the gate"); continue
            time.sleep(2.2)
            t.ev("document.getElementById('go').click()")
            u2 = wait_url(t, lambda x: "youtube.com" in x, 25)
            hist = t.ev("history.length")
            # second visit inside the window must not be gated
            t.navigate("https://www.youtube.com/feed/subscriptions")
            u3 = wait_url(t, lambda x: "subscriptions" in x or GATE in x, 25)
            ok = bool(u2 and "youtube.com" in u2) and bool(u3 and GATE not in u3)
            record("gate/grace window, no re-gate", rep, ok, "after pass=%s second=%s hist=%s" % (str(u2)[:40], str(u3)[:55], hist))
        finally:
            t.close()

    # askEveryVisit: a short window only, so the next visit is gated again
    for rep in range(1, REPS + 1):
        gate_settings(sw, delay=True, delaySeconds=1, askEveryVisit=True)
        t = uta.Tab("about:blank"); t.activate()
        try:
            t.navigate("https://www.youtube.com/")
            u = wait_url(t, lambda x: GATE in x, 25)
            if not (u and GATE in u):
                record("gate/askEveryVisit re-gates", rep, False, "never reached the gate"); continue
            time.sleep(2.2)
            t.ev("document.getElementById('go').click()")
            wait_url(t, lambda x: "youtube.com" in x, 25)
            time.sleep(16)  # the 15s grace must have lapsed
            t.navigate("https://www.youtube.com/feed/subscriptions")
            u3 = wait_url(t, lambda x: GATE in x, 25)
            record("gate/askEveryVisit re-gates", rep, bool(u3 and GATE in u3), str(u3)[:70])
        finally:
            t.close()


# ------------------------------------------------------------- redirects

# One start url per rep. A redirect is a function of the url, so repeating one
# url five times tests one input five times.
REDIRECTS = [
    ("youtube", "redirect_shorts",
     ["https://www.youtube.com/shorts/UE6J-XG6I4M", "https://www.youtube.com/shorts/ZtUSrH9lFlc",
      "https://www.youtube.com/shorts/Ksu3xcjqVPo", "https://www.youtube.com/shorts/W-pGBCr7o6Y",
      "https://www.youtube.com/shorts/6x1kM2Kf8gE"],
     lambda u, s: "/watch" in u and s.rstrip("/").split("/")[-1] in u,
     lambda u, s: "/shorts/" in u),
    ("reddit", "force_old_reddit",
     ["https://www.reddit.com/r/programming/", "https://www.reddit.com/r/science/",
      "https://www.reddit.com/", "https://www.reddit.com/r/books/",
      "https://www.reddit.com/r/technology/"],
     lambda u, s: urlparse(u).hostname == "old.reddit.com",
     lambda u, s: urlparse(u).hostname == "www.reddit.com"),
    ("linkedin", "land_on_messaging",
     ["https://www.linkedin.com/feed/", "https://www.linkedin.com/",
      "https://www.linkedin.com/feed/foryou/", "https://www.linkedin.com/feed/?nis=true",
      "https://www.linkedin.com/feed/"],
     lambda u, s: "/messaging" in u,
     lambda u, s: "/messaging" not in u),
    ("instagram", "land_on_dms",
     ["https://www.instagram.com/", "https://www.instagram.com/?hl=en",
      "https://www.instagram.com/?x=1", "https://www.instagram.com/?theme=light",
      "https://www.instagram.com/?v=2"],
     lambda u, s: "/direct/" in u,
     lambda u, s: urlparse(u).path == "/"),
]


def test_redirects(sw):
    for app, cid, starts, want_on, want_off in REDIRECTS:
        # negative control: off means no redirect
        for rep in range(1, REPS + 1):
            start = starts[(rep - 1) % len(starts)]
            enable(sw, app, [])
            t = uta.Tab("about:blank"); t.activate()
            try:
                t.navigate(start)
                time.sleep(6)
                u = t.ev("location.href")
                record("redirect/%s OFF stays put" % cid, rep, bool(u and want_off(u, start)),
                       "%s  <- %s" % (str(u)[:60], start.split("//")[-1][:34]))
            finally:
                t.close()
        for rep in range(1, REPS + 1):
            start = starts[(rep - 1) % len(starts)]
            enable(sw, app, [cid])
            t = uta.Tab("about:blank"); t.activate()
            try:
                t.navigate(start)
                u = wait_url(t, lambda x: want_on(x, start), 30)
                ok = bool(u and want_on(u, start))
                # a redirect that keeps firing is a loop; the url must settle
                time.sleep(4)
                u2 = t.ev("location.href")
                # A loop is the destination being left again, not the site routing
                # deeper into it: LinkedIn appends a thread id under /messaging/,
                # which failed an equality check five times out of five.
                settled = u2 == u or want_on(u2, start)
                hist = t.ev("history.length")
                record("redirect/%s ON rewrites" % cid, rep, ok and settled,
                       "%s settled=%s hist=%s  <- %s" % (str(u)[:52], settled, hist, start.split("//")[-1][:30]))
            finally:
                t.close()


# ------------------------------------------------------------ time logging

WINDOW_FOCUSED_JS = "(async()=>(await chrome.windows.getLastFocused()).focused)()"


def test_time(sw):
    # The only check here that automation cannot stand up on its own. sw.js:144
    # gates accrual on `chrome.windows.getLastFocused().focused`, a browser-level
    # flag that renderer focus emulation cannot set, and that
    # `Target.activateTarget` does not set either: measured on Chrome
    # 157.0.8103.79 it read False both before and after. So the window has to be
    # focused by a human for the duration. Unfocused, every reading below would
    # be 0 and would read as a product defect.
    if sw.ev(WINDOW_FOCUSED_JS) is not True:
        record("time/HARNESS the Chrome window must be focused", 1, False,
               "getLastFocused().focused is False, so sw.js counts nothing and "
               "neither arm below measures the product; focus the window and "
               "re-run this check alone")
        return
    for rep in range(1, REPS + 1):
        s = sw.defaults(); s["time"] = {}; sw.set_settings(s)
        # os_focus makes this the active tab in its window, which sw.js:141 asks
        # for by name. Emulated focus alone leaves some other tab active and the
        # heartbeat would attribute the time to that one.
        t = uta.Tab("about:blank"); t.activate(os_focus=True)
        try:
            t.goto("https://www.youtube.com/", settle=False)
            time.sleep(38)
            got = sw.get_settings() or {}
            day = sorted((got.get("time") or {}).keys())
            yt = ((got.get("time") or {}).get(day[-1], {}) if day else {}).get("youtube", 0)
            accrued = yt >= 15
            record("time/counts a focused app tab", rep, accrued, "youtube=%ss days=%s" % (yt, day))
        finally:
            t.close()
        # A tab that is not one of the four must add nothing. Gated on the arm
        # above: with accrual dead for any reason, "nothing was added" is true
        # of every site, and this would pass with the appForHost guard deleted.
        before = json.dumps((sw.get_settings() or {}).get("time"))
        t2 = uta.Tab("about:blank"); t2.activate(os_focus=True)
        try:
            t2.goto("https://example.com/", settle=False)
            time.sleep(38)
            after = json.dumps((sw.get_settings() or {}).get("time"))
            record("time/ignores an unsupported site", rep, accrued and before == after,
                   "unchanged=%s app_tab_accrued=%s" % (before == after, accrued))
        finally:
            t2.close()


# ---------------------------------------------------------------- presets

def test_presets(sw):
    eid = uta.ext_id()
    packs = uta.packs()
    for rep in range(1, REPS + 1):
        sw.set_settings(sw.defaults())
        o = uta.Tab("about:blank")
        try:
            o.goto("chrome-extension://%s/src/options/options.html" % eid, settle=False)
            time.sleep(2)
            for app in ["youtube", "reddit", "linkedin", "instagram"]:
                # switch the options page to this app
                o.ev("(()=>{const b=[...document.querySelectorAll('#tabs button')]"
                     ".find(x=>x.dataset.app===%s);"
                     "if(!b)throw new Error('no tab for app');b.click();return 1})()" % json.dumps(app))
                time.sleep(0.6)
                for tier in ["light", "standard", "strict", "none"]:
                    want = o.ev("JSON.stringify(UTAEngine.presetState(UTA_PACKS.find(p=>p.app===%r),%r))" % (app, tier))
                    sel = json.dumps("#presets [data-tier=" + json.dumps(tier) + "]")
                    o.ev("(()=>{const b=document.querySelector(%s);"
                         "if(!b)throw new Error('no preset button for tier');"
                         "b.click();return 1})()" % sel)
                    time.sleep(0.9)
                    got = sw.get_settings() or {}
                    live = (got.get("enabled") or {}).get(app, {})
                    wantd = {k: v for k, v in json.loads(want).items() if v}
                    lived = {k: v for k, v in live.items() if v}
                    ok = wantd == lived
                    record("preset/%s/%s applies" % (app, tier), rep, ok,
                           "on=%d expected=%d" % (len(lived), len(wantd)))
                    if tier == "none":
                        record("preset/%s/none clears all" % app, rep, len(lived) == 0, "on=%d" % len(lived))
        finally:
            o.close()


def test_defaults(sw):
    for rep in range(1, REPS + 1):
        sw.ev("(async()=>{await chrome.storage.local.remove('settings');return 1})()")
        time.sleep(0.5)
        s = sw.get_settings()
        d = sw.defaults()
        on = sum(len([1 for v in (d["enabled"][a] or {}).values() if v]) for a in d["enabled"])
        ok = s is None and on == 0 and d["gate"]["delay"] is False and d["gate"]["confirm"] is False
        record("defaults/nothing on, no gate", rep, ok, "stored=%s controls_on=%d" % (s, on))
    sw.set_settings(sw.defaults())


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--only", default="defaults,presets,redirects,gate,time")
    a = ap.parse_args()
    want = set(a.only.split(","))
    sw = uta.SW()
    try:
        if "defaults" in want:
            print("\n##### defaults #####"); test_defaults(sw)
        if "presets" in want:
            print("\n##### presets #####"); test_presets(sw)
        if "redirects" in want:
            print("\n##### redirects #####"); test_redirects(sw)
        if "gate" in want:
            print("\n##### gate #####"); test_gate(sw)
        if "time" in want:
            print("\n##### time #####"); test_time(sw)
    finally:
        try:
            sw.set_settings(sw.defaults())
        except Exception:
            pass
        sw.close()
    bad = [r for r in rows if r["status"] != "PASS"]
    print("\n%d cases, %d failures" % (len(rows), len(bad)))
