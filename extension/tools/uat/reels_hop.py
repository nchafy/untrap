#!/usr/bin/env python3
"""Does unpausing a feed video take the reader to /reels, and what carries them?

Reported 2026-12-04: pressing play on a video in the feed lands on the Reels
view. Before anything is written against it, this reports WHAT the navigation
is, because the control that stops it differs by mechanism:

  an anchor ancestor      a link follow — the href is the thing to neutralise
  history.pushState       the site's own router — patch the call
  location assignment     a hard navigation — patch the setter
  a click handler only    neither; the handler has to be swallowed

Reported per video found: the nearest anchor and its href, whether the video is
inside a link at all, and then — on one real click at the play control — which
of pushState / replaceState / location fired, and where the URL ended up.

Nothing is clicked until the element under the point has been hit-tested, and
the click is at most one per run.

Usage: python3 -I tools/uat/reels_hop.py [autoplay-off|autoplay-on]
"""
import json
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import uta  # noqa: E402

ARM = (sys.argv[1] if len(sys.argv) > 1 else "guard-off").lower()
if ARM not in ("guard-off", "guard-on"):
    sys.exit("usage: reels_hop.py [guard-off|guard-on]")
URL = "https://www.instagram.com/?variant=following"

#: Record the navigation calls rather than infer them. Installed before the
#: click, in the page's own world, and read back after.
WATCH = r"""
(() => {
  if (window.__utaNavWatch) return "already watching";
  const log = [];
  window.__utaNavLog = log;
  const ps = history.pushState.bind(history);
  const rs = history.replaceState.bind(history);
  history.pushState = function (...a) {
    log.push({ how: "pushState", to: String(a[2]) });
    return ps(...a);
  };
  history.replaceState = function (...a) {
    log.push({ how: "replaceState", to: String(a[2]) });
    return rs(...a);
  };
  window.addEventListener("popstate", () => {
    log.push({ how: "popstate", to: location.pathname + location.search });
  });
  //: A click that reaches the document with a /reels anchor in its path is a
  //: link follow, whoever ends up handling it.
  document.addEventListener("click", (e) => {
    const a = e.target && e.target.closest && e.target.closest("a[href]");
    if (a) log.push({ how: "click-through-anchor", to: a.getAttribute("href") });
  }, true);
  window.__utaNavWatch = true;
  return "watching";
})()
"""

SURVEY = r"""
(() => {
  const vids = [...document.querySelectorAll("main article video")];
  const out = vids.slice(0, 6).map((v) => {
    const a = v.closest("a[href]");
    //: What the reader's pointer would actually hit over the middle of the
    //: video. The play control is usually an overlay, not the video itself.
    const r = v.getBoundingClientRect();
    let hit = null, hitAnchor = null;
    if (r.width > 0 && r.height > 0) {
      const x = Math.round(r.left + r.width / 2);
      const y = Math.round(r.top + r.height / 2);
      if (y > 0 && y < window.innerHeight) {
        const el = document.elementFromPoint(x, y);
        if (el) {
          hit = el.tagName.toLowerCase() +
            (el.getAttribute("role") ? `[role=${el.getAttribute("role")}]` : "");
          const ha = el.closest("a[href]");
          hitAnchor = ha ? ha.getAttribute("href") : null;
        }
      }
    }
    return {
      paused: v.paused,
      inAnchor: !!a,
      anchorHref: a ? a.getAttribute("href") : null,
      onScreen: r.top > 0 && r.top < window.innerHeight,
      top: Math.round(r.top),
      hit, hitAnchor,
    };
  });
  return JSON.stringify({ videos: vids.length, sample: out, at: location.pathname + location.search });
})()
"""

AIM = r"""
(() => {
  //: Only a video wrapped in a /reels link can be carried there by a press.
  //: Pressing one without the anchor unpauses in place — measured — and says
  //: nothing about the report.
  const vids = [...document.querySelectorAll("main article video")].filter((v) => {
    const a = v.closest("a[href]");
    return a && /\/reels?\//.test(a.getAttribute("href") || "");
  });
  if (!vids.length) return JSON.stringify({ error: "no feed video is inside a /reels link" });
  const v = vids[0];
  //: Bring it to the middle so the point is inside the viewport. Scrolling is
  //: setup here, not the thing measured.
  v.scrollIntoView({ block: "center", behavior: "instant" });
  const r = v.getBoundingClientRect();
  if (r.width < 50 || r.height < 50) {
    return JSON.stringify({ error: `the video has no box (${Math.round(r.width)}x${Math.round(r.height)})` });
  }
  const x = Math.round(r.left + r.width / 2);
  const y = Math.round(r.top + r.height / 2);
  const el = document.elementFromPoint(x, y);
  if (!el) return JSON.stringify({ error: "nothing is under the middle of the video" });
  const a = v.closest("a[href]");
  const ha = el.closest("a[href]");
  return JSON.stringify({
    x, y,
    paused: v.paused,
    hit: el.tagName.toLowerCase(),
    hitAnchor: ha ? ha.getAttribute("href") : null,
    videoAnchor: a.getAttribute("href"),
  });
})()
"""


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


