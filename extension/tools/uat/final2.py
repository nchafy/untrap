#!/usr/bin/env python3
"""The last two controls without a clean five.

`instagram/remove_suggested_module` passed on four of five home loads and found
no target on the fifth; the module is not on every load, so it needs more pages
to separate "absent" from "missed".

`youtube/no_autoplay` turns off YouTube's own autoplay-next toggle. YouTube
persists that setting per account, so after one rep with the control on the
toggle reads off with the control off too. The toggle is therefore put back on
with a trusted click each rep — which needs the player controls revealed first,
by a trusted mousemove, because a hidden control has no box to click.
"""
import json, os, sys, time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import uta

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "final2.jsonl")
rows = []


def record(case, rep, status, detail):
    row = {"case": case, "rep": rep, "status": status, "detail": detail}
    rows.append(row)
    with open(OUT, "a") as f:
        f.write(json.dumps(row) + "\n")
    print("  %-38s rep%-2d %-10s %s" % (case, rep, status, detail), flush=True)


def page(url, wait):
    t = uta.Tab("about:blank")
    t.activate()
    t.goto(url, settle=False)
    time.sleep(wait)
    return t


IG_PAGES = ["https://www.instagram.com/", "https://www.instagram.com/?variant=following",
            "https://www.instagram.com/?flo=true", "https://www.instagram.com/?hl=en",
            "https://www.instagram.com/?theme=light", "https://www.instagram.com/?b=1",
            "https://www.instagram.com/?b=2", "https://www.instagram.com/?b=3",
            "https://www.instagram.com/?b=4", "https://www.instagram.com/?b=5"]


def suggested_module(sw):
    sel = [c for c in uta.packs()["instagram"]["controls"]
           if c["id"] == "remove_suggested_module"][0]["selectors"]
    count = ("(()=>{let n=0,v=0; for (const s of %s){let e;try{e=document.querySelectorAll(s)}"
             "catch(err){continue} for(const x of e){n++; if(x.getClientRects().length)v++;}}"
             "return {n,v}})()" % json.dumps(sel))
    for rep, url in enumerate(IG_PAGES, 1):
      try:
        base = None
        for on in (False, True):
            d = sw.defaults()
            if on:
                d["enabled"]["instagram"] = {"remove_suggested_module": True}
            sw.set_settings(d)
            t = page(url, 13)
            try:
                got = t.ev(count)
                if not on:
                    base = got
                elif base["v"] == 0:
                    record("ig/remove_suggested_module", rep, "NO_TARGET",
                           "no suggested module on this load (matched %d, none visible)" % base["n"])
                else:
                    record("ig/remove_suggested_module", rep,
                           "PASS" if got["v"] == 0 else "FAIL",
                           "visible %d -> %d" % (base["v"], got["v"]))
            finally:
                t.close()
      except Exception as err:
        record("ig/remove_suggested_module", rep, "ERROR", "%s: %s" % (type(err).__name__, str(err)[:70]))


YT_VIDEOS = ["https://www.youtube.com/watch?v=jNQXAC9IVRw",
             "https://www.youtube.com/watch?v=aircAruvnKk",
             "https://www.youtube.com/watch?v=9bZkp7q19f0",
             "https://www.youtube.com/watch?v=kJQP7kiw5Fk",
             "https://www.youtube.com/watch?v=dQw4w9WgXcQ"]

READ = ("(()=>{const b=document.querySelector('.ytp-autonav-toggle-button');"
        "return b?b.getAttribute('aria-checked'):null})()")
BOX = ("(()=>{const b=document.querySelector('.ytp-autonav-toggle-button');if(!b)return null;"
       "const r=b.getBoundingClientRect();"
       "return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2),w:Math.round(r.width)}})()")
PLAYER = ("(()=>{const p=document.querySelector('#movie_player');if(!p)return null;"
          "const r=p.getBoundingClientRect();"
          "return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height-60)}})()")


def reveal(t):
    """A trusted mousemove over the player, so the controls appear."""
    p = t.ev(PLAYER)
    if not p:
        return False
    for dx in (0, 10, -10):
        t.t.call("Input.dispatchMouseEvent",
                 {"type": "mouseMoved", "x": p["x"] + dx, "y": p["y"], "buttons": 0,
                  "pointerType": "mouse"})
        time.sleep(0.25)
    return True


def autonav(sw):
    for rep, url in enumerate(YT_VIDEOS, 1):
      try:
        sw.set_settings(sw.defaults())          # control off for the setup
        t = page(url, 13)
        try:
            reveal(t)
            time.sleep(0.8)
            state = t.ev(READ)
            if state is None:
                record("yt/no_autoplay", rep, "FAIL", "no autonav toggle on the page")
                continue
            if state == "false":
                box = t.ev(BOX)
                if not (box and box["w"]):
                    record("yt/no_autoplay", rep, "FAIL",
                           "toggle reads off and has no clickable box (w=%s)" % (box or {}).get("w"))
                    continue
                t.click_at(box["x"], box["y"])
                time.sleep(1.5)
                state = t.ev(READ)
            if state != "true":
                record("yt/no_autoplay", rep, "FAIL",
                       "could not put autoplay-next back on (reads %s)" % state)
                continue
            time.sleep(3)
            held = t.ev(READ)
            if held != "true":
                record("yt/no_autoplay", rep, "FAIL",
                       "control off, yet the toggle turned itself off (%s)" % held)
                continue
            # now switch the control on, in the same page
            d = sw.defaults(); d["enabled"]["youtube"] = {"no_autoplay": True}
            sw.set_settings(d)
            time.sleep(4)
            after = t.ev(READ)
            record("yt/no_autoplay", rep, "PASS" if after == "false" else "FAIL",
                   "off: stayed %s for 3s; on: %s -> %s" % (held, held, after))
        finally:
            t.close()
      except Exception as err:
        record("yt/no_autoplay", rep, "ERROR", "%s: %s" % (type(err).__name__, str(err)[:70]))


if __name__ == "__main__":
    sw = uta.SW()
    try:
        print("##### instagram/remove_suggested_module, 10 pages #####")
        suggested_module(sw)
        print("\n##### youtube/no_autoplay, 5 videos #####")
        autonav(sw)
    finally:
        try:
            sw.set_settings(sw.defaults())
        except Exception:
            pass
        sw.close()
    for name in ("ig/remove_suggested_module", "yt/no_autoplay"):
        rs = [r for r in rows if r["case"] == name]
        if rs:
            print("\n%-28s PASS %d  FAIL %d  NO_TARGET %d  of %d"
                  % (name, sum(1 for r in rs if r["status"] == "PASS"),
                     sum(1 for r in rs if r["status"] == "FAIL"),
                     sum(1 for r in rs if r["status"] == "NO_TARGET"), len(rs)))
