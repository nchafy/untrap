#!/usr/bin/env python3
"""The media autoplay control, measured on media the test owns.

Measuring this against the sites' own players did not work. Instagram pauses
and resumes reels on its own as they scroll, LinkedIn's feed had no <video> at
all on five loads, and Reddit had none on four subreddits — so "paused" could
not be attributed to the control, and the readings disagreed between reps.

The control's claim is not about any particular player: `stopAutoplay` listens
for `play` in the capture phase on `document` and pauses any HTMLMediaElement in
scope that was not preceded by a gesture. An <audio> element the test injects is
in scope by that definition, and it removes the site's own player from the
measurement entirely.

Both halves of the claim are checked, and the second is the product's line:
  * a play nobody asked for is paused
  * a play that follows a real gesture is left alone
"""
import json, os, sys, time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import uta

REPS = 5
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "autoplay3.jsonl")
rows = []

# One page per rep. The control is page-independent by construction, so varying
# the page also checks that nothing about a particular feed is carrying it.
APPS = {
    "reddit": ["https://www.reddit.com/r/programming/", "https://www.reddit.com/r/science/",
               "https://www.reddit.com/r/books/", "https://www.reddit.com/r/history/",
               "https://www.reddit.com/r/technology/"],
    "linkedin": ["https://www.linkedin.com/feed/", "https://www.linkedin.com/mynetwork/",
                 "https://www.linkedin.com/feed/?nis=true", "https://www.linkedin.com/jobs/",
                 "https://www.linkedin.com/feed/?filter=all"],
    "instagram": ["https://www.instagram.com/", "https://www.instagram.com/nasa/",
                  "https://www.instagram.com/explore/", "https://www.instagram.com/natgeo/",
                  "https://www.instagram.com/?hl=en"],
}

# A two-second silent WAV, built in the page so there is no network fetch and no
# dependency on the site's own media.
INJECT = """(() => {
  const rate = 8000, secs = 2, n = rate * secs;
  const bytes = 44 + n;
  const b = new ArrayBuffer(bytes), v = new DataView(b);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, bytes - 8, true); str(8, 'WAVEfmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate, true);
  v.setUint16(32, 1, true); v.setUint16(34, 8, true);
  str(36, 'data'); v.setUint32(40, n, true);
  for (let i = 0; i < n; i++) v.setUint8(44 + i, 128);
  let bin = ''; const u8 = new Uint8Array(b);
  for (let i = 0; i < u8.length; i++) bin += String.fromCharCode(u8[i]);
  const el = document.createElement('audio');
  el.id = 'uta-test-media';
  el.src = 'data:audio/wav;base64,' + btoa(bin);
  el.loop = true;
  el.preload = 'auto';
  document.body.appendChild(el);
  window.__utaM = el;
  return new Promise((res) => {
    let done = false;
    const ok = () => { if (!done) { done = true; res({ready: true, rs: el.readyState}); } };
    el.addEventListener('canplay', ok, {once: true});
    setTimeout(() => ok(), 3000);
  });
})()"""

PLAY = ("(()=>{const m=window.__utaM;if(!m)return 'gone';"
        "const p=m.play();if(p&&p.catch)p.catch(()=>{});return 'called'})()")
STATE = "(()=>{const m=window.__utaM;return m?{paused:m.paused,t:m.currentTime}:null})()"
RESET = "(()=>{const m=window.__utaM;if(!m)return 0;m.pause();m.currentTime=0;return 1})()"


def record(case, rep, ok, detail):
    row = {"case": case, "rep": rep, "status": "PASS" if ok else "FAIL", "detail": detail}
    rows.append(row)
    with open(OUT, "a") as f:
        f.write(json.dumps(row) + "\n")
    print("  %-50s rep%d %-4s %s" % (case, rep, row["status"], detail), flush=True)


def main():
    sw = uta.SW()
    try:
        for app, urls in APPS.items():
            print("\n##### %s #####" % app, flush=True)
            for rep in range(1, REPS + 1):
                url = urls[(rep - 1) % len(urls)]
                for on in (False, True):
                    d = sw.defaults()
                    if on:
                        d["enabled"][app] = {"no_autoplay": True}
                    sw.set_settings(d)
                    t = uta.Tab("about:blank")
                    try:
                        t.activate()
                        t.goto(url, settle=False)
                        time.sleep(9)
                        ready = t.ev(INJECT, timeout=20)
                        if not (ready or {}).get("ready"):
                            record("autoplay/%s media injected" % app, rep, False, "the test audio never became playable")
                            continue
                        # Chrome blocks a play that no gesture ever preceded, whatever
                        # the extension does. The first run therefore measured the
                        # browser's autoplay policy in both arms: with the control OFF
                        # the audio read paused=True t=0.00 fifteen times out of
                        # fifteen, which also means the ON arm proved nothing.
                        #
                        # So: one trusted click to grant the page media engagement,
                        # then wait past the content script's 500ms gesture window, and
                        # only then play. Now a play is unasked by the extension's
                        # definition while still permitted by Chrome's.
                        t.click_at(8, 8)
                        time.sleep(0.2)
                        t.ev(PLAY)
                        time.sleep(1.2)
                        engaged = (t.ev(STATE) or {}).get("paused")
                        t.ev(RESET)
                        time.sleep(1.2)   # > GESTURE_WINDOW_MS, so the gesture has lapsed

                        # (1) nobody asked
                        t.ev(PLAY)
                        time.sleep(2.0)
                        st = t.ev(STATE) or {}
                        if on:
                            record("autoplay/%s ON pauses an unasked play" % app, rep,
                                   st.get("paused") is True and engaged is False,
                                   "paused=%s t=%.2f (engaged play ran=%s) [%s]"
                                   % (st.get("paused"), st.get("t") or 0, engaged is False, url.split("//")[-1][:34]))
                        else:
                            record("autoplay/%s OFF lets an unasked play run" % app, rep,
                                   st.get("paused") is False,
                                   "paused=%s t=%.2f [%s]" % (st.get("paused"), st.get("t") or 0, url.split("//")[-1][:34]))

                        # (2) the reader pressed something: a trusted click, then play
                        if on:
                            t.ev(RESET)
                            time.sleep(0.3)
                            t.click_at(8, 8)       # a real pointerdown, which is what marks a gesture
                            t.ev(PLAY)
                            time.sleep(2.0)
                            st2 = t.ev(STATE) or {}
                            record("autoplay/%s ON still allows a pressed play" % app, rep,
                                   st2.get("paused") is False,
                                   "paused=%s t=%.2f" % (st2.get("paused"), st2.get("t") or 0))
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