def main():
    sw = wake()
    s = sw.defaults()
    #: The reader's state as reported: autoplay off, so a video is paused and
    #: has to be pressed. The other arm is the control.
    s["enabled"]["instagram"]["no_autoplay"] = True
    #: The control under test. With it off this script reproduces the report;
    #: with it on the press must play the video and stay on the feed.
    s["enabled"]["instagram"]["play_not_reels"] = ARM == "guard-on"
    sw.set_settings(s)
    sw_state = sw.get_settings()["enabled"]["instagram"].get("play_not_reels")
    sw.close()
    if sw_state is not (ARM == "guard-on"):
        sys.exit(f"  play_not_reels did not stay {ARM == 'guard-on'}")
    print(f"  arm: {ARM}  (no_autoplay on, play_not_reels = "
          f"{sw_state!r})")

    t = uta.Tab(URL)
    t.activate()
    t.goto(URL, settle=True)
    for _ in range(40):
        time.sleep(1)
        if t.ev("document.querySelectorAll('main article').length") > 0:
            break
    else:
        t.close()
        sys.exit("  the feed never rendered — signed out, or Instagram is slow")
    time.sleep(4)

    #: Scroll until a video is on screen. The feed is mostly photos.
    found = False
    for _ in range(18):
        survey = json.loads(t.ev(SURVEY))
        #: An anchored video anywhere in the feed is enough — the aim scrolls to
        #: it. Stopping at the first video on screen stopped at a plain one.
        if any(v["inAnchor"] for v in survey["sample"]):
            found = True
            break
        t.ev("window.scrollBy(0, Math.round(window.innerHeight * 0.85))")
        time.sleep(1.6)
    survey = json.loads(t.ev(SURVEY))
    print(f"  at {survey['at']}, {survey['videos']} video(s) in the feed")
    for v in survey["sample"]:
        print(f"    paused={v['paused']} onScreen={v['onScreen']} top={v['top']} "
              f"inAnchor={v['inAnchor']} href={v['anchorHref']!r} "
              f"hit={v['hit']!r} hitAnchor={v['hitAnchor']!r}")
    if not found:
        t.close()
        return ["no feed video inside a /reels link appeared — nothing to press"]

    print(f"\n  {t.ev(WATCH)}")
    aim = json.loads(t.ev(AIM))
    if aim.get("error"):
        t.close()
        return [aim["error"]]
    print(f"  pressing at ({aim['x']},{aim['y']}): paused={aim['paused']} "
          f"hit={aim['hit']!r} hitAnchor={aim['hitAnchor']!r}")

    before = t.ev("location.pathname + location.search")
    t.click_at(aim["x"], aim["y"])
    time.sleep(3.5)
    after = t.ev("location.pathname + location.search")
    log = json.loads(t.ev("JSON.stringify(window.__utaNavLog || [])"))
    #: The video that was actually pressed, found by the anchor it sits in.
    #: Reading `main article video` returned the FIRST video in the feed, not
    #: the one under the point — the anchored one was four posts down — so a
    #: press that worked reported paused=True about a different element.
    paused_now = t.ev(
        "(() => { const a = document.querySelector("
        + json.dumps(f'a[href="{aim["videoAnchor"]}"]')
        + "); const v = a && a.querySelector('video');"
        " return v ? v.paused : 'the pressed video is gone'; })()"
    )
    t.close()

    print(f"\n  url: {before}  ->  {after}")
    print(f"  video paused after the press: {paused_now}")
    print("  navigation calls recorded:")
    for e in log:
        print(f"    {e['how']:24s} -> {e['to']!r}")
    if not log:
        print("    none")

    bad = []
    hopped = "/reel" in after
    if ARM == "guard-on":
        if hopped:
            bad.append(f"the guard is on and the press still landed on {after}")
        elif paused_now is not False:
            bad.append("the press stayed on the feed but did not play the video "
                       f"(paused={paused_now})")
    elif not hopped:
        bad.append("the guard is OFF and the press did not hop — nothing was "
                   "reproduced, so the other arm proves nothing")
    return bad


if __name__ == "__main__":
    out = main()
    print("\n  ---- verdict ----")
    if out:
        for b in out:
            print(f"  BAD: {b}")
    elif ARM == "guard-off":
        #: An empty list in this arm means the report reproduced, which is the
        #: point of the arm. Printing "the press did not leave the feed" here
        #: said the opposite of what had just been measured.
        print("  the report reproduces with the guard off: the press hopped to "
              "/reels, so the other arm is a real comparison")
    else:
        print("  the press played the video and stayed on the feed")
    sys.exit(1 if out else 0)
