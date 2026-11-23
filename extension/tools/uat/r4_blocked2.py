"""Round 4, item 5 retaken, and item 4's order question.

The first attempt blocked "*cdninstagram.com*", which also blocks
static.cdninstagram.com -- Instagram's own JavaScript bundles. The page never
booted (0 articles, 0 posts, no row), and "the row did not render" would have
been reported as the row failing to survive a blocked CDN when in fact nothing
on the page rendered at all. The harness has to block the FACES only, so the
pattern is the scontent-* image hosts.

A page that did not boot is also reported as such here rather than measured: an
articles floor fails the arm.

Item 4's order: the row is compared against the payload fetched in the SAME
page load, and then against a second fetch, because Instagram's tray order can
move between two calls and "the row is out of order" and "the payload moved"
are different findings.

Usage: python3 -I tools/uat/r4_blocked2.py   (from extension/)
"""

import json
import pathlib
import sys
import time

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
sys.path.insert(0, "/Users/chafyni/claude/untrap-for-all/extension/tools/uat")
import uta  # noqa: E402
from r4_net import Net  # noqa: E402

EXT = uta.ext_id()
FOLLOWING = "https://www.instagram.com/?variant=following"
FACE_HOSTS = ["*scontent*.cdninstagram.com/*", "*scontent*.fbcdn.net/*"]

ROW_JS = r"""
(() => {
  const items = [...document.querySelectorAll("[data-uta-story]")];
  const name = (e) => (e.getAttribute("aria-label") || "")
      .replace(/^Story by /, "").replace(/, (not )?seen$/, "");
  return {
    nodes: document.getElementsByTagName("*").length,
    rows: document.querySelectorAll("[data-uta-stories]").length,
    order: items.map(name),
    containerH: (() => { const c = document.querySelector("[data-uta-stories]");
      return c ? Math.round(c.getBoundingClientRect().height) : null; })(),
    itemBoxes: [...new Set(items.map((e) => {
      const r = e.getBoundingClientRect();
      return Math.round(r.width) + "x" + Math.round(r.height); }))],
    tiles: [...document.querySelectorAll("[data-uta-story-initial]")]
      .map((e) => e.getAttribute("data-uta-story-initial")),
    tileText: [...document.querySelectorAll("[data-uta-story-initial]")]
      .map((e) => e.textContent.trim()).slice(0, 8),
    tileBox: (() => { const t = document.querySelector("[data-uta-story-initial]");
      if (!t) return null; const r = t.getBoundingClientRect();
      const s = getComputedStyle(t);
      return { w: Math.round(r.width), h: Math.round(r.height),
               bg: s.backgroundColor, color: s.color,
               radius: getComputedStyle(t.parentElement).borderRadius }; })(),
    holes: items.filter((e) => {
      const img = e.querySelector("img");
      const tile = e.querySelector("[data-uta-story-initial]");
      return !tile && !(img && img.complete && img.naturalWidth > 0);
    }).map(name),
    withRing: items.filter((e) =>
      e.querySelector("[data-uta-story-ring]")).length,
    withName: items.filter((e) => {
      const n = e.querySelector("[data-uta-story-name]");
      return n && n.textContent.trim(); }).length,
    unseen: items.filter((e) => /, not seen$/.test(
      e.getAttribute("aria-label") || "")).map(name),
    articles: document.querySelectorAll("main article").length,
    dialogs: document.querySelectorAll("[role='alert'],[role='alertdialog']").length,
  };
})()
"""

PAYLOAD_JS = r"""
(async () => {
  const r = await fetch("/api/v1/feed/reels_tray/", {
    credentials: "include",
    headers: { "x-ig-app-id": "936619743392459",
               "x-requested-with": "XMLHttpRequest" } });
  if (!r.ok) return { error: "status " + r.status };
  const j = await r.json();
  return (j.tray || []).map((e) => ({
    username: (e.user || {}).username,
    muted: !!e.muted || !!(((e.user||{}).friendship_status||{}).is_muting_reel),
  }));
})()
"""


def main():
    sw = uta.SW()
    sw.set_settings(sw.defaults())
    print("settings == defaults:", sw.get_settings() == sw.defaults())
    sw.close()
    out = {}

    print()
    print("== 5. FACES BLOCKED ONLY (scontent-* hosts) ==")
    t = uta.Tab("about:blank")
    net = None
    try:
        t.activate()
        net = Net(uta.browser(), t.tid)
        t.t.call("Network.setBlockedURLs", {"urls": FACE_HOSTS})
        time.sleep(0.4)
        t.goto(FOLLOWING, settle=True)
        time.sleep(17)
        read = t.ev(ROW_JS)
        reqs = net.requests(EXT)
    finally:
        if net:
            net.close()
        t.close()
    out["blocked"] = {"read": read}
    face = [r for r in reqs if "scontent" in r["url"] and r["type"] == "Image"]
    print("  PAGE BOOTED (articles must be > 0): articles=%s nodes=%s"
          % (read["articles"], read["nodes"]))
    if read["articles"] == 0:
        print("  ARM VOID: the page did not render; nothing measured here.")
    print("  rows=%s items=%s containerH=%s itemBoxes=%s"
          % (read["rows"], len(read["order"]), read["containerH"],
             read["itemBoxes"]))
    print("  face requests: %s, of which failed %s"
          % (len(face), sum(1 for r in face if r["error"])))
    print("  initial tiles: %s of %s items; letters %s"
          % (len(read["tiles"]), len(read["order"]), read["tileText"]))
    print("  tile box: %s" % read["tileBox"])
    print("  HOLES (must be empty): %s" % read["holes"])
    print("  rings kept %s/%s  names kept %s/%s  unseen kept %s"
          % (read["withRing"], len(read["order"]), read["withName"],
             len(read["order"]), read["unseen"]))
    print("  dialogs=%s" % read["dialogs"])

    print()
    print("== 4b. ORDER, against a payload fetched in the same load ==")
    t = uta.Tab("about:blank")
    try:
        t.activate()
        t.goto(FOLLOWING, settle=True)
        time.sleep(16)
        read2 = t.ev(ROW_JS)
        p1 = t.ev(PAYLOAD_JS)
        time.sleep(2)
        p2 = t.ev(PAYLOAD_JS)
    finally:
        t.close()
    out["order"] = {"read": read2, "p1": p1, "p2": p2}
    u1 = [r["username"] for r in p1 if not r["muted"]]
    u2 = [r["username"] for r in p2 if not r["muted"]]
    print("  row order    : %s" % read2["order"])
    print("  payload fetch1 unmuted: %s" % u1)
    print("  payload fetch2 unmuted: %s" % u2)
    print("  row == fetch1 order: %s" % (read2["order"] == u1))
    print("  row == fetch2 order: %s" % (read2["order"] == u2))
    print("  fetch1 == fetch2   : %s  (if False, the tray order moves between "
          "calls and the row cannot be compared to a later fetch)"
          % (u1 == u2))
    print("  same SET as fetch1 : %s" % (set(read2["order"]) == set(u1)))
    if read2["order"] != u1:
        print("  first index where they differ: %s"
              % next((i for i, (a, b) in enumerate(zip(read2["order"], u1))
                      if a != b), None))

    sw = uta.SW()
    sw.set_settings(sw.defaults())
    print()
    print("settings == defaults:", sw.get_settings() == sw.defaults())
    sw.close()
    pathlib.Path("/tmp/r4_blocked2.json").write_text(json.dumps(out, indent=1))
    print("written /tmp/r4_blocked2.json")


main()
