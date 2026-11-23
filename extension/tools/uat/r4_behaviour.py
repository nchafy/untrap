"""Round 4: on by default, the hide switch, requests per load, other surfaces.

Requests are counted off CDP `Network.requestWillBeSent` through the recorder
`Net` in r4_net.py, attached to the tab BEFORE it navigates. The page's own
resource timeline cannot answer this: a fetch from the extension's isolated
world never appears in it.

The point of the hide arm is that the request is SKIPPED, not made and thrown
away, so the count has to be zero rather than small.

Usage: python3 -I tools/uat/r4_behaviour.py   (from extension/)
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

READ_JS = r"""
(() => {
  const rows = [...document.querySelectorAll("[data-uta-stories]")];
  const native = document.querySelector("div[data-pagelet='story_tray']");
  return {
    nodes: document.getElementsByTagName("*").length,
    url: location.href,
    injectedRows: rows.length,
    injectedItems: document.querySelectorAll("[data-uta-story]").length,
    injectedLabel: rows.length ? rows[0].getAttribute("aria-label") : null,
    nativeTray: !!native,
    nativeDisplay: native ? getComputedStyle(native).display : null,
    nativeItems: document.querySelectorAll("div[aria-label^='Story by ']").length,
    stateAttr: document.documentElement.getAttribute("data-uta-stories-state"),
    /* the feed still has to work: posts present, and no empty band left over */
    articles: document.querySelectorAll("main article").length,
    initialTiles: document.querySelectorAll("[data-uta-story-initial]").length,
    /* anything the reader would have to dismiss */
    dialogs: document.querySelectorAll("[role='alert'],[role='alertdialog']").length,
  };
})()
"""


def load(url, settle, block=None):
    """Navigate with a recorder attached from before the first request."""
    t = uta.Tab("about:blank")
    net = None
    try:
        t.activate()
        net = Net(uta.browser(), t.tid, block=block)
        time.sleep(0.4)
        t.goto(url, settle=True)
        time.sleep(settle)
        read = t.ev(READ_JS)
        reqs = net.requests(EXT)
        logs = t.drain_logs()
        return read, reqs, logs, (net.blocked if net else [])
    finally:
        if net:
            net.close()
        t.close()


def summarise(reqs):
    tray = [r for r in reqs if "reels_tray" in r["url"]]
    hosts = {}
    for r in reqs:
        h = urlparse(r["url"]).netloc or "(none)"
        hosts[h] = hosts.get(h, 0) + 1
    ext = [r for r in reqs
           if r["from_ext"] and not r["url"].startswith("chrome-extension://")]
    return {
        "total": len(reqs),
        "reels_tray": len(tray),
        "reels_tray_detail": [
            {"url": r["url"], "status": r["status"], "error": r["error"],
             "from_ext": r["from_ext"], "initiator": r["initiator"]}
            for r in tray],
        "from_extension": [{"url": r["url"][:110], "status": r["status"],
                            "type": r["type"]} for r in ext],
        "hosts": dict(sorted(hosts.items(), key=lambda kv: -kv[1])),
        "cdn_images": sum(1 for r in reqs
                          if "cdninstagram.com" in urlparse(r["url"]).netloc
                          and r["type"] == "Image"),
        "fbcdn": [r["url"] for r in reqs
                  if "fbcdn.net" in urlparse(r["url"]).netloc],
    }


def arm(label, url, settle, out):
    read, reqs, logs, _ = load(url, settle)
    s = summarise(reqs)
    out.append({"arm": label, "url": url, "read": read, "requests": s,
                "warnings": [l for l in logs
                             if "uta" in json.dumps(l).lower()][:6]})
    print("%-34s rows=%-2s items=%-3s nativeTray=%-5s disp=%-9s "
          "reels_tray=%-2s total=%-4s cdnImg=%-3s nodes=%-5s articles=%s"
          % (label, read["injectedRows"], read["injectedItems"],
             read["nativeTray"], read["nativeDisplay"], s["reels_tray"],
             s["total"], s["cdn_images"], read["nodes"], read["articles"]))
    if s["fbcdn"]:
        print("     fbcdn.net requests:", s["fbcdn"][:3])
    return read, s


def main():
    out = []
    sw = uta.SW()
    d = sw.defaults()
    sw.set_settings(d)
    got = sw.get_settings()
    print("settings == defaults:", got == d)
    enabled = got.get("enabled") or {}
    truthy = {k: v for k, v in enabled.items() if v}
    print("stored enabled map:", json.dumps(enabled))
    print("controls stored true:", truthy or "NONE")
    sw.close()
    print()

    print("== 2. ON BY DEFAULT, 3 reps on the Following feed ==")
    for i in (1, 2, 3):
        arm("defaults rep%s following" % i, FOLLOWING, 16, out)

    print()
    print("== 9. OTHER SURFACES, defaults ==")
    arm("defaults home (default feed)", HOME, 14, out)
    arm("defaults explore", "https://www.instagram.com/explore/", 12, out)
    arm("defaults DMs", "https://www.instagram.com/direct/inbox/", 12, out)
    arm("defaults profile", "https://www.instagram.com/wwake/", 12, out)

    print()
    print("== 3. THE HIDE SWITCH ==")
    sw = uta.SW()
    s = sw.defaults()
    #: The stored map is nested per app. Writing enabled["hide_stories_tray"]
    #: put the key nowhere the content script reads, so the control was never
    #: on and the arms below measured the DEFAULT configuration while being
    #: labelled "hide" -- a measurement of the harness, read as the reader's
    #: one off switch being broken. r4_hide.py is the fuller version of this
    #: arm; the read-back here must agree before anything is measured.
    s["enabled"].setdefault("instagram", {})["hide_stories_tray"] = True
    sw.set_settings(s)
    stored = (sw.get_settings().get("enabled", {})
              .get("instagram", {}).get("hide_stories_tray"))
    print("enabled.instagram.hide_stories_tray stored:", stored)
    sw.close()
    if stored is not True:
        raise SystemExit(
            "hide_stories_tray did not read back true -- refusing to measure "
            "a hide arm with the control off")
    time.sleep(1.0)
    for i in (1, 2):
        arm("hide rep%s following" % i, FOLLOWING, 16, out)
    for i in (1, 2):
        arm("hide rep%s home" % i, HOME, 14, out)

    print()
    print("== restore defaults ==")
    sw = uta.SW()
    sw.set_settings(sw.defaults())
    print("settings == defaults:", sw.get_settings() == sw.defaults())
    sw.close()

    pathlib.Path("/tmp/r4_behaviour.json").write_text(json.dumps(out, indent=1))
    print("written /tmp/r4_behaviour.json")


main()
