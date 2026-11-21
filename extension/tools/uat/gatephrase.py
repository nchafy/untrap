#!/usr/bin/env python3
"""The gate's own-sentence mode, read after the gate has finished loading.

The first attempt read `#ask` as soon as the gate url appeared and saw the
markup's default, "Type continue to go on.", five times out of five. gate.js
fills that element from storage inside an async block, so the read was racing
the load — the validation behaviour it then measured was already the phrase
behaviour. Waiting for `#confirmBlock` to be revealed is the fix.
"""
import json, os, sys, time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import uta

REPS = 5
PHRASE = "what are you here for?"
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "gatephrase.jsonl")
rows = []


def record(case, rep, ok, detail):
    row = {"case": case, "rep": rep, "status": "PASS" if ok else "FAIL", "detail": detail}
    rows.append(row)
    with open(OUT, "a") as f:
        f.write(json.dumps(row) + "\n")
    print("  %-46s rep%d %-4s %s" % (case, rep, row["status"], detail), flush=True)


def wait_for(t, expr, timeout=20):
    end = time.time() + timeout
    val = None
    while time.time() < end:
        try:
            val = t.ev(expr)
        except Exception:
            val = None
        if val:
            return val
        time.sleep(0.3)
    return val


def main():
    sw = uta.SW()
    gate_url = "chrome-extension://%s/src/gate/gate.html" % uta.ext_id()
    try:
        for rep in range(1, REPS + 1):
            s = sw.defaults()
            s["gate"].update({"confirm": True, "phrase": PHRASE})
            sw.set_settings(s)
            sw.ev("(async()=>{await chrome.storage.session.clear();return 1})()")
            t = uta.Tab("about:blank")
            try:
                t.activate()
                t.navigate("https://www.instagram.com/")
                landed = wait_for(t, "location.href.indexOf('/src/gate/gate.html')>=0 ? location.href : ''", 25)
                if not landed:
                    record("gate/phrase intercepts", rep, False, "never reached the gate")
                    continue
                # the gate fills this in asynchronously; wait for it rather than race it
                ready = wait_for(t, "document.getElementById('confirmBlock').hidden===false", 15)
                heading = t.ev("document.getElementById('askHeading').textContent")
                shown = t.ev("document.getElementById('ask').textContent")
                ok = bool(ready) and PHRASE.lower() in (shown or "").lower()
                record("gate/phrase is the one the reader wrote", rep, ok,
                       "heading=%r ask=%r" % ((heading or "")[:34], (shown or "")[:40]))

                t.ev("(()=>{const f=document.getElementById('field');f.value='ab';"
                     "f.dispatchEvent(new Event('input'));return 1})()")
                short = t.ev("document.getElementById('go').disabled")
                t.ev("(()=>{const f=document.getElementById('field');f.value='to message a friend';"
                     "f.dispatchEvent(new Event('input'));return 1})()")
                long_ = t.ev("document.getElementById('go').disabled")
                record("gate/phrase takes any real answer", rep,
                       short is True and long_ is False, "2 chars disabled=%s, real answer disabled=%s" % (short, long_))

                t.ev("document.getElementById('go').click()")
                out = wait_for(t, "location.href.indexOf('instagram.com')>=0 ? location.href : ''", 25)
                record("gate/phrase lets through", rep, bool(out), str(out)[:60])
            finally:
                t.close()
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
