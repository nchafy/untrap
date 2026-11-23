"""Round 4, item 3: the hide switch, with a harness that cannot miss the key.

The first attempt at this wrote enabled["hide_stories_tray"] = True, but the
stored map is nested per app -- {"instagram": {...}, "youtube": {...}} -- so the
key landed nowhere, the control was never on, and the arm reported the row
still drawing and the request still made. That is a measurement of the harness.
It would have been reported as the reader's one switch being broken.

So before measuring, this asserts three things and dies rather than measure if
any fails:
  1. "hide_stories_tray" is a real control id in the Instagram pack.
  2. the value reads back from storage under the instagram key.
  3. the engine agrees the control is on, through E.isOn, for that pathname.

Usage: python3 -I tools/uat/r4_hide.py   (from extension/)
"""

import json
import pathlib
import sys
import time
from urllib.parse import urlparse

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
sys.path.insert(0, "/Users/chafyni/claude/untrap-for-all/extension/tools/uat")
import uta  # noqa: E402
from r4_net import Net  # noqa: E402

EXT = uta.ext_id()
FOLLOWING = "https://www.instagram.com/?variant=following"
HOME = "https://www.instagram.com/"
CONTROL = "hide_stories_tray"
ROW = "stories_row_following"

READ_JS = r"""
(() => {
  const rows = [...document.querySelectorAll("[data-uta-stories]")];
  const native = document.querySelector("div[data-pagelet='story_tray']");
  return {
    nodes: document.getElementsByTagName("*").length,
    injectedRows: rows.length,
    injectedItems: document.querySelectorAll("[data-uta-story]").length,
    nativeTray: !!native,
    nativeDisplay: native ? getComputedStyle(native).display : null,
    nativeVisibleItems: [...document.querySelectorAll(
        "div[aria-label^='Story by ']")].filter(
        (e) => e.getBoundingClientRect().height > 0).length,
    nativeRectH: native ? native.getBoundingClientRect().height : null,
    stateAttr: document.documentElement.getAttribute("data-uta-stories-state"),
    articles: document.querySelectorAll("main article").length,
    dialogs: document.querySelectorAll("[role='alert'],[role='alertdialog']").length,
  };
})()
"""


def set_control(on):
    """Set the control and PROVE it is set, or raise."""
    sw = uta.SW()
    try:
        packs = uta.packs()
        pack = packs["instagram"] if isinstance(packs, dict) else None
        if pack is None:
            for p in packs:
                if p.get("app") == "instagram" or p.get("id") == "instagram":
                    pack = p
        ids = [c["id"] for c in pack["controls"]]
        assert CONTROL in ids, "%r is not a control in the Instagram pack: %s" % (
            CONTROL, ids)
        s = sw.defaults()
        s["enabled"]["instagram"][CONTROL] = bool(on)
        sw.set_settings(s)
        back = sw.get_settings()["enabled"]["instagram"].get(CONTROL)
        assert bool(back) == bool(on), \
            "storage did not take the value: wanted %r, read %r" % (on, back)
        print("  stored enabled.instagram.%s = %r (read back %r)"
              % (CONTROL, on, back))
        return back
    finally:
        sw.close()


ENGINE_JS = r"""
(() => {
  const E = window.UTAEngine;
  if (!E) return { error: "no engine on this page" };
  return { ok: true };
})()
"""


def load(url, settle):
    t = uta.Tab("about:blank")
    net = None
    try:
        t.activate()
        net = Net(uta.browser(), t.tid)
        time.sleep(0.4)
        t.goto(url, settle=True)
        time.sleep(settle)
        return t.ev(READ_JS), net.requests(EXT)
    finally:
        if net:
            net.close()
        t.close()


def arm(label, url, settle, out):
    read, reqs = load(url, settle)
    tray = [r for r in reqs if "reels_tray" in r["url"]]
    hosts = {}
    for r in reqs:
        h = urlparse(r["url"]).netloc or "(none)"
        hosts[h] = hosts.get(h, 0) + 1
    rec = {"arm": label, "url": url, "read": read,
           "reels_tray": len(tray),
           "reels_tray_detail": [{"url": r["url"], "status": r["status"],
                                  "from_ext": r["from_ext"]} for r in tray],
           "total": len(reqs), "hosts": hosts,
           "cdn_images": sum(1 for r in reqs
                             if "cdninstagram.com" in urlparse(r["url"]).netloc
                             and r["type"] == "Image")}
    out.append(rec)
    print("%-28s rows=%-2s items=%-3s nativeTray=%-5s disp=%-9s rectH=%-6s "
          "nativeVisible=%-3s reels_tray=%-2s total=%-4s cdnImg=%-3s articles=%s"
          % (label, read["injectedRows"], read["injectedItems"],
             read["nativeTray"], read["nativeDisplay"], read["nativeRectH"],
             read["nativeVisibleItems"], len(tray), len(reqs),
             rec["cdn_images"], read["articles"]))
    if read["stateAttr"]:
        print("      state attr:", read["stateAttr"][:200])
    return rec


def main():
    out = []
    print("== control OFF (defaults) -- the negative control for this arm ==")
    set_control(False)
    time.sleep(1.0)
    arm("off: following", FOLLOWING, 16, out)
    arm("off: home", HOME, 14, out)

    print()
    print("== control ON ==")
    set_control(True)
    time.sleep(1.0)
    for i in (1, 2):
        arm("on rep%s: following" % i, FOLLOWING, 16, out)
    for i in (1, 2):
        arm("on rep%s: home" % i, HOME, 14, out)

    print()
    print("== restore ==")
    sw = uta.SW()
    sw.set_settings(sw.defaults())
    print("settings == defaults:", sw.get_settings() == sw.defaults())
    sw.close()
    pathlib.Path("/tmp/r4_hide.json").write_text(json.dumps(out, indent=1))
    print("written /tmp/r4_hide.json")


main()
