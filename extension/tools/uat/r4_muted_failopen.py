"""Round 4, items 4, 5 and 6: muted accounts, blocked faces, a failed request.

4. The payload is fetched from the page itself and the reader's muted accounts
   are named from it, then checked against what the row drew. Both directions:
   no muted account in the row, and no unmuted entry missing from it.
5. The CDN is blocked at the network layer and the row has to stay readable --
   an initial tile per item, the ring and the name still there -- rather than
   showing holes.
6. The reels_tray request is failed at the network layer. No row, nothing the
   reader must dismiss, a working feed, and exactly one attempt.

Usage: python3 -I tools/uat/r4_muted_failopen.py   (from extension/)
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

PAYLOAD_JS = r"""
(async () => {
  const r = await fetch("/api/v1/feed/reels_tray/", {
    credentials: "include",
    headers: { "x-ig-app-id": "936619743392459",
               "x-requested-with": "XMLHttpRequest" } });
  if (!r.ok) return { error: "status " + r.status };
  const j = await r.json();
  const tray = j.tray || [];
  return {
    status: r.status,
    entries: tray.length,
    rows: tray.map((e) => ({
      username: (e.user || {}).username,
      muted: !!e.muted,
      isMutingReel: !!(((e.user || {}).friendship_status || {}).is_muting_reel),
      unseen: (e.seen || 0) < (e.latest_reel_media || 0),
      host: (() => { try { return new URL((e.user||{}).profile_pic_url).host; }
                     catch (x) { return null; } })(),
    })),
  };
})()
"""

ROW_JS = r"""
(() => {
  const items = [...document.querySelectorAll("[data-uta-story]")];
  return {
    nodes: document.getElementsByTagName("*").length,
    rows: document.querySelectorAll("[data-uta-stories]").length,
    order: items.map((e) => (e.getAttribute("aria-label") || "")
      .replace(/^Story by /, "").replace(/, (not )?seen$/, "")),
    unseen: items.filter((e) => /, not seen$/.test(
      e.getAttribute("aria-label") || "")).map((e) =>
      (e.getAttribute("aria-label") || "").replace(/^Story by /, "")
        .replace(/, not seen$/, "")),
    initialTiles: [...document.querySelectorAll("[data-uta-story-initial]")]
      .map((e) => e.getAttribute("data-uta-story-initial")),
    /* a hole: an item with neither a loaded image nor an initial tile */
    holes: items.filter((e) => {
      const img = e.querySelector("img");
      const tile = e.querySelector("[data-uta-story-initial]");
      return !tile && !(img && img.complete && img.naturalWidth > 0);
    }).map((e) => e.getAttribute("aria-label")),
    /* the item is still the right size and still has its ring and name */
    itemBoxes: [...new Set(items.map((e) => {
      const r = e.getBoundingClientRect();
      return Math.round(r.width) + "x" + Math.round(r.height); }))],
    withRing: items.filter((e) =>
      e.querySelector("[data-uta-story-ring]")).length,
    withName: items.filter((e) => {
      const n = e.querySelector("[data-uta-story-name]");
      return n && n.textContent.trim(); }).length,
    containerH: (() => { const c = document.querySelector("[data-uta-stories]");
      return c ? Math.round(c.getBoundingClientRect().height) : null; })(),
    articles: document.querySelectorAll("main article").length,
    dialogs: document.querySelectorAll("[role='alert'],[role='alertdialog']").length,
    /* an empty band left behind would show as a marked but itemless container */
    stateAttr: document.documentElement.getAttribute("data-uta-stories-state"),
  };
})()
"""


def run(label, settle, block=None, blocked_urls=None, want_payload=False):
    t = uta.Tab("about:blank")
    net = None
    try:
        t.activate()
        net = Net(uta.browser(), t.tid, block=block)
        if blocked_urls:
            t.t.call("Network.setBlockedURLs", {"urls": blocked_urls})
        time.sleep(0.4)
        t.goto(FOLLOWING, settle=True)
        time.sleep(settle)
        read = t.ev(ROW_JS)
        payload = t.ev(PAYLOAD_JS) if want_payload else None
        reqs = net.requests(EXT)
        logs = t.drain_logs()
        return read, payload, reqs, net.blocked, logs
    finally:
        if net:
            net.close()
        t.close()


def tray_reqs(reqs):
    return [r for r in reqs if "reels_tray" in r["url"]]


def main():
    out = {}
    sw = uta.SW()
    sw.set_settings(sw.defaults())
    print("settings == defaults:", sw.get_settings() == sw.defaults())
    sw.close()

    # ---- 4. muted -------------------------------------------------------
    print()
    print("== 4. MUTED ==")
    read, payload, reqs, _, _ = run("muted", 16, want_payload=True)
    out["muted"] = {"read": read, "payload": payload}
    if payload.get("error"):
        print("  payload error:", payload["error"])
    else:
        rows = payload["rows"]
        muted = [r["username"] for r in rows if r["muted"] or r["isMutingReel"]]
        unmuted = [r["username"] for r in rows
                   if not (r["muted"] or r["isMutingReel"])]
        drawn = read["order"]
        print("  payload entries: %s   muted: %s   unmuted: %s"
              % (payload["entries"], len(muted), len(unmuted)))
        print("  muted accounts named from the payload: %s" % muted)
        print("  row drew %s items" % len(drawn))
        print("  MUTED PRESENT IN ROW (must be empty): %s"
              % [u for u in muted if u in drawn])
        print("  UNMUTED MISSING FROM ROW (must be empty): %s"
              % [u for u in unmuted if u not in drawn])
        print("  IN ROW BUT NOT IN PAYLOAD (must be empty): %s"
              % [u for u in drawn if u not in [r["username"] for r in rows]])
        print("  order preserved (row == payload array order, muted removed):",
              drawn == unmuted)
        print("  unseen: payload %s   row %s   agree: %s"
              % (sorted(r["username"] for r in rows
                        if r["unseen"] and not (r["muted"] or r["isMutingReel"])),
                 sorted(read["unseen"]),
                 sorted(r["username"] for r in rows
                        if r["unseen"] and not (r["muted"] or r["isMutingReel"]))
                 == sorted(read["unseen"])))
        print("  avatar hosts in the payload: %s"
              % sorted(set(r["host"] for r in rows)))
        print("  faces loaded: holes=%s initialTiles=%s"
              % (read["holes"], read["initialTiles"]))

    # ---- 5. images blocked ----------------------------------------------
    print()
    print("== 5. IMAGES BLOCKED (Network.setBlockedURLs on the CDN) ==")
    #: `*cdninstagram.com*` also blocks static.cdninstagram.com, which serves
    #: Instagram's own application bundles: the page then renders no feed at
    #: all, the row never draws, and "HOLES: []" is printed about a row that
    #: does not exist. Only the image hosts are blocked here, and the arm
    #: refuses below if it has no items to look at.
    read, _, reqs, _, logs = run("blocked", 16,
                                 blocked_urls=["*scontent*cdninstagram.com*",
                                               "*fbcdn.net*"])
    out["blocked"] = {"read": read,
                      "cdn_img": sum(1 for r in reqs if r["type"] == "Image"
                                     and "cdninstagram" in r["url"]),
                      "cdn_failed": sum(1 for r in reqs
                                        if "cdninstagram" in r["url"]
                                        and r["error"])}
    print("  rows=%s items=%s containerH=%s itemBoxes=%s"
          % (read["rows"], len(read["order"]), read["containerH"],
             read["itemBoxes"]))
    print("  initial tiles: %s of %s items  %s"
          % (len(read["initialTiles"]), len(read["order"]),
             read["initialTiles"][:6]))
    print("  HOLES (must be empty): %s" % read["holes"])
    print("  rings kept %s/%s   names kept %s/%s"
          % (read["withRing"], len(read["order"]),
             read["withName"], len(read["order"])))
    print("  cdn image requests that failed: %s of %s"
          % (out["blocked"]["cdn_failed"], out["blocked"]["cdn_img"]))
    print("  feed articles=%s dialogs=%s" % (read["articles"], read["dialogs"]))
    if not read["rows"] or not read["order"]:
        print("  NOT MEASURED: no row drew under the block, so nothing above "
              "says anything about the fallback. The block reached something "
              "the page needs.")

    # ---- 6. fail open ---------------------------------------------------
    print()
    print("== 6. FAIL OPEN (reels_tray failed at the network layer) ==")
    read, _, reqs, blocked, logs = run("failopen", 18, block="reels_tray")
    tr = tray_reqs(reqs)
    out["failopen"] = {"read": read, "attempts": len(tr),
                       "blocked": blocked,
                       "logs": [json.dumps(l)[:200] for l in logs][:8]}
    print("  reels_tray attempts intercepted: %s" % len(blocked))
    print("  reels_tray requests seen on the wire: %s (statuses %s errors %s)"
          % (len(tr), [r["status"] for r in tr], [r["error"] for r in tr]))
    print("  NO RETRY (attempts must be exactly 1): %s" % (len(blocked) == 1))
    print("  rows=%s items=%s containerH=%s" % (read["rows"],
                                                len(read["order"]),
                                                read["containerH"]))
    print("  stateAttr: %s" % (read["stateAttr"] or "")[:200])
    print("  feed still works: articles=%s   dialogs=%s"
          % (read["articles"], read["dialogs"]))
    print("  console lines mentioning the row:")
    for l in out["failopen"]["logs"]:
        if "uta" in l.lower() or "stor" in l.lower():
            print("    ", l[:170])

    sw = uta.SW()
    sw.set_settings(sw.defaults())
    print()
    print("settings == defaults:", sw.get_settings() == sw.defaults())
    sw.close()
    pathlib.Path("/tmp/r4_muted_failopen.json").write_text(
        json.dumps(out, indent=1))
    print("written /tmp/r4_muted_failopen.json")


main()
